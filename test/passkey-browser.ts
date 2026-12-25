// One browser (cookie jar plus software authenticator) for the
// PASSKEY_SIGN_IN=on tests, over any transport: wrangler dev or the worker
// called in process.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createSoftAuthenticator, type SoftAuthenticator } from "./authenticator.ts";

export const APP = { clientId: "eduai-web", redirectUri: "https://edu.idoris.ai/auth/callback" };
export type Mail = { to?: string[]; subject?: string; text?: string; html?: string };
export type Site = {
  base: string;
  send: (request: Request) => Promise<Response>;
  latestMail: (to: string) => Promise<Mail | null>;
};
type Reply = { status: number; json: any };

export function idTokenPayload(token: string): Record<string, any> {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
}

/** The Workers types lack getSetCookie, which Node has. */
export const setCookies = (response: Response) => (response.headers as unknown as { getSetCookie: () => string[] }).getSetCookie();

export class Browser {
  cookies = new Map<string, string>();
  readonly site: Site;
  /** The device's passkeys; pass the same one to another Browser to model a synced or shared device. */
  readonly device: SoftAuthenticator;
  readonly headers: Record<string, string>;
  constructor(site: Site, headers: Record<string, string> = {}, device = createSoftAuthenticator()) {
    this.site = site;
    this.headers = headers;
    this.device = device;
  }

  async fetch(path: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}): Promise<Response> {
    const response = await this.site.send(new Request(new URL(path, this.site.base), {
      redirect: "manual",
      ...init,
      headers: {
        ...this.headers,
        ...(this.cookies.size ? { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
        ...init.headers,
      },
    }));
    for (const line of setCookies(response)) {
      const [pair] = line.split(";");
      const eq = pair.indexOf("=");
      if (/max-age=0/i.test(line)) this.cookies.delete(pair.slice(0, eq));
      else this.cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    return response;
  }

  async post(path: string, body: unknown): Promise<Reply> {
    const response = await this.fetch(`/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", Origin: this.site.base },
      body: JSON.stringify(body),
    });
    return { status: response.status, json: await response.json().catch(() => null) };
  }

  async get(path: string): Promise<Reply> {
    const response = await this.fetch(`/api/auth${path}`, { headers: { Accept: "application/json" } });
    return { status: response.status, json: await response.json().catch(() => null) };
  }

  /** Follows one navigation: a real 302, or Better Auth's JSON answer to a fetch. */
  async redirectOf(path: string, init?: Parameters<Browser["fetch"]>[1]): Promise<string> {
    const response = await this.fetch(path, init);
    if (response.status === 302) return response.headers.get("location") ?? "";
    const json = await response.json() as any;
    assert.equal(json?.redirect, true, `expected a redirect, got ${response.status} ${JSON.stringify(json)}`);
    return json.url;
  }

  /** The app sends the browser to authorize. */
  async authorize(extra: Record<string, string> = {}): Promise<{ url: string; verifier: string }> {
    const verifier = randomBytes(48).toString("base64url");
    const query = new URLSearchParams({
      response_type: "code", client_id: APP.clientId, redirect_uri: APP.redirectUri, scope: "openid email", state: "s1",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", ...extra,
    });
    return { url: await this.redirectOf(`/api/auth/oauth2/authorize?${query}`), verifier };
  }

  async emailSignIn(email: string, oauthQuery?: string): Promise<any> {
    const sent = await this.post("/email-otp/send-verification-otp", { email, type: "sign-in" });
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    const otp = (await this.site.latestMail(email))?.text?.match(/\b(\d{6})\b/)?.[1];
    assert.ok(otp, "a code was mailed");
    const result = await this.post("/sign-in/email-otp", { email, otp, ...(oauthQuery ? { oauth_query: oauthQuery } : {}) });
    assert.equal(result.status, 200, JSON.stringify(result.json));
    return result.json;
  }

  async addPasskey(): Promise<Reply> {
    const options = await this.post("/airaccount/register/options", {});
    if (options.status !== 200) return options;
    const response = await this.device.register(options.json.options, { origin: this.site.base });
    return this.post("/airaccount/register/verify", { challengeId: options.json.challengeId, response });
  }

  async passkeySignIn(oauthQuery?: string): Promise<Reply> {
    const options = await this.post("/airaccount/sign-in/options", {});
    if (options.status !== 200) return options;
    const response = await this.device.authenticate(options.json.options, { origin: this.site.base });
    return this.post("/airaccount/sign-in/verify", {
      challengeId: options.json.challengeId, response, ...(oauthQuery ? { oauth_query: oauthQuery } : {}),
    });
  }

  continue(setupUrl: string): Promise<Reply> {
    return this.post("/oauth2/continue", { postLogin: true, oauth_query: queryOf(setupUrl) });
  }

  /** Consents if asked, then exchanges the code; a sign-in or setup page here fails the test. */
  async finish(url: string, verifier: string): Promise<{ id: Record<string, any>; userinfo: Record<string, any>; token: any }> {
    if (pathOf(url) === "/consent") {
      const consent = await this.post("/oauth2/consent", { accept: true, oauth_query: queryOf(url) });
      assert.equal(consent.status, 200, JSON.stringify(consent.json));
      url = consent.json.url;
    }
    assert.ok(url.startsWith(`${APP.redirectUri}?`), `expected the app callback, got ${url}`);
    const response = await this.site.send(new Request(`${this.site.base}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", ...this.headers },
      body: new URLSearchParams({
        grant_type: "authorization_code", client_id: APP.clientId, redirect_uri: APP.redirectUri,
        code: new URL(url).searchParams.get("code") ?? "", code_verifier: verifier,
      }).toString(),
    }));
    const token = await response.json() as any;
    assert.equal(response.status, 200, JSON.stringify(token));
    const userinfo = await (await this.site.send(new Request(`${this.site.base}/api/auth/oauth2/userinfo`, {
      headers: { Authorization: `Bearer ${token.access_token}`, ...this.headers },
    }))).json() as any;
    return { id: idTokenPayload(token.id_token), userinfo, token };
  }
}

export const pathOf = (url: string) => new URL(url, "http://localhost").pathname;
export const queryOf = (url: string) => new URL(url, "http://localhost").search.slice(1);
