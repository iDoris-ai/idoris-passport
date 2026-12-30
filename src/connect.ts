// Connector authorization relay: a desktop app gets Google authorization for a
// connector (Gmail) through Passport, which holds the Google client secret and
// keeps no user token. Nothing here is stored: what has to survive the trip
// through the browser is encrypted into `state` and into a one-time ticket.
// Independent of Better Auth, so sign-in settings cannot affect it.
import { normalizeIP } from "@better-auth/core/utils/ip";
import { brandName, type Env } from "./auth.ts";
import { copy, escapeHtml, languageOf, page, type Language } from "./pages.ts";
import { consume, type RateLimitRule } from "./rate-limit.ts";

/** Connector id -> the Google scope it asks for. */
const CONNECTORS: Record<string, string> = {
  gmail: "https://www.googleapis.com/auth/gmail.readonly",
};
const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

/** Per IP address. A whole office behind one address refreshes its tokens through /connect/token. */
const RULES: Record<string, RateLimitRule> = {
  "/connect/start": { window: 60, max: 200 },
  "/connect/callback": { window: 60, max: 200 },
  "/connect/token": { window: 60, max: 600 },
};

const COOKIE = "__Host-idoris-connect";
const STATE_SECONDS = 10 * 60;
const TICKET_SECONDS = 5 * 60;

const messages: Record<Language, { title: string; invalid: string; expired: string; unavailable: string }> = {
  zh: {
    title: "连接应用",
    invalid: "连接请求无效，请回到应用重新开始。",
    expired: "这次连接已过期，或不是在这个浏览器里开始的。请回到应用重新开始。",
    unavailable: "暂时无法连接，请稍后再试。",
  },
  en: {
    title: "Connect an app",
    invalid: "This connection request is not valid. Go back to the app and start again.",
    expired: "This connection has expired or was not started in this browser. Go back to the app and start again.",
    unavailable: "Connecting is not available right now. Please try again later.",
  },
  th: {
    title: "เชื่อมต่อแอป",
    invalid: "คำขอเชื่อมต่อไม่ถูกต้อง กรุณากลับไปที่แอปแล้วเริ่มใหม่",
    expired: "การเชื่อมต่อนี้หมดอายุแล้ว หรือไม่ได้เริ่มจากเบราว์เซอร์นี้ กรุณากลับไปที่แอปแล้วเริ่มใหม่",
    unavailable: "ยังเชื่อมต่อไม่ได้ในขณะนี้ โปรดลองอีกครั้งภายหลัง",
  },
};

interface Config {
  clientId: string;
  clientSecret: string;
  secret: string;
  callback: string;
}

/** null: the feature is off. "invalid": set up wrong, and refused as a whole. */
function configOf(env: Env): Config | "invalid" | null {
  const clientId = env.CONNECT_GOOGLE_CLIENT_ID;
  const clientSecret = env.CONNECT_GOOGLE_CLIENT_SECRET;
  if (!clientId && !clientSecret) return null;
  // A Google client id starts with its project number. Better Auth's Google
  // sign-in asks for include_granted_scopes, so within one project a sign-in
  // token could carry mail access and be stored in the account table.
  const project = (id: string) => id.trim().split("-", 1)[0];
  if (!clientId || !clientSecret || (env.GOOGLE_CLIENT_ID && project(clientId) === project(env.GOOGLE_CLIENT_ID))) return "invalid";
  if ((env.BETTER_AUTH_SECRET?.trim().length ?? 0) < 32) return "invalid";
  return { clientId, clientSecret, secret: env.BETTER_AUTH_SECRET, callback: `${env.BETTER_AUTH_URL.replace(/\/+$/, "")}/connect/callback` };
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const randomString = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const sha256 = async (text: string) => base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));

type Purpose = "state" | "ticket";

/** Each purpose has its own key, so a state is never accepted as a ticket or the other way round. */
async function keyFor(secret: string, purpose: Purpose): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: new TextEncoder().encode(`idoris-passport/connect/${purpose}`) },
    material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

export async function seal(secret: string, purpose: Purpose, data: object, seconds: number): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify({ ...data, exp: Date.now() + seconds * 1000 }));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFor(secret, purpose), plain));
  return base64url(new Uint8Array([...iv, ...sealed]));
}

/** The sealed data, or null when it was changed, made for another purpose or has expired. */
async function unseal<T>(secret: string, purpose: Purpose, token: string): Promise<T | null> {
  try {
    const bytes = fromBase64url(token);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, await keyFor(secret, purpose), bytes.subarray(12));
    const data = JSON.parse(new TextDecoder().decode(plain)) as T & { exp: number };
    return Date.now() < data.exp ? data : null;
  } catch {
    return null;
  }
}

interface State {
  connector: string;
  redirectUri: string;
  appState: string;
  challenge: string;
  /** Passport's own PKCE verifier towards Google. */
  verifier: string;
  /** Also in the browser's cookie. */
  nonce: string;
}

interface Ticket {
  connector: string;
  redirectUri: string;
  challenge: string;
  verifier: string;
  code: string;
}

const HEADERS = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

function json(status: number, body: object, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...HEADERS, ...headers } });
}

const tokenError = (status: number, error: string, headers?: Record<string, string>) => json(status, { error }, headers);

function errorPage(request: Request, env: Env, status: number, kind: "invalid" | "expired" | "unavailable" | "rateLimited", headers: Record<string, string> = {}): Response {
  const language = languageOf(request);
  const message = kind === "rateLimited" ? copy[language].rateLimited : messages[language][kind];
  const rendered = page(language, messages[language].title, "", `\n  <p role="alert">${escapeHtml(message)}</p>`, "", false, brandName(env));
  const all = new Headers(rendered.headers);
  for (const [name, value] of Object.entries(headers)) all.set(name, value);
  return new Response(rendered.body, { status, headers: all });
}

function redirect(location: string, cookie: string): Response {
  return new Response(null, { status: 302, headers: { ...HEADERS, Location: location, "Set-Cookie": cookie } });
}

const cookie = (value: string, maxAge: number) => `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

function hasRepeats(params: URLSearchParams): boolean {
  return new Set(params.keys()).size !== [...params.keys()].length;
}

async function start(request: Request, env: Env, config: Config): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const connector = params.get("connector") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  const appState = params.get("state") ?? "";
  const challenge = params.get("code_challenge") ?? "";
  const port = Number(/^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})$/.exec(redirectUri)?.[1]);
  if (hasRepeats(params) || !Object.hasOwn(CONNECTORS, connector) || !(port >= 1024 && port <= 65535)
      || !appState || appState.length > 256 || !/^[A-Za-z0-9_-]{43}$/.test(challenge) || params.get("code_challenge_method") !== "S256") {
    return errorPage(request, env, 400, "invalid");
  }
  const verifier = randomString();
  const nonce = randomString();
  const state: State = { connector, redirectUri, appState, challenge, verifier, nonce };
  const google = new URL(GOOGLE_AUTHORIZE_URL);
  google.search = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.callback,
    scope: CONNECTORS[connector]!,
    state: await seal(config.secret, "state", state, STATE_SECONDS),
    code_challenge: await sha256(verifier),
    code_challenge_method: "S256",
    access_type: "offline",
    prompt: "consent",
  }).toString();
  return redirect(google.href, cookie(nonce, STATE_SECONDS));
}

async function callback(request: Request, env: Env, config: Config): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const state = hasRepeats(params) ? null : await unseal<State>(config.secret, "state", params.get("state") ?? "");
  const sameBrowser = state && (request.headers.get("cookie") ?? "").split(";").some((part) => part.trim() === `${COOKIE}=${state.nonce}`);
  if (!state || !sameBrowser) return errorPage(request, env, 400, "expired");
  const error = params.get("error");
  const code = params.get("code");
  const result: Record<string, string> = !error && code
    // The code is exchanged only when the app proves it holds the PKCE
    // verifier. Google accepts a code once, which is what stops a replay.
    ? { code: await seal(config.secret, "ticket", { connector: state.connector, redirectUri: state.redirectUri, challenge: state.challenge, verifier: state.verifier, code } satisfies Ticket, TICKET_SECONDS) }
    : { error: error === "access_denied" ? "access_denied" : "server_error" };
  return redirect(`${state.redirectUri}/?${new URLSearchParams({ ...result, state: state.appState })}`, cookie("", 0));
}

/** One call to Google's token endpoint, reduced to what the app may see. */
async function exchange(config: Config, grant: Record<string, string>): Promise<Response> {
  let status = 0;
  let body: Record<string, unknown> = {};
  try {
    const response = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ ...grant, client_id: config.clientId, client_secret: config.clientSecret }).toString(),
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    status = response.status;
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    // Unreachable, timed out or not JSON: reported below as temporary.
  }
  if (status === 200 && typeof body.access_token === "string" && typeof body.expires_in === "number") {
    const { access_token, expires_in, scope, token_type, refresh_token } = body;
    // JSON drops the members Google did not send.
    return json(200, { access_token, expires_in, scope, token_type, refresh_token });
  }
  const error = typeof body?.error === "string" && /^[a-z_]{1,40}$/.test(body.error) ? body.error : "unknown";
  // invalid_grant makes the app ask the user to connect again, so it is only
  // passed on when Google itself refused the grant.
  if ((status === 400 || status === 401 || status === 403) && (error === "invalid_grant" || error === "unauthorized_client")) {
    return tokenError(400, "invalid_grant");
  }
  console.warn(`connect: Google token request failed (status ${status}, error ${error})`);
  return tokenError(502, "temporarily_unavailable");
}

async function token(request: Request, config: Config): Promise<Response> {
  const type = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") return tokenError(400, "invalid_request");
  const params = new URLSearchParams(await request.text());
  const grantType = params.get("grant_type");
  const connector = params.get("connector");
  const fields = grantType === "authorization_code" ? ["code", "code_verifier", "redirect_uri"]
    : grantType === "refresh_token" ? ["refresh_token"] : null;
  if (hasRepeats(params) || !fields || !connector || fields.some((name) => !params.get(name))) return tokenError(400, "invalid_request");
  if (!Object.hasOwn(CONNECTORS, connector)) return tokenError(400, "invalid_target");
  if (grantType === "refresh_token") return exchange(config, { grant_type: grantType, refresh_token: params.get("refresh_token")! });
  const ticket = await unseal<Ticket>(config.secret, "ticket", params.get("code")!);
  const verifier = params.get("code_verifier")!;
  if (!ticket || ticket.connector !== connector || ticket.redirectUri !== params.get("redirect_uri")
      // RFC 7636: a short verifier is not accepted even when it matches.
      || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || ticket.challenge !== await sha256(verifier)) {
    return tokenError(400, "invalid_grant");
  }
  return exchange(config, { grant_type: "authorization_code", code: ticket.code, code_verifier: ticket.verifier, redirect_uri: config.callback });
}

/** Everything under /connect/. */
export async function connect(request: Request, env: Env): Promise<Response> {
  const config = configOf(env);
  const path = new URL(request.url).pathname;
  const isToken = path === "/connect/token";
  if (config !== "invalid" && (!config || !Object.hasOwn(RULES, path) || request.method !== (isToken ? "POST" : "GET"))) {
    return new Response("Not found", { status: 404, headers: HEADERS });
  }
  // An invalid setup answers 503 on every /connect/ path.
  if (config === "invalid" || !config) {
    console.error("connect: CONNECT_GOOGLE_CLIENT_ID and CONNECT_GOOGLE_CLIENT_SECRET must both be set, for a Google project other than GOOGLE_CLIENT_ID's");
    return isToken ? tokenError(503, "temporarily_unavailable") : errorPage(request, env, 503, "unavailable");
  }
  try {
    const ip = request.headers.get("cf-connecting-ip");
    const limit = await consume(env.DB, `connect:${path}:${ip ? normalizeIP(ip, { ipv6Subnet: 64 }) : "unknown"}`, RULES[path]!);
    if (!limit.allowed) {
      const headers = { "Retry-After": String(limit.retryAfter) };
      return isToken ? tokenError(429, "slow_down", headers) : errorPage(request, env, 429, "rateLimited", headers);
    }
    if (isToken) return await token(request, config);
    return await (path === "/connect/start" ? start : callback)(request, env, config);
  } catch (error) {
    // The message may quote the request, so only the kind of error is logged.
    console.error(`connect: ${path} failed (${error instanceof Error ? error.name : "unknown error"})`);
    return isToken ? tokenError(502, "temporarily_unavailable") : errorPage(request, env, 502, "unavailable");
  }
}
