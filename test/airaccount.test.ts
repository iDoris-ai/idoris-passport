// AirAccount (passkey) end-to-end tests, run in phase 3 of scripts/run-tests.mjs
// with AIRACCOUNT=on, AIRACCOUNT_RP_ID=localhost, BETTER_AUTH_URL=http://localhost:<port>
// (WebAuthn rpId cannot be an IP, hence localhost end to end) and
// AIRACCOUNT_KMS_URL pointing at the loopback fake KMS started by the runner.
// Env: TEST_BASE_URL, MAIL_CAPTURE_URL.
import assert from "node:assert/strict";
import { createHash, createPublicKey, randomBytes, verify as cryptoVerify } from "node:crypto";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { createSoftAuthenticator } from "./authenticator.ts";

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:8787";
const MAIL = process.env.MAIL_CAPTURE_URL ?? "http://127.0.0.1:9999";
const AUTH = `${BASE}/api/auth`;
const DEMO_CLIENT_ID = "airaccount-demo-web";
const DEMO_REDIRECT_URI = `${BASE}/auth/callback`;

type Mail = { to?: string[]; subject?: string; text?: string; html?: string };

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
  return `air-${Date.now()}-${emailCounter}@example.com`;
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

async function post(path: string, body: unknown, jar?: CookieJar): Promise<{ status: number; json: any }> {
  const response = await fetch(`${AUTH}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Origin: BASE,
      ...(jar?.header() ? { Cookie: jar.header() } : {}),
    },
    body: JSON.stringify(body),
  });
  jar?.store(response);
  return { status: response.status, json: await response.json().catch(() => null) };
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

/** Signs in with email OTP and binds a fresh software passkey; returns its credential id. */
async function signInAndBind(email: string): Promise<{ jar: CookieJar; credentialId: string; authenticator: ReturnType<typeof createSoftAuthenticator> }> {
  const jar = await signIn(email);
  const authenticator = createSoftAuthenticator();
  const options = await post("/airaccount/register/options", {}, jar);
  assert.equal(options.status, 200, `register/options failed: ${JSON.stringify(options.json)}`);
  const registration = await authenticator.register(options.json.options, { origin: BASE });
  const verify = await post("/airaccount/register/verify", {
    challengeId: options.json.challengeId,
    response: registration,
  }, jar);
  assert.equal(verify.status, 200, `register/verify failed: ${JSON.stringify(verify.json)}`);
  assert.equal(verify.json.credentialId, registration.id);
  return { jar, credentialId: registration.id, authenticator };
}

async function authorizeLocation(url: string, jar?: CookieJar): Promise<string> {
  const res = await fetch(url, { redirect: "manual", headers: jar ? { Cookie: jar.header() } : {} });
  jar?.store(res);
  if (res.status === 302 || res.status === 303) {
    const location = res.headers.get("location");
    assert.ok(location, "redirect response must carry a Location header");
    return location;
  }
  assert.equal(res.status, 200, `authorize should redirect, got ${res.status}`);
  const json = (await res.json()) as any;
  assert.equal(json?.redirect, true, "expected a JSON redirect payload");
  return json.url as string;
}

function demoAuthorizeUrl(challenge: string, extra: Record<string, string> = {}): string {
  const url = new URL(`${AUTH}/oauth2/authorize`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", DEMO_CLIENT_ID);
  url.searchParams.set("redirect_uri", DEMO_REDIRECT_URI);
  url.searchParams.set("scope", "openid wallet");
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
  return url.toString();
}

async function consentAndExchange(url: string, jar: CookieJar, state: string, verifier: string) {
  assert.equal(new URL(url, BASE).pathname, "/consent", "authorization must show consent");
  const consentQuery = new URL(url, BASE).search.slice(1);
  const consent = await post("/oauth2/consent", { accept: true, oauth_query: consentQuery }, jar);
  assert.equal(consent.status, 200, `consent failed: ${JSON.stringify(consent.json)}`);
  assert.equal(consent.json?.redirect, true);
  const callbackUrl = consent.json.url as string;
  assert.ok(callbackUrl.startsWith(`${DEMO_REDIRECT_URI}?`), `expected demo web callback, got ${callbackUrl}`);
  const callback = new URL(callbackUrl);
  assert.equal(callback.searchParams.get("state"), state);
  const code = callback.searchParams.get("code");
  assert.ok(code, "callback must carry a code");

  const token = await postForm("/oauth2/token", {
    grant_type: "authorization_code",
    client_id: DEMO_CLIENT_ID,
    code,
    code_verifier: verifier,
    redirect_uri: DEMO_REDIRECT_URI,
  });
  assert.equal(token.status, 200, `token exchange failed: ${JSON.stringify(token.json)}`);
  assert.ok(token.json.id_token, "id_token present");
  assert.ok(token.json.access_token, "access_token present");
  return token.json;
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

function assertValidIdToken(idToken: string, expected: { aud: string }, jwk: any) {
  const { header, payload, signature, signed } = decodeJwt(idToken);
  assert.equal(header.alg, "EdDSA");
  const key = createPublicKey({ key: jwk, format: "jwk" });
  assert.ok(cryptoVerify(null, Buffer.from(signed), key, signature), "id_token signature must verify against JWKS");
  assert.equal(payload.iss, BASE);
  assert.equal(payload.aud, expected.aud);
  assert.ok(payload.sub && typeof payload.sub === "string", "sub must be non-empty");
  return payload;
}

test("discovery document advertises the wallet scope when AIRACCOUNT=on", async () => {
  const res = await fetch(`${BASE}/.well-known/openid-configuration`);
  assert.equal(res.status, 200);
  const doc = (await res.json()) as any;
  assert.ok(doc.scopes_supported.includes("openid"));
  assert.ok(doc.scopes_supported.includes("offline_access"));
  assert.ok(doc.scopes_supported.includes("wallet"), `scopes_supported must contain wallet, got ${JSON.stringify(doc.scopes_supported)}`);
  assert.deepEqual(doc.claims_supported, ["sub", "iss", "aud", "exp", "iat", "sid", "scope", "azp"]);
});

test("BRAND_NAME (AAStar in this phase) replaces iDoris on pages and in the sign-in mail", async () => {
  const html = await (await fetch(`${BASE}/sign-in`)).text();
  assert.ok(html.includes("<title>Sign in to AAStar · AAStar</title>"), "sign-in page title must carry the brand");
  assert.ok(html.includes('<p class="brand">AAStar</p>'), "sign-in page must show the brand");
  assert.ok(!html.includes("iDoris"), "no iDoris text may remain on the sign-in page");
  for (const path of ["/consent", "/airaccount"]) {
    const page = await (await fetch(`${BASE}${path}`)).text();
    assert.ok(!page.includes("iDoris") && page.includes('<p class="brand">AAStar</p>'), `${path} must carry the brand`);
  }
  const email = freshEmail();
  const send = await post("/email-otp/send-verification-otp", { email, type: "sign-in" });
  assert.equal(send.status, 200);
  await waitForOtp(email);
  const mail = await latestMail(email);
  assert.equal(mail?.subject, "Your AAStar sign-in code");
  assert.ok(mail?.text?.startsWith("Your AAStar sign-in code is "), "mail body must carry the brand");
  const otp = mail?.text?.match(/\b(\d{6})\b/)?.[1];
  assert.ok(otp && mail?.html?.includes(otp), "the HTML body must carry the same code");
  assert.ok(mail?.html?.includes('<span style="font-weight:700;color:#fff">AAStar</span>'), "the footer carries the brand");
  assert.doesNotMatch(mail?.html ?? "", /<img|Doris|Cherry/, "only the iDoris brand shows Doris and Cherry");
  assert.ok(mail?.text?.endsWith("Sender: no-reply@idoris.ai."), "the footer names the configured sender");
});

test("sign-in page offers the AirAccount button when AIRACCOUNT=on", async () => {
  const res = await fetch(`${BASE}/sign-in`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes("airaccount-login"), "sign-in page must contain the AirAccount button");
  assert.ok(html.includes("/airaccount/sign-in/verify"), "sign-in page script must call the plugin endpoints");
  const page = await fetch(`${BASE}/airaccount`);
  assert.equal(page.status, 200, "/airaccount page must exist when AIRACCOUNT=on");
  const airHtml = await page.text();
  assert.ok(airHtml.includes("/airaccount/register/verify"), "/airaccount page must offer binding");
});

test("email OTP sign-in, then register/options + register/verify binds a passkey", async () => {
  const email = freshEmail();
  const { jar, credentialId } = await signInAndBind(email);

  const options = await post("/airaccount/register/options", {}, jar);
  // A second bind attempt also reaches the KMS; just assert the shape.
  assert.equal(options.status, 200);
  assert.equal(options.json.options.rp.id, "localhost");
  assert.equal(options.json.options.authenticatorSelection.residentKey, "required");
  assert.equal(options.json.options.authenticatorSelection.userVerification, "required");
  assert.equal(options.json.options.attestation, "none");
  assert.ok(typeof options.json.challengeId === "string" && options.json.challengeId.length > 0);

  const status = await get("/airaccount/status", jar);
  assert.equal(status.status, 200, `status failed: ${JSON.stringify(status.json)}`);
  assert.equal(status.json.passkeys.length, 1);
  assert.equal(status.json.passkeys[0].credentialId, credentialId);
  assert.equal(status.json.passkeys[0].address, null, "phase 1: no on-chain address yet");
});

test("full OIDC authorization with passkey sign-in only (no email, no prior session)", async () => {
  const jwk = await jwksEd25519Key();
  const email = freshEmail();
  // Bind a passkey through an email-OTP session first.
  const { authenticator } = await signInAndBind(email);

  // "Log out": a brand-new cookie jar, no session at all.
  const jar = new CookieJar();
  const { verifier, challenge } = pkce();
  const state = b64url(randomBytes(16));

  const location = await authorizeLocation(demoAuthorizeUrl(challenge, { state }));
  assert.ok(location.includes("/sign-in"), `expected sign-in redirect, got ${location}`);
  const oauthQuery = new URL(location, BASE).search.slice(1);

  // Discoverable-credential sign-in options; no session needed.
  const signInOptions = await post("/airaccount/sign-in/options", {}, jar);
  assert.equal(signInOptions.status, 200, `sign-in/options failed: ${JSON.stringify(signInOptions.json)}`);
  assert.equal(signInOptions.json.options.rpId, "localhost");
  assert.deepEqual(signInOptions.json.options.allowCredentials, [], "username-less: empty allowCredentials");

  const assertion = await authenticator.authenticate(signInOptions.json.options, { origin: BASE });
  // The oauth_query rides along exactly like the email-otp sign-in, so the
  // oauth-provider hook resumes the authorization after the session cookie.
  const verify = await post("/airaccount/sign-in/verify", {
    challengeId: signInOptions.json.challengeId,
    response: assertion,
    oauth_query: oauthQuery,
  }, jar);
  assert.equal(verify.status, 200, `sign-in/verify failed: ${JSON.stringify(verify.json)}`);
  assert.equal(verify.json?.redirect, true, "with oauth_query the answer must be the next redirect");
  assert.ok(jar.header().length > 0, "sign-in/verify must set a session cookie");

  const token = await consentAndExchange(verify.json.url, jar, state, verifier);
  const payload = assertValidIdToken(token.id_token, { aud: DEMO_CLIENT_ID }, jwk);
  // Plugin phase 1 behavior: the passkey's address is empty, so
  // airAccountWalletClaims returns {} and the id_token carries NO
  // wallet_address / chain_id claims even with scope=wallet granted.
  assert.equal(payload.wallet_address, undefined, "phase 1: no wallet_address claim while address is empty");
  assert.equal(payload.chain_id, undefined, "phase 1: no chain_id claim while address is empty");
});

test("wallet claims in ID token and UserInfo require both consented wallet scope and a live binding", async () => {
  const { jar, credentialId } = await signInAndBind(freshEmail());
  const jwk = await jwksEd25519Key();
  const address = "0x1111111111111111111111111111111111111111";
  const chainId = 1;

  // Only mutate the software credential created above. Wrangler has no bind parameters.
  assert.match(credentialId, /^[A-Za-z0-9_-]+$/);
  function localD1(sql: string) {
    execFileSync("pnpm", ["wrangler", "d1", "execute", "idoris-passport", "--local", "--command", sql]);
  }
  localD1(`UPDATE airAccountPasskey SET address = '${address}', chainId = ${chainId} WHERE credentialId = '${credentialId}'`);

  async function checkClaims(scope: string, expectWallet: boolean) {
    const { verifier, challenge } = pkce();
    const state = b64url(randomBytes(16));
    const location = await authorizeLocation(demoAuthorizeUrl(challenge, { state, scope, prompt: "consent" }), jar);
    const token = await consentAndExchange(location, jar, state, verifier);
    const payload = assertValidIdToken(token.id_token, { aud: DEMO_CLIENT_ID }, jwk);
    const response = await fetch(`${AUTH}/oauth2/userinfo`, {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    assert.equal(response.status, 200);
    const userInfo = await response.json() as Record<string, unknown>;
    assert.equal(userInfo.sub, payload.sub);
    for (const claims of [payload, userInfo]) {
      assert.equal(claims.wallet_address, expectWallet ? address : undefined);
      assert.equal(claims.chain_id, expectWallet ? chainId : undefined);
    }
  }

  await checkClaims("openid", false);
  await checkClaims("openid wallet", true);
  // Leave the address on the passkey so a stale row cannot satisfy the last check.
  localD1(`DELETE FROM account WHERE providerId = 'airaccount' AND accountId = '${credentialId}'`);
  await checkClaims("openid wallet", false);
});

test("negative: assertion from a wrong origin is rejected with 401", async () => {
  const email = freshEmail();
  const { authenticator } = await signInAndBind(email);

  const options = await post("/airaccount/sign-in/options", {});
  assert.equal(options.status, 200);
  const assertion = await authenticator.authenticate(options.json.options, { origin: "https://evil.example" });
  const result = await post("/airaccount/sign-in/verify", {
    challengeId: options.json.challengeId,
    response: assertion,
  }, new CookieJar());
  assert.equal(result.status, 401, `wrong-origin assertion must be rejected: ${JSON.stringify(result.json)}`);
  assert.equal(result.json?.code, "AUTHENTICATION_FAILED");
});

test("negative: register/options without a session is 401", async () => {
  const result = await post("/airaccount/register/options", {}, new CookieJar());
  assert.equal(result.status, 401, `anonymous register/options must be 401: ${JSON.stringify(result.json)}`);
  const status = await get("/airaccount/status", new CookieJar());
  assert.equal(status.status, 401, `anonymous status must be 401: ${JSON.stringify(status.json)}`);
});
