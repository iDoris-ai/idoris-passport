// End-to-end tests for the iDoris passport worker, run against a local
// `wrangler dev` by scripts/run-tests.mjs. Env: TEST_BASE_URL, MAIL_CAPTURE_URL.
// Every test case uses its own email address and reads the latest mail sent
// to that address, so cases never pick up each other's OTP codes.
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

let emailCounter = 0;
/** A fresh mailbox per call, so tests never share OTP codes. */
function freshEmail(): string {
  emailCounter += 1;
  return `user-${Date.now()}-${emailCounter}@example.com`;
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

async function get(path: string, jar?: CookieJar): Promise<{ status: number; json: any }> {
  const response = await fetch(`${AUTH}${path}`, {
    headers: { Accept: "application/json", Origin: BASE, ...(jar?.header() ? { Cookie: jar.header() } : {}) },
  });
  jar?.store(response);
  return { status: response.status, json: await response.json().catch(() => null) };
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

/** Polls the latest mail for this address only, until a 6-digit code appears. */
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

/** Sends an OTP and signs in, returning the session cookie jar. */
async function signIn(email: string): Promise<CookieJar> {
  const send = await post("/email-otp/send-verification-otp", { email, type: "sign-in" });
  assert.equal(send.status, 200, `send otp failed: ${JSON.stringify(send.json)}`);
  const otp = await waitForOtp(email);
  const jar = new CookieJar();
  const result = await post("/sign-in/email-otp", { email, otp }, jar);
  assert.equal(result.status, 200, `sign-in failed: ${JSON.stringify(result.json)}`);
  assert.ok(jar.header().length > 0, "sign-in must set a session cookie");
  return jar;
}

/**
 * Runs authorize -> sign-in (email OTP) -> consent, returns the callback params.
 * The first authorization of a fresh account must land on the consent page,
 * and the consent is submitted explicitly — a flow that skips it must fail here.
 */
async function loginAndAuthorize(email: string, opts: { nonce?: string; expectConsent?: boolean } = {}): Promise<{ code: string; state: string; jar: CookieJar; verifier: string }> {
  const expectConsent = opts.expectConsent ?? true;
  const { verifier, challenge } = pkce();
  const state = b64url(randomBytes(16));

  const location = await authorizeLocation(authorizeUrl(challenge, { state, ...(opts.nonce ? { nonce: opts.nonce } : {}) }));
  assert.ok(location.includes("/sign-in"), `expected sign-in redirect, got ${location}`);
  const oauthQuery = new URL(location, BASE).search.slice(1);

  const session = await signInWithQuery(email, oauthQuery);

  let url: string = session.url;
  if (url.includes("/consent")) {
    const consentQuery = new URL(url, BASE).search.slice(1);
    const consent = await post("/oauth2/consent", { accept: true, oauth_query: consentQuery }, session.jar);
    assert.equal(consent.status, 200, `consent failed: ${JSON.stringify(consent.json)}`);
    assert.equal(consent.json?.redirect, true);
    url = consent.json.url;
  } else {
    assert.ok(!expectConsent, `expected the consent page on first authorization, got ${url}`);
  }

  assert.ok(url.startsWith(`${REDIRECT_URI}?`), `expected native callback, got ${url}`);
  const callback = new URL(url);
  const code = callback.searchParams.get("code");
  assert.ok(code, "callback must carry a code");
  assert.equal(callback.searchParams.get("state"), state);
  return { code, state, jar: session.jar, verifier };
}

/** Signs in with a signed oauth_query; returns the session jar and the post-login url. */
async function signInWithQuery(email: string, oauthQuery: string): Promise<{ jar: CookieJar; url: string }> {
  const send = await post("/email-otp/send-verification-otp", { email, type: "sign-in" });
  assert.equal(send.status, 200, `send otp failed: ${JSON.stringify(send.json)}`);
  const otp = await waitForOtp(email);
  const jar = new CookieJar();
  const signInRes = await post("/sign-in/email-otp", { email, otp, oauth_query: oauthQuery }, jar);
  assert.equal(signInRes.status, 200, `sign-in failed: ${JSON.stringify(signInRes.json)}`);
  assert.equal(signInRes.json?.redirect, true);
  return { jar, url: signInRes.json.url as string };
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

async function refresh(refreshToken: string) {
  return postForm("/oauth2/token", {
    grant_type: "refresh_token",
    client_id: CLIENT_ID,
    refresh_token: refreshToken,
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
  assert.deepEqual(doc.scopes_supported, ["openid", "offline_access"], "only openid and offline_access are offered");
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
  const email = freshEmail();
  const { code, verifier } = await loginAndAuthorize(email);

  const token = await exchangeCode(code, verifier);
  assert.equal(token.status, 200, `token exchange failed: ${JSON.stringify(token.json)}`);
  assert.ok(token.json.id_token, "id_token present");
  assert.ok(token.json.refresh_token, "refresh_token present (offline_access)");
  assert.equal(token.json.token_type, "Bearer");

  const idPayload = assertValidIdToken(token.json.id_token, { aud: CLIENT_ID }, jwk);

  const refreshed = await refresh(token.json.refresh_token);
  assert.equal(refreshed.status, 200, `refresh failed: ${JSON.stringify(refreshed.json)}`);
  assert.ok(refreshed.json.id_token, "refreshed id_token present");
  const refreshedPayload = assertValidIdToken(refreshed.json.id_token, { aud: CLIENT_ID }, jwk);
  assert.equal(refreshedPayload.sub, idPayload.sub, "refresh keeps the same subject");

  await t.test("nonce is carried into the id_token", async () => {
    const nonce = b64url(randomBytes(16));
    const fresh = await loginAndAuthorize(freshEmail(), { nonce });
    const token2 = await exchangeCode(fresh.code, fresh.verifier);
    assert.equal(token2.status, 200);
    const payload = assertValidIdToken(token2.json.id_token, { aud: CLIENT_ID, nonce }, jwk);
    assert.equal(payload.nonce, nonce);
  });
});

test("negative cases are rejected", async () => {
  const email = freshEmail();
  const { code, verifier } = await loginAndAuthorize(email);

  const wrongVerifier = await exchangeCode(code, b64url(randomBytes(48)));
  assert.equal(wrongVerifier.status, 400, `wrong code_verifier must be rejected: ${JSON.stringify(wrongVerifier.json)}`);
  assert.equal(wrongVerifier.json?.error, "invalid_grant");

  const second = await loginAndAuthorize(freshEmail());
  const wrongRedirect = await exchangeCode(second.code, second.verifier, "dev.pilothouse.passport:/other");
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
  const email = freshEmail();
  const first = await loginAndAuthorize(email);
  const firstToken = await exchangeCode(first.code, first.verifier);
  assert.equal(firstToken.status, 200);
  const sub1 = assertValidIdToken(firstToken.json.id_token, { aud: CLIENT_ID }, jwk).sub;

  // Second authorization for the same account: consent is remembered, so no
  // consent page appears — that is the plugin's documented behavior.
  const second = await loginAndAuthorize(email, { expectConsent: false });
  const secondToken = await exchangeCode(second.code, second.verifier);
  assert.equal(secondToken.status, 200);
  const sub2 = assertValidIdToken(secondToken.json.id_token, { aud: CLIENT_ID }, jwk).sub;
  assert.equal(sub2, sub1, "same email must yield the same sub");

  const other = await loginAndAuthorize(freshEmail());
  const otherToken = await exchangeCode(other.code, other.verifier);
  assert.equal(otherToken.status, 200);
  const sub3 = assertValidIdToken(otherToken.json.id_token, { aud: CLIENT_ID }, jwk).sub;
  assert.notEqual(sub3, sub1, "different email must yield a different sub");
});

test("authorize without code_challenge is rejected before any sign-in redirect", async () => {
  const url = new URL(`${AUTH}/oauth2/authorize`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", CLIENT_ID);
  url.searchParams.set("redirect_uri", REDIRECT_URI);
  url.searchParams.set("scope", "openid offline_access");
  url.searchParams.set("state", "no-pkce");
  const location = await authorizeLocation(url.toString());
  assert.ok(!location.includes("/sign-in"), `must not enter the sign-in page, got ${location}`);
  assert.ok(location.includes("error=invalid_request"), `expected invalid_request, got ${location}`);
});

test("authorization code is single-use", async () => {
  const { code, verifier } = await loginAndAuthorize(freshEmail());
  const first = await exchangeCode(code, verifier);
  assert.equal(first.status, 200, `first exchange must succeed: ${JSON.stringify(first.json)}`);
  const replay = await exchangeCode(code, verifier);
  assert.equal(replay.status, 400, `code reuse must be rejected: ${JSON.stringify(replay.json)}`);
  assert.equal(replay.json?.error, "invalid_grant");
});

test("refresh token rotation invalidates the old token; replay revokes the whole family", async () => {
  const { code, verifier } = await loginAndAuthorize(freshEmail());
  const token = await exchangeCode(code, verifier);
  assert.equal(token.status, 200);
  const rt1 = token.json.refresh_token;
  assert.ok(rt1);

  const rotated = await refresh(rt1);
  assert.equal(rotated.status, 200, `rotation must succeed: ${JSON.stringify(rotated.json)}`);
  const rt2 = rotated.json.refresh_token;
  assert.ok(rt2 && rt2 !== rt1, "rotation must issue a new refresh token");

  const oldReplay = await refresh(rt1);
  assert.equal(oldReplay.status, 400, `the rotated-out token must be invalid: ${JSON.stringify(oldReplay.json)}`);

  const afterReplay = await refresh(rt2);
  assert.equal(afterReplay.status, 400, `replaying a rotated token must revoke the whole family: ${JSON.stringify(afterReplay.json)}`);
});

test("authorize with an unregistered redirect_uri never enters the sign-in page", async () => {
  const url = authorizeUrl(pkce().challenge, { redirect_uri: "dev.pilothouse.passport:/other" });
  const res = await fetch(url, { redirect: "manual" });
  const location = res.headers.get("location") ?? "";
  const body = res.status === 200 ? JSON.stringify(await res.json().catch(() => null)) : "";
  assert.ok(
    !location.includes("/sign-in") && !body.includes("/sign-in"),
    `an unregistered redirect_uri must not reach the sign-in page (status ${res.status}, location ${location}, body ${body})`,
  );
});

test("email and profile scopes are rejected at the authorize endpoint", async () => {
  const location = await authorizeLocation(authorizeUrl(pkce().challenge, { scope: "openid email profile" }));
  assert.ok(!location.includes("/sign-in"), `must not enter the sign-in page, got ${location}`);
  assert.ok(location.includes("error=invalid_scope"), `expected invalid_scope, got ${location}`);
});

test("a signed-in session cannot create, list, update or delete OAuth clients", async () => {
  const jar = await signIn(freshEmail());

  const create = await post("/oauth2/create-client", {
    client_name: "attacker app",
    redirect_uris: ["https://attacker.example/cb"],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    scope: "openid email offline_access",
  }, jar);
  assert.equal(create.status, 401, `create-client must be denied: ${JSON.stringify(create.json)}`);

  const list = await get("/oauth2/get-clients", jar);
  assert.equal(list.status, 401, `list must be denied: ${JSON.stringify(list.json)}`);

  const update = await post("/oauth2/update-client", { client_id: CLIENT_ID, update: { client_name: "hijacked" } }, jar);
  assert.equal(update.status, 401, `update must be denied: ${JSON.stringify(update.json)}`);

  const del = await post("/oauth2/delete-client", { client_id: CLIENT_ID }, jar);
  assert.equal(del.status, 401, `delete must be denied: ${JSON.stringify(del.json)}`);

  // The first-party client is untouched and still works.
  const location = await authorizeLocation(authorizeUrl(pkce().challenge, { state: "s" }));
  assert.ok(location.includes("/sign-in?"), "pilothouse-macos must still resolve");
});
