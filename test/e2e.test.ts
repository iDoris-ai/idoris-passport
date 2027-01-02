// End-to-end tests for the iDoris passport worker, run against a local
// `wrangler dev` by scripts/run-tests.mjs. Env: TEST_BASE_URL, MAIL_CAPTURE_URL.
// Every test case uses its own email address and reads the latest mail sent
// to that address, so cases never pick up each other's OTP codes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
async function loginAndAuthorize(email: string, opts: { nonce?: string; expectConsent?: boolean; extra?: Record<string, string> } = {}): Promise<{ code: string; state: string; jar: CookieJar; verifier: string }> {
  const expectConsent = opts.expectConsent ?? true;
  const { verifier, challenge } = pkce();
  const state = b64url(randomBytes(16));

  const location = await authorizeLocation(authorizeUrl(challenge, { state, ...(opts.nonce ? { nonce: opts.nonce } : {}), ...opts.extra }));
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

async function refresh(refreshToken: string, extra: Record<string, string> = {}) {
  return postForm("/oauth2/token", {
    grant_type: "refresh_token",
    client_id: CLIENT_ID,
    refresh_token: refreshToken,
    ...extra,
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
  assert.deepEqual(doc.scopes_supported, ["openid", "offline_access", "email"], "openid, offline_access, and email are offered");
  // email / email_verified stay off this list so the claims parameter cannot
  // request them. The email scope still delivers both to a client that was granted it.
  assert.deepEqual(doc.claims_supported, ["sub", "iss", "aud", "exp", "iat", "sid", "scope", "azp"]);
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

test("refresh token rotation: the old token replays the same response within the grace hour and keeps the family alive", async () => {
  const { code, verifier } = await loginAndAuthorize(freshEmail());
  const token = await exchangeCode(code, verifier);
  assert.equal(token.status, 200);
  const rt1 = token.json.refresh_token;
  assert.ok(rt1);

  const rotated = await refresh(rt1);
  assert.equal(rotated.status, 200, `rotation must succeed: ${JSON.stringify(rotated.json)}`);
  const rt2 = rotated.json.refresh_token;
  assert.ok(rt2 && rt2 !== rt1, "rotation must issue a new refresh token");

  // A client that lost the reply retries with rt1: it gets the same answer back,
  // not invalid_grant, and nobody is signed out.
  const retry = await refresh(rt1);
  assert.equal(retry.status, 200, `a retry with the rotated token inside the grace hour must succeed: ${JSON.stringify(retry.json)}`);
  assert.equal(retry.json.refresh_token, rt2, "the retry must replay the same refresh token, not mint another one");
  assert.equal(retry.json.access_token, rotated.json.access_token, "the retry must replay the same access token");

  const next = await refresh(rt2);
  assert.equal(next.status, 200, `the family must stay alive after a replay inside the grace hour: ${JSON.stringify(next.json)}`);
  const rt3 = next.json.refresh_token;
  assert.ok(rt3 && rt3 !== rt2);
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

test("a client that did not register email is rejected for email alone", async () => {
  // `profile` is asserted on its own after the authorize rate-limit window
  // resets. Bundling it here would let profile alone produce invalid_scope.
  const emailOnly = await authorizeLocation(authorizeUrl(pkce().challenge, { scope: "openid email" }));
  assert.ok(!emailOnly.includes("/sign-in"), `email alone must not enter the sign-in page, got ${emailOnly}`);
  assert.ok(emailOnly.includes("error=invalid_scope"), `expected invalid_scope for email, got ${emailOnly}`);
});

test("with AIRACCOUNT off (this phase), AirAccount surfaces are absent and wallet scope is rejected", async () => {
  for (const path of ["/", "/apply", "/admin/communities", "/admin/communities/example/approve"]) {
    for (const method of ["GET", "POST"]) {
      assert.equal((await fetch(BASE + path, { method })).status, 404, path);
    }
  }
  assert.equal((await fetch(BASE + "/brand/logo.webp", { method: "POST" })).status, 404);
  const logo = await fetch(BASE + "/brand/doris.webp");
  assert.equal(logo.status, 200, "iDoris sign-in mascot is served with AIRACCOUNT off");
  assert.equal(logo.headers.get("content-type"), "image/webp");
  assert.equal(logo.headers.get("cache-control"), "no-cache");
  // The /airaccount page does not exist.
  const page = await fetch(`${BASE}/airaccount`);
  assert.equal(page.status, 404, `/airaccount must 404 while AIRACCOUNT is off, got ${page.status}`);
  // Check the serialized translations and scripts as well as the visible UI.
  for (const language of ["zh", "en"]) {
    for (const path of ["/sign-in", "/consent"]) {
      const response = await fetch(BASE + path, { headers: { "Accept-Language": language } });
      assert.equal(response.status, 200);
      assert.doesNotMatch(await response.text(), /airaccount|passkey/i);
    }
  }
  // The plugin endpoints are not registered.
  const options = await fetch(`${AUTH}/airaccount/sign-in/options`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", Origin: BASE },
    body: "{}",
  });
  assert.equal(options.status, 404, `airaccount endpoints must 404 while off, got ${options.status}`);
  const status = await fetch(`${AUTH}/airaccount/status`, { headers: { Accept: "application/json", Origin: BASE } });
  assert.equal(status.status, 404, `airaccount/status must 404 while off, got ${status.status}`);
  // The wallet scope is unknown and rejected with invalid_scope.
  const location = await authorizeLocation(authorizeUrl(pkce().challenge, { scope: "openid wallet" }));
  assert.ok(!location.includes("/sign-in"), `must not enter the sign-in page, got ${location}`);
  assert.ok(location.includes("error=invalid_scope"), `expected invalid_scope for wallet, got ${location}`);
  // Keep scope, callback and PKCE valid so only client resolution can fail.
  const demoLocation = await authorizeLocation(authorizeUrl(pkce().challenge, {
    client_id: "airaccount-demo-web",
    redirect_uri: "https://demo.aastar.io/api/auth/callback/airaccount",
    scope: "openid",
  }));
  assert.equal(new URL(demoLocation, BASE).searchParams.get("error"), "invalid_client");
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

// --- Community Town (web client) --------------------------------------------
const CT_CLIENT_ID = "community-town-web";
const CT_REDIRECT_HTTPS = "https://town.aastar.io/auth/callback";
const CT_REDIRECT_LOOPBACK = "http://127.0.0.1:5173/auth/callback";

function ctAuthorizeUrl(redirectUri: string, challenge = pkce().challenge, extra: Record<string, string> = {}): string {
  return authorizeUrl(challenge, { client_id: CT_CLIENT_ID, redirect_uri: redirectUri, ...extra });
}

test("community-town-web is registered; authorize redirects to /sign-in", async () => {
  for (const redirectUri of [CT_REDIRECT_HTTPS, CT_REDIRECT_LOOPBACK]) {
    const location = await authorizeLocation(ctAuthorizeUrl(redirectUri, undefined, { state: "s", nonce: "n" }));
    assert.ok(location.includes("/sign-in?"), `expected /sign-in redirect for ${redirectUri}, got ${location}`);
    const params = new URL(location, BASE).searchParams;
    assert.equal(params.get("client_id"), CT_CLIENT_ID);
    assert.ok(params.get("sig"), "oauth query must be signed");
  }
});

test("community-town-web full flow: OTP sign-in, consent, https callback, PKCE token exchange", async () => {
  const jwk = await jwksEd25519Key();
  const email = freshEmail();
  const { verifier, challenge } = pkce();
  const state = b64url(randomBytes(16));
  const nonce = b64url(randomBytes(16));

  const location = await authorizeLocation(ctAuthorizeUrl(CT_REDIRECT_HTTPS, challenge, { state, nonce }));
  assert.ok(location.includes("/sign-in"), `expected sign-in redirect, got ${location}`);
  const oauthQuery = new URL(location, BASE).search.slice(1);
  // The sign-in page only follows a web callback equal to this signed redirect_uri.
  assert.equal(new URLSearchParams(oauthQuery).get("redirect_uri"), CT_REDIRECT_HTTPS);

  const session = await signInWithQuery(email, oauthQuery);
  assert.ok(session.url.includes("/consent"), `first authorization must show consent, got ${session.url}`);
  const consentQuery = new URL(session.url, BASE).search.slice(1);
  const consent = await post("/oauth2/consent", { accept: true, oauth_query: consentQuery }, session.jar);
  assert.equal(consent.status, 200, `consent failed: ${JSON.stringify(consent.json)}`);
  assert.equal(consent.json?.redirect, true);

  // Only the Location is asserted; the https callback is never requested.
  const callbackUrl = consent.json.url as string;
  assert.ok(callbackUrl.startsWith(`${CT_REDIRECT_HTTPS}?`), `expected https callback, got ${callbackUrl}`);
  const callback = new URL(callbackUrl);
  assert.equal(callback.searchParams.get("state"), state);
  const code = callback.searchParams.get("code");
  assert.ok(code, "callback must carry a code");

  const result = await postForm("/oauth2/token", {
    grant_type: "authorization_code", client_id: CT_CLIENT_ID, code, code_verifier: verifier, redirect_uri: CT_REDIRECT_HTTPS,
  });
  assert.equal(result.status, 200, `token exchange failed: ${JSON.stringify(result.json)}`);
  assert.ok(result.json.refresh_token, "refresh_token present (offline_access)");
  const payload = assertValidIdToken(result.json.id_token, { aud: CT_CLIENT_ID }, jwk);
  assert.equal(payload.aud, CT_CLIENT_ID);

  // A code issued for one registered callback cannot be redeemed with another.
  const second = await loginCt(email, CT_REDIRECT_HTTPS);
  const wrongRedirect = await postForm("/oauth2/token", {
    grant_type: "authorization_code", client_id: CT_CLIENT_ID, code: second.code, code_verifier: second.verifier, redirect_uri: CT_REDIRECT_LOOPBACK,
  });
  assert.equal(wrongRedirect.status, 400, `redirect_uri mismatch must be rejected: ${JSON.stringify(wrongRedirect.json)}`);
});

/** Second authorization for an already-consented account (no consent page). */
async function loginCt(email: string, redirectUri: string) {
  const { verifier, challenge } = pkce();
  const location = await authorizeLocation(ctAuthorizeUrl(redirectUri, challenge, { state: "s2" }));
  const oauthQuery = new URL(location, BASE).search.slice(1);
  const session = await signInWithQuery(email, oauthQuery);
  assert.ok(session.url.startsWith(`${redirectUri}?`), `expected callback, got ${session.url}`);
  return { code: new URL(session.url).searchParams.get("code")!, verifier };
}

test("community-town-web rejects unregistered redirect_uris at authorize", async () => {
  const bad = [
    "https://evil.example/auth/callback",
    "https://town.aastar.io/other",
    "https://town.aastar.io/auth/callback?x=1",
    "https://town.aastar.io/auth/callback/",
    "http://town.aastar.io/auth/callback",
    "http://127.0.0.1:5174/auth/callback",
  ];
  for (const redirectUri of bad) {
    const res = await fetch(ctAuthorizeUrl(redirectUri), { redirect: "manual" });
    const location = res.headers.get("location") ?? "";
    const body = res.status === 200 ? JSON.stringify(await res.json().catch(() => null)) : "";
    assert.ok(
      !location.includes("/sign-in") && !body.includes("/sign-in"),
      `${redirectUri} must not reach the sign-in page (status ${res.status}, location ${location}, body ${body})`,
    );
  }
});

test("community-town-web cannot use the pilothouse callback, nor pilothouse the web callback", async () => {
  for (const url of [
    ctAuthorizeUrl(REDIRECT_URI),
    authorizeUrl(pkce().challenge, { redirect_uri: CT_REDIRECT_HTTPS }),
  ]) {
    const res = await fetch(url, { redirect: "manual" });
    const location = res.headers.get("location") ?? "";
    const body = res.status === 200 ? JSON.stringify(await res.json().catch(() => null)) : "";
    assert.ok(!location.includes("/sign-in") && !body.includes("/sign-in"), `cross-client redirect_uri must be refused (${res.status} ${location} ${body})`);
  }
});

test("sign-in page safeRedirectTarget: three target kinds, nothing else", async () => {
  const location = await authorizeLocation(ctAuthorizeUrl(CT_REDIRECT_HTTPS, undefined, { state: "s" }));
  const res = await fetch(new URL(location, BASE));
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.equal(html.includes("data-social"), false, "social buttons stay hidden when provider secrets are unset");
  const start = html.indexOf("function safeRedirectTarget");
  const end = html.indexOf("function followRedirect");
  assert.ok(start > 0 && end > start, "safeRedirectTarget must be present in the page script");
  const source = html.slice(start, end);

  const make = (redirectUri: string) =>
    new Function("window", "oauthQuery", `${source}; return safeRedirectTarget;`)(
      { location: { origin: BASE } },
      new URLSearchParams({ redirect_uri: redirectUri }).toString(),
    ) as (target: unknown) => string | null;

  const web = make(CT_REDIRECT_HTTPS);
  // Allowed: same-origin pages, the signed web callback with the server's params.
  assert.equal(web(`${BASE}/consent?a=1`), `${BASE}/consent?a=1`);
  assert.equal(web(`${BASE}/sign-in`), `${BASE}/sign-in`);
  assert.equal(web(`${CT_REDIRECT_HTTPS}?code=c&state=s&iss=i`), `${CT_REDIRECT_HTTPS}?code=c&state=s&iss=i`);
  const tenant = make(`${CT_REDIRECT_HTTPS}?tenant=north`);
  const callback = `${CT_REDIRECT_HTTPS}?tenant=north&code=c&state=s&iss=i`;
  assert.equal(tenant(callback), callback);
  assert.equal(tenant(callback.replace("north", "south")), null);
  assert.equal(tenant(callback + "#bad"), null);
  // Refused: other hosts/paths/schemes, even if they merely look similar.
  for (const target of [
    "https://evil.example/auth/callback?code=c",
    "https://town.aastar.io/auth/callback/x?code=c",
    "https://town.aastar.io.evil.example/auth/callback",
    "http://town.aastar.io/auth/callback?code=c",
    "//evil.example/auth/callback",
    `${BASE}/other`,
    "javascript:alert(1)",
    "data:text/html,x",
    "dev.pilothouse.passport:/callback?code=c",
    "",
    null,
  ]) {
    assert.equal(web(target), null, `must refuse ${String(target)}`);
  }
  // The native callback still works when it is the signed redirect_uri.
  const native = make(REDIRECT_URI);
  assert.equal(native(`${REDIRECT_URI}?code=c&state=s`), `${REDIRECT_URI}?code=c&state=s`);
  assert.equal(native(CT_REDIRECT_HTTPS), null);
});

// --- Pilothouse Cloud console (web client, no refresh token) ---------------
const CC_CLIENT_ID = "pilothouse-cloud-console";
const CC_REDIRECT = "https://cloud-console.idoris.ai/auth/callback";

function ccAuthorizeUrl(redirectUri: string, challenge = pkce().challenge, extra: Record<string, string> = {}): string {
  return authorizeUrl(challenge, { client_id: CC_CLIENT_ID, redirect_uri: redirectUri, scope: "openid", ...extra });
}

test("pilothouse-cloud-console is registered; authorize redirects to /sign-in", async () => {
  const location = await authorizeLocation(ccAuthorizeUrl(CC_REDIRECT, undefined, { state: "s", nonce: "n" }));
  assert.ok(location.includes("/sign-in?"), `expected /sign-in redirect, got ${location}`);
  const params = new URL(location, BASE).searchParams;
  assert.equal(params.get("client_id"), CC_CLIENT_ID);
  assert.equal(params.get("redirect_uri"), CC_REDIRECT);
  assert.equal(params.get("scope"), "openid");
  assert.ok(params.get("sig"), "oauth query must be signed");
});

test("pilothouse-cloud-console full flow issues an id_token and no refresh token", async () => {
  const jwk = await jwksEd25519Key();
  const email = freshEmail();
  const { verifier, challenge } = pkce();
  const state = b64url(randomBytes(16));
  const nonce = b64url(randomBytes(16));

  const location = await authorizeLocation(ccAuthorizeUrl(CC_REDIRECT, challenge, { state, nonce }));
  assert.ok(location.includes("/sign-in"), `expected sign-in redirect, got ${location}`);
  const oauthQuery = new URL(location, BASE).search.slice(1);
  const session = await signInWithQuery(email, oauthQuery);
  assert.ok(session.url.includes("/consent"), `first authorization must show consent, got ${session.url}`);
  const consentQuery = new URL(session.url, BASE).search.slice(1);
  const consent = await post("/oauth2/consent", { accept: true, oauth_query: consentQuery }, session.jar);
  assert.equal(consent.status, 200, `consent failed: ${JSON.stringify(consent.json)}`);

  const callbackUrl = consent.json.url as string;
  assert.ok(callbackUrl.startsWith(`${CC_REDIRECT}?`), `expected https callback, got ${callbackUrl}`);
  const callback = new URL(callbackUrl);
  assert.equal(callback.searchParams.get("state"), state);
  const code = callback.searchParams.get("code");
  assert.ok(code, "callback must carry a code");

  const result = await postForm("/oauth2/token", {
    grant_type: "authorization_code", client_id: CC_CLIENT_ID, code, code_verifier: verifier, redirect_uri: CC_REDIRECT,
  });
  assert.equal(result.status, 200, `token exchange failed: ${JSON.stringify(result.json)}`);
  assert.equal(result.json.refresh_token, undefined, "this client must not be issued a refresh token");
  assert.equal("refresh_token" in result.json, false);
  const payload = assertValidIdToken(result.json.id_token, { aud: CC_CLIENT_ID, nonce }, jwk);
  assert.equal(payload.aud, CC_CLIENT_ID);
  assert.equal(payload.email, undefined);
  assert.equal(payload.email_verified, undefined);
});

test("pilothouse-cloud-console openid email id_token carries email and email_verified and no refresh token", async () => {
  const jwk = await jwksEd25519Key();
  const email = freshEmail();
  const { verifier, challenge } = pkce();
  const state = b64url(randomBytes(16));
  const nonce = b64url(randomBytes(16));

  const location = await authorizeLocation(ccAuthorizeUrl(CC_REDIRECT, challenge, { state, nonce, scope: "openid email" }));
  assert.ok(location.includes("/sign-in"), `expected sign-in redirect, got ${location}`);
  const oauthQuery = new URL(location, BASE).search.slice(1);
  const session = await signInWithQuery(email, oauthQuery);
  assert.ok(session.url.includes("/consent"), `first authorization must show consent, got ${session.url}`);
  const consentQuery = new URL(session.url, BASE).search.slice(1);
  const consent = await post("/oauth2/consent", { accept: true, oauth_query: consentQuery }, session.jar);
  assert.equal(consent.status, 200, `consent failed: ${JSON.stringify(consent.json)}`);

  const callbackUrl = consent.json.url as string;
  assert.ok(callbackUrl.startsWith(`${CC_REDIRECT}?`), `expected https callback, got ${callbackUrl}`);
  const callback = new URL(callbackUrl);
  assert.equal(callback.searchParams.get("state"), state);
  const code = callback.searchParams.get("code");
  assert.ok(code, "callback must carry a code");

  const result = await postForm("/oauth2/token", {
    grant_type: "authorization_code", client_id: CC_CLIENT_ID, code, code_verifier: verifier, redirect_uri: CC_REDIRECT,
  });
  assert.equal(result.status, 200, `token exchange failed: ${JSON.stringify(result.json)}`);
  assert.equal(result.json.refresh_token, undefined, "this client must not be issued a refresh token");
  assert.equal("refresh_token" in result.json, false);
  const payload = assertValidIdToken(result.json.id_token, { aud: CC_CLIENT_ID, nonce }, jwk);
  assert.equal(payload.email, email);
  assert.equal(payload.email_verified, true);
  const userInfo = await fetchUserInfo(result.json.access_token);
  assert.equal(userInfo.email, email);
  assert.equal(userInfo.email_verified, true);
});

// Authorize-time claims request that asks UserInfo for the email claims
// without relying on the email scope. oauth-provider allows this object
// through; the names are then dropped because they are not in claims_supported.
const USERINFO_EMAIL_CLAIMS = JSON.stringify({ userinfo: { email: null, email_verified: null } });

async function fetchUserInfo(accessToken: string): Promise<Record<string, unknown>> {
  const response = await fetch(`${AUTH}/oauth2/userinfo`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  assert.equal(response.status, 200, `userinfo failed: ${response.status}`);
  return await response.json() as Record<string, unknown>;
}

function assertEmailClaimsAbsent(record: Record<string, unknown>, label: string) {
  assert.equal("email" in record, false, `${label} must not contain email, got ${JSON.stringify(record)}`);
  assert.equal("email_verified" in record, false, `${label} must not contain email_verified, got ${JSON.stringify(record)}`);
}

test("pilothouse-macos cannot read email from UserInfo by requesting those claims", async () => {
  const { code, verifier } = await loginAndAuthorize(freshEmail(), {
    extra: { claims: USERINFO_EMAIL_CLAIMS },
  });
  const token = await exchangeCode(code, verifier);
  assert.equal(token.status, 200, `token exchange failed: ${JSON.stringify(token.json)}`);
  assertEmailClaimsAbsent(decodeJwt(token.json.id_token).payload, "pilothouse-macos id_token");
  assertEmailClaimsAbsent(await fetchUserInfo(token.json.access_token), "pilothouse-macos UserInfo");
});

test("community-town-web cannot read email from UserInfo by requesting those claims", async () => {
  const email = freshEmail();
  const { verifier, challenge } = pkce();
  const state = b64url(randomBytes(16));
  const location = await authorizeLocation(ctAuthorizeUrl(CT_REDIRECT_HTTPS, challenge, {
    state,
    claims: USERINFO_EMAIL_CLAIMS,
  }));
  assert.ok(location.includes("/sign-in"), `expected sign-in redirect, got ${location}`);
  const session = await signInWithQuery(email, new URL(location, BASE).search.slice(1));
  assert.ok(session.url.includes("/consent"), `first authorization must show consent, got ${session.url}`);
  const consent = await post("/oauth2/consent", {
    accept: true,
    oauth_query: new URL(session.url, BASE).search.slice(1),
  }, session.jar);
  assert.equal(consent.status, 200, `consent failed: ${JSON.stringify(consent.json)}`);
  const callback = new URL(consent.json.url as string);
  assert.ok(callback.toString().startsWith(`${CT_REDIRECT_HTTPS}?`), `expected https callback, got ${callback}`);
  const code = callback.searchParams.get("code");
  assert.ok(code, "callback must carry a code");
  const token = await postForm("/oauth2/token", {
    grant_type: "authorization_code",
    client_id: CT_CLIENT_ID,
    code,
    code_verifier: verifier,
    redirect_uri: CT_REDIRECT_HTTPS,
  });
  assert.equal(token.status, 200, `token exchange failed: ${JSON.stringify(token.json)}`);
  assertEmailClaimsAbsent(decodeJwt(token.json.id_token).payload, "community-town-web id_token");
  assertEmailClaimsAbsent(await fetchUserInfo(token.json.access_token), "community-town-web UserInfo");
});

test("pilothouse-cloud-console with only openid cannot read email by requesting those claims", async () => {
  const { verifier, challenge } = pkce();
  const state = b64url(randomBytes(16));
  const nonce = b64url(randomBytes(16));
  const location = await authorizeLocation(ccAuthorizeUrl(CC_REDIRECT, challenge, {
    state,
    nonce,
    claims: USERINFO_EMAIL_CLAIMS,
  }));
  assert.ok(location.includes("/sign-in"), `expected sign-in redirect, got ${location}`);
  const session = await signInWithQuery(freshEmail(), new URL(location, BASE).search.slice(1));
  assert.ok(session.url.includes("/consent"), `first authorization must show consent, got ${session.url}`);
  const consent = await post("/oauth2/consent", {
    accept: true,
    oauth_query: new URL(session.url, BASE).search.slice(1),
  }, session.jar);
  assert.equal(consent.status, 200, `consent failed: ${JSON.stringify(consent.json)}`);
  const callback = new URL(consent.json.url as string);
  const code = callback.searchParams.get("code");
  assert.ok(code, "callback must carry a code");
  const token = await postForm("/oauth2/token", {
    grant_type: "authorization_code",
    client_id: CC_CLIENT_ID,
    code,
    code_verifier: verifier,
    redirect_uri: CC_REDIRECT,
  });
  assert.equal(token.status, 200, `token exchange failed: ${JSON.stringify(token.json)}`);
  const payload = decodeJwt(token.json.id_token).payload;
  assert.equal(payload.nonce, nonce);
  assertEmailClaimsAbsent(payload, "console openid id_token");
  assertEmailClaimsAbsent(await fetchUserInfo(token.json.access_token), "console openid UserInfo");
});

// --- Life Mentor (web and native client, email and refresh token) ----------
for (const [clientId, redirectUri, foreignRedirectUri] of [
  ["life-mentor-web", "https://mentor.idoris.ai/api/auth/callback", "ai.idoris.lifementor:/callback"],
  ["life-mentor-macos", "ai.idoris.lifementor:/callback", "https://mentor.idoris.ai/api/auth/callback"],
]) {
  test(`${clientId}: consent, email only when asked for, refresh, own callback only`, async () => {
    const jwk = await jwksEd25519Key();
    for (const withEmail of [true, false]) {
      const email = freshEmail();
      const { verifier, challenge } = pkce();
      const nonce = b64url(randomBytes(16));
      const location = await authorizeLocation(authorizeUrl(challenge, {
        client_id: clientId, redirect_uri: redirectUri, state: "s", nonce, scope: `openid offline_access${withEmail ? " email" : ""}`,
      }));
      assert.ok(location.includes("/sign-in"), `expected sign-in redirect, got ${location}`);
      const session = await signInWithQuery(email, new URL(location, BASE).search.slice(1));
      assert.ok(session.url.includes("/consent"), `first authorization must show consent, got ${session.url}`);
      const consent = await post("/oauth2/consent", { accept: true, oauth_query: new URL(session.url, BASE).search.slice(1) }, session.jar);
      assert.equal(consent.status, 200, `consent failed: ${JSON.stringify(consent.json)}`);
      assert.ok(consent.json.url.startsWith(`${redirectUri}?`), `expected ${redirectUri}, got ${consent.json.url}`);
      const code = new URL(consent.json.url).searchParams.get("code")!;

      const token = await postForm("/oauth2/token", {
        grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUri,
      });
      assert.equal(token.status, 200, `token exchange failed: ${JSON.stringify(token.json)}`);
      const payload = assertValidIdToken(token.json.id_token, { aud: clientId, nonce }, jwk);
      const userInfo = await fetchUserInfo(token.json.access_token);
      for (const [label, record] of [["id_token", payload], ["UserInfo", userInfo]] as const) {
        if (!withEmail) { assertEmailClaimsAbsent(record, label); continue; }
        assert.equal(record.email, email, label);
        assert.equal(record.email_verified, true, label);
      }

      const refreshed = await postForm("/oauth2/token", {
        grant_type: "refresh_token", client_id: clientId, refresh_token: token.json.refresh_token,
      });
      assert.equal(refreshed.status, 200, `refresh failed: ${JSON.stringify(refreshed.json)}`);
      assert.equal(assertValidIdToken(refreshed.json.id_token, { aud: clientId }, jwk).sub, payload.sub);
    }

    for (const bad of [foreignRedirectUri, "https://mentor.idoris.ai/auth/callback", "https://evil.example/api/auth/callback"]) {
      const res = await fetch(authorizeUrl(undefined, { client_id: clientId, redirect_uri: bad }), { redirect: "manual" });
      const target = (res.headers.get("location") ?? "") + (res.status === 200 ? await res.text() : "");
      assert.ok(res.status !== 429 && !target.includes("/sign-in"), `${bad} must not reach the sign-in page (${res.status} ${target})`);
    }
  });
}

test("any profile request is rejected at authorize", async () => {
  const profileOnly = await authorizeLocation(authorizeUrl(pkce().challenge, { scope: "openid profile" }));
  assert.ok(!profileOnly.includes("/sign-in"), `profile must not enter the sign-in page, got ${profileOnly}`);
  assert.ok(profileOnly.includes("error=invalid_scope"), `expected invalid_scope for profile, got ${profileOnly}`);
});

test("pilothouse-cloud-console rejects unregistered redirect_uris at authorize", async () => {
  for (const redirectUri of [
    "https://evil.example/auth/callback",
    "https://cloud-console.idoris.ai/other",
    "https://cloud-console.idoris.ai/",
    "https://cloud-console.idoris.ai/auth/callback?x=1",
    "http://cloud-console.idoris.ai/auth/callback",
    "http://127.0.0.1:5173/auth/callback",
  ]) {
    const res = await fetch(ccAuthorizeUrl(redirectUri), { redirect: "manual" });
    const location = res.headers.get("location") ?? "";
    const body = res.status === 200 ? JSON.stringify(await res.json().catch(() => null)) : "";
    assert.ok(
      res.status !== 429 && !location.includes("/sign-in") && !body.includes("/sign-in"),
      `${redirectUri} must not reach the sign-in page (status ${res.status}, location ${location}, body ${body})`,
    );
  }
});

// These run here, after the wait above, because /oauth2/token allows 20 calls
// a minute and the earlier tests already use most of that.
test("refresh token rotation: replaying the old token after the grace hour revokes the whole family", async () => {
  const email = freshEmail();
  const { code, verifier } = await loginAndAuthorize(email);
  const token = await exchangeCode(code, verifier);
  assert.equal(token.status, 200);
  const rt1 = token.json.refresh_token;
  const rotated = await refresh(rt1);
  assert.equal(rotated.status, 200, `rotation must succeed: ${JSON.stringify(rotated.json)}`);
  const rt2 = rotated.json.refresh_token;
  assert.ok(rt2 && rt2 !== rt1);

  // Move the end of rt1's grace into the past instead of waiting an hour. Only
  // rt1 has been rotated for this user, so exactly one row must change.
  const output = execFileSync("pnpm", [
    "wrangler", "d1", "execute", "idoris-passport", "--local", "--json", "--command",
    `UPDATE oauthRefreshToken SET rotationReplayExpiresAt = '2000-01-01T00:00:00.000Z'
     WHERE rotationReplayExpiresAt IS NOT NULL AND userId = (SELECT id FROM user WHERE email = '${email}') RETURNING id`,
  ], { encoding: "utf8" });
  assert.equal(JSON.parse(output)[0].results.length, 1, "exactly the rotated token's grace must be expired");

  const replay = await refresh(rt1);
  assert.equal(replay.status, 400, `a replay after the grace hour must be rejected: ${JSON.stringify(replay.json)}`);
  assert.equal(replay.json?.error, "invalid_grant");

  const afterReplay = await refresh(rt2);
  assert.equal(afterReplay.status, 400, `a replay after the grace hour must revoke the whole family: ${JSON.stringify(afterReplay.json)}`);
  assert.equal(afterReplay.json?.error, "invalid_grant");
});

test("refresh token rotation: a replay within the grace hour with a different scope is rejected and keeps the family alive", async () => {
  const { code, verifier } = await loginAndAuthorize(freshEmail());
  const token = await exchangeCode(code, verifier);
  assert.equal(token.status, 200);
  const rt1 = token.json.refresh_token;
  const rotated = await refresh(rt1);
  assert.equal(rotated.status, 200, `rotation must succeed: ${JSON.stringify(rotated.json)}`);

  const mismatch = await refresh(rt1, { scope: "openid" });
  assert.equal(mismatch.status, 400, `a replay with another scope must be rejected: ${JSON.stringify(mismatch.json)}`);
  assert.equal(mismatch.json?.error, "invalid_grant");

  const next = await refresh(rotated.json.refresh_token);
  assert.equal(next.status, 200, `a scope mismatch must not revoke the family: ${JSON.stringify(next.json)}`);
});

test("web callback config: bad entries fail at startup, good ones pass", async () => {
  const { resolveCommunityTownRedirectUris } = await import("../src/trusted-clients.ts");
  for (const bad of [
    "https://town.aastar.io/auth/callback?", "https://town.aastar.io/auth/callback#",
    "https://town.aastar.io/auth/callback?x=1", "http://town.aastar.io/auth/callback",
    "https://town.aastar.io/other", "https://u:p@town.aastar.io/auth/callback", "HTTPS://town.aastar.io/auth/callback",
  ]) {
    assert.throws(() => resolveCommunityTownRedirectUris(bad), /COMMUNITY_TOWN_REDIRECT_URIS/, `${bad} must be refused`);
  }
  assert.deepEqual(
    resolveCommunityTownRedirectUris("https://town.aastar.io/auth/callback,http://127.0.0.1:5173/auth/callback"),
    ["https://town.aastar.io/auth/callback", "http://127.0.0.1:5173/auth/callback"],
  );
  assert.deepEqual(resolveCommunityTownRedirectUris(undefined), ["https://town.aastar.io/auth/callback"]);
});

test("loopback http callbacks are allowed only when ENVIRONMENT is exactly local", async () => {
  const { authOptions } = await import("../src/auth.ts");
  const loopback = new URL("http://127.0.0.1:5173/auth/callback");
  const allowed = (ENVIRONMENT: string | undefined) => {
    const opts = authOptions({
      BETTER_AUTH_URL: "http://127.0.0.1:1", BETTER_AUTH_SECRET: "x".repeat(32), MAIL_FROM: "t@example.com", RESEND_API_KEY: "k",
      ENVIRONMENT: ENVIRONMENT as string,
    } as Parameters<typeof authOptions>[0]);
    const provider = (opts.plugins ?? []).find((p) => p.id === "oauth-provider") as { options?: { allowInsecureRedirectUri?: (u: URL) => boolean } } | undefined;
    const fn = provider?.options?.allowInsecureRedirectUri;
    assert.equal(typeof fn, "function", "oauth-provider must expose allowInsecureRedirectUri");
    return fn!(loopback);
  };
  assert.equal(allowed("local"), true);
  for (const env of ["production", "staging", "", undefined, "Local"]) assert.equal(allowed(env), false, `ENVIRONMENT=${env} must refuse loopback`);
});

test("AirAccount enforces RP, origin and KMS settings outside explicit local development", async () => {
  const { authOptions } = await import("../src/auth.ts");
  const base = {
    AIRACCOUNT: "on", BETTER_AUTH_URL: "https://login.eu.aastar.io",
    BETTER_AUTH_SECRET: "x".repeat(32), MAIL_FROM: "t@example.com",
  };
  const local = { ...base, AIRACCOUNT_RP_ID: "localhost", BETTER_AUTH_URL: "http://localhost:8789", AIRACCOUNT_KMS_URL: "http://localhost:9998" };
  assert.doesNotThrow(() => authOptions({ ...local, ENVIRONMENT: "local" }));
  assert.doesNotThrow(() => authOptions({ ...local, AIRACCOUNT: "off" }));
  for (const ENVIRONMENT of ["production", "staging", undefined]) {
    const env = { ...base, ENVIRONMENT };
    assert.doesNotThrow(() => authOptions({ ...env, AIRACCOUNT_KMS_URL: "https://kms.example.org/v1" }));
    assert.throws(() => authOptions({ ...env, AIRACCOUNT_RP_ID: "eu.aastar.io" }), /AIRACCOUNT_RP_ID/);
    for (const BETTER_AUTH_URL of ["http://login.aastar.io", "https://aastar.io", "https://notaastar.io", "https://aastar.io.example.org"]) {
      assert.throws(() => authOptions({ ...env, BETTER_AUTH_URL }), /BETTER_AUTH_URL/);
    }
    for (const AIRACCOUNT_KMS_URL of ["http://localhost", "https://u:p@kms.example.org", "https://kms.example.org/?x=1", "https://kms.example.org/#x", "https://kms.example.org?", "https://kms.example.org#"]) {
      assert.throws(() => authOptions({ ...env, AIRACCOUNT_KMS_URL }), /AIRACCOUNT_KMS_URL/);
    }
  }
});
