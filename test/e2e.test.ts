// End-to-end tests for the iDoris passport worker, run against a local
// `wrangler dev` by scripts/run-tests.mjs. Env: TEST_BASE_URL, MAIL_CAPTURE_URL.
import assert from "node:assert/strict";
import { createHash, createPublicKey, randomBytes, verify as cryptoVerify } from "node:crypto";
import test from "node:test";

const BASE = process.env.TEST_BASE_URL ?? "http://127.0.0.1:8787";
const MAIL = process.env.MAIL_CAPTURE_URL ?? "http://127.0.0.1:9999";
const AUTH = `${BASE}/api/auth`;
const CLIENT_ID = "pilothouse-macos";
const REDIRECT_URI = "dev.pilothouse.passport:/callback";

type Mail = { to?: string[]; subject?: string; text?: string };

function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString("base64url");
}

function pkce() {
  const verifier = b64url(randomBytes(48));
  return { verifier, challenge: b64url(createHash("sha256").update(verifier).digest()) };
}

class CookieJar {
  private cookies = new Map<string, string>();
  store(response: Response) {
    const raw: string[] = (response.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
    for (const line of raw) {
      const [pair] = line.split(";");
      const eq = pair.indexOf("=");
      if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
  header(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

async function post(path: string, body: unknown, jar?: CookieJar): Promise<{ status: number; json: any; response: Response }> {
  const response = await fetch(`${AUTH}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      // Browsers always send Origin on cross-/same-site POSTs; Better Auth's
      // origin check rejects POSTs without one.
      Origin: BASE,
      ...(jar?.header() ? { Cookie: jar.header() } : {}),
    },
    body: JSON.stringify(body),
  });
  jar?.store(response);
  const json = await response.json().catch(() => null);
  return { status: response.status, json, response };
}

async function postForm(path: string, params: Record<string, string>): Promise<{ status: number; json: any }> {
  const response = await fetch(`${AUTH}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", Origin: BASE },
    body: new URLSearchParams(params).toString(),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}

async function latestMail(to: string): Promise<Mail | null> {
  const res = await fetch(`${MAIL}/latest?to=${encodeURIComponent(to)}`);
  return (await res.json()) as Mail | null;
}

async function waitForOtp(to: string, timeoutMs = 15_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const mail = await latestMail(to);
    const match = mail?.text?.match(/\b(\d{6})\b/);
    if (match) return match[1];
    if (Date.now() > deadline) throw new Error(`no OTP mail captured for ${to}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

function authorizeUrl(challenge = pkce().challenge, extra: Record<string, string> = {}): string {
  const url = new URL(`${AUTH}/oauth2/authorize`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", CLIENT_ID);
  url.searchParams.set("redirect_uri", REDIRECT_URI);
  url.searchParams.set("scope", "openid offline_access");
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
  return url.toString();
}

/**
 * Calls the authorize endpoint and returns the redirect target. Node's fetch
 * sends `sec-fetch-mode: cors`, which Better Auth treats as a browser fetch
 * and answers with 200 {redirect:true,url} instead of a real 302 — accept both.
 */
async function authorizeLocation(url: string): Promise<string> {
  const res = await fetch(url, { redirect: "manual" });
  if (res.status === 302 || res.status === 303) {
    const location = res.headers.get("location");
    assert.ok(location, "redirect response must carry a Location header");
    return location;
  }
  assert.equal(res.status, 200, `authorize should redirect, got ${res.status}`);
  const json = (await res.json()) as any;
  assert.equal(json?.redirect, true, "expected a JSON redirect payload");
  assert.ok(typeof json?.url === "string", "JSON redirect must carry url");
  return json.url as string;
}

/** Runs authorize -> sign-in (email OTP) -> consent, returns the callback params. */
async function loginAndAuthorize(email: string): Promise<{ code: string; state: string; jar: CookieJar; verifier: string }> {
  const { verifier, challenge } = pkce();
  const state = b64url(randomBytes(16));
  const nonce = b64url(randomBytes(16));

  const location = await authorizeLocation(authorizeUrl(challenge, { state, nonce }));
  assert.ok(location.includes("/sign-in"), `expected sign-in redirect, got ${location}`);
  const oauthQuery = new URL(location, BASE).search.slice(1);

  const send = await post("/email-otp/send-verification-otp", { email, type: "sign-in" });
  assert.equal(send.status, 200, `send otp failed: ${JSON.stringify(send.json)}`);
  const otp = await waitForOtp(email);

  const jar = new CookieJar();
  const signIn = await post("/sign-in/email-otp", { email, otp, oauth_query: oauthQuery }, jar);
  assert.equal(signIn.status, 200, `sign-in failed: ${JSON.stringify(signIn.json)}`);
  assert.equal(signIn.json?.redirect, true);

  let url: string = signIn.json.url;
  if (url.includes("/consent")) {
    const consentQuery = new URL(url, BASE).search.slice(1);
    const consent = await post("/oauth2/consent", { accept: true, oauth_query: consentQuery }, jar);
    assert.equal(consent.status, 200, `consent failed: ${JSON.stringify(consent.json)}`);
    assert.equal(consent.json?.redirect, true);
    url = consent.json.url;
  }
  assert.ok(url.startsWith(`${REDIRECT_URI}?`), `expected native callback, got ${url}`);
  const callback = new URL(url);
  const code = callback.searchParams.get("code");
  assert.ok(code, "callback must carry a code");
  assert.equal(callback.searchParams.get("state"), state);
  return { code, state, jar, verifier };
}

async function exchangeCode(code: string, verifier: string, redirectUri = REDIRECT_URI) {
  return postForm("/oauth2/token", {
    grant_type: "authorization_code",
    client_id: CLIENT_ID,
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
  });
}

function decodeJwt(token: string): { header: any; payload: any; signature: Buffer; signed: string } {
  const [h, p, s] = token.split(".");
  return {
    header: JSON.parse(Buffer.from(h, "base64url").toString()),
    payload: JSON.parse(Buffer.from(p, "base64url").toString()),
    signature: Buffer.from(s, "base64url"),
    signed: `${h}.${p}`,
  };
}

async function jwksEd25519Key() {
  const res = await fetch(`${AUTH}/jwks`);
  assert.equal(res.status, 200);
  const jwks = (await res.json()) as any;
  const jwk = jwks.keys.find((k: any) => k.kty === "OKP" && k.crv === "Ed25519" && k.alg === "EdDSA");
  assert.ok(jwk, "jwks must contain an EdDSA (Ed25519) public key");
  return jwk;
}

function assertValidIdToken(idToken: string, expected: { aud: string; nonce?: string }, jwk: any) {
  const { header, payload, signature, signed } = decodeJwt(idToken);
  assert.equal(header.alg, "EdDSA");
  const key = createPublicKey({ key: jwk, format: "jwk" });
  assert.ok(cryptoVerify(null, Buffer.from(signed), key, signature), "id_token signature must verify against JWKS");
  assert.equal(payload.iss, BASE);
  assert.equal(payload.aud, expected.aud);
  if (expected.nonce) assert.equal(payload.nonce, expected.nonce);
  assert.ok(payload.sub && typeof payload.sub === "string", "sub must be non-empty");
  return payload;
}

test("jwks exposes an EdDSA key and OIDC discovery is correct", async () => {
  const jwk = await jwksEd25519Key();
  assert.ok(jwk.x, "Ed25519 public key must have x");

  const res = await fetch(`${BASE}/.well-known/openid-configuration`);
  assert.equal(res.status, 200);
  const doc = (await res.json()) as any;
  assert.equal(doc.issuer, BASE);
  assert.equal(doc.authorization_endpoint, `${AUTH}/oauth2/authorize`);
  assert.equal(doc.token_endpoint, `${AUTH}/oauth2/token`);
  assert.equal(doc.jwks_uri, `${AUTH}/jwks`);
  assert.ok(doc.code_challenge_methods_supported?.includes("S256"));
});

test("pilothouse-macos is registered; authorize redirects to /sign-in", async () => {
  const location = await authorizeLocation(authorizeUrl(undefined, { state: "s", nonce: "n" }));
  assert.ok(location.includes("/sign-in?"), `expected /sign-in redirect, got ${location}`);
  const params = new URL(location, BASE).searchParams;
  assert.equal(params.get("client_id"), CLIENT_ID);
  assert.ok(params.get("sig"), "oauth query must be signed");
});

test("full authorization code flow: OTP sign-in, consent, PKCE token exchange, refresh", async (t) => {
  const jwk = await jwksEd25519Key();
  const email = "alice@example.com";
  const { code, verifier } = await loginAndAuthorize(email);

  const token = await exchangeCode(code, verifier);
  assert.equal(token.status, 200, `token exchange failed: ${JSON.stringify(token.json)}`);
  assert.ok(token.json.id_token, "id_token present");
  assert.ok(token.json.refresh_token, "refresh_token present (offline_access)");
  assert.equal(token.json.token_type, "Bearer");

  const idPayload = assertValidIdToken(token.json.id_token, { aud: CLIENT_ID }, jwk);

  const refreshed = await postForm("/oauth2/token", {
    grant_type: "refresh_token",
    client_id: CLIENT_ID,
    refresh_token: token.json.refresh_token,
  });
  assert.equal(refreshed.status, 200, `refresh failed: ${JSON.stringify(refreshed.json)}`);
  assert.ok(refreshed.json.id_token, "refreshed id_token present");
  const refreshedPayload = assertValidIdToken(refreshed.json.id_token, { aud: CLIENT_ID }, jwk);
  assert.equal(refreshedPayload.sub, idPayload.sub, "refresh keeps the same subject");

  await t.test("nonce is carried into the id_token", async () => {
    const nonce = b64url(randomBytes(16));
    const { verifier: v, challenge } = pkce();
    const location = await authorizeLocation(`${AUTH}/oauth2/authorize?response_type=code&client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&scope=openid%20offline_access&state=s&nonce=${nonce}&code_challenge=${challenge}&code_challenge_method=S256`);
    const oauthQuery = new URL(location, BASE).search.slice(1);
    await post("/email-otp/send-verification-otp", { email, type: "sign-in" });
    const otp = await waitForOtp(email);
    const jar = new CookieJar();
    const signIn = await post("/sign-in/email-otp", { email, otp, oauth_query: oauthQuery }, jar);
    let url: string = signIn.json.url;
    if (url.includes("/consent")) {
      const consent = await post("/oauth2/consent", { accept: true, oauth_query: new URL(url, BASE).search.slice(1) }, jar);
      url = consent.json.url;
    }
    const code2 = new URL(url).searchParams.get("code")!;
    const token2 = await exchangeCode(code2, v);
    assert.equal(token2.status, 200);
    const payload = assertValidIdToken(token2.json.id_token, { aud: CLIENT_ID, nonce }, jwk);
    assert.equal(payload.nonce, nonce);
  });
});

test("negative cases are rejected", async () => {
  const email = "dave@example.com";
  const { code, verifier } = await loginAndAuthorize(email);

  const wrongVerifier = await exchangeCode(code, b64url(randomBytes(48)));
  assert.equal(wrongVerifier.status, 400, `wrong code_verifier must be rejected: ${JSON.stringify(wrongVerifier.json)}`);
  assert.equal(wrongVerifier.json?.error, "invalid_grant");

  const { code: code2, verifier: verifier2 } = await loginAndAuthorize(email);
  const wrongRedirect = await exchangeCode(code2, verifier2, "dev.pilothouse.passport:/other");
  assert.equal(wrongRedirect.status, 400, `wrong redirect_uri must be rejected: ${JSON.stringify(wrongRedirect.json)}`);

  // An unknown client must never reach the sign-in page; Better Auth answers
  // with an error (HTTP error, or a JSON redirect to the error page).
  const unknown = await fetch(`${AUTH}/oauth2/authorize?response_type=code&client_id=not-registered&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&scope=openid&code_challenge=${pkce().challenge}&code_challenge_method=S256`, { redirect: "manual" });
  if (unknown.status < 400) {
    const body = (await unknown.json().catch(() => null)) as any;
    assert.ok(body?.redirect && body.url.includes("error=invalid_client"), `unknown client_id must be rejected, got ${unknown.status} ${JSON.stringify(body)}`);
  }
});

test("sub is stable per email and differs across emails", async () => {
  const jwk = await jwksEd25519Key();
  const email = "alice@example.com";
  const first = await loginAndAuthorize(email);
  const firstToken = await exchangeCode(first.code, first.verifier);
  assert.equal(firstToken.status, 200);
  const sub1 = assertValidIdToken(firstToken.json.id_token, { aud: CLIENT_ID }, jwk).sub;

  const second = await loginAndAuthorize(email);
  const secondToken = await exchangeCode(second.code, second.verifier);
  assert.equal(secondToken.status, 200);
  const sub2 = assertValidIdToken(secondToken.json.id_token, { aud: CLIENT_ID }, jwk).sub;
  assert.equal(sub2, sub1, "same email must yield the same sub");

  const other = await loginAndAuthorize("erin@example.com");
  const otherToken = await exchangeCode(other.code, other.verifier);
  assert.equal(otherToken.status, 200);
  const sub3 = assertValidIdToken(otherToken.json.id_token, { aud: CLIENT_ID }, jwk).sub;
  assert.notEqual(sub3, sub1, "different email must yield a different sub");
});
