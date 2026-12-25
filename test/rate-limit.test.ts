// Production-mode rate-limit test. scripts/run-tests.mjs runs this file
// against a second wrangler dev instance started with ENVIRONMENT=production,
// where src/rate-limit.ts applies without the local relaxation.
import assert from "node:assert/strict";
import test from "node:test";

const BASE = process.env.TEST_BASE_URL ?? "http://127.0.0.1:8788";
const AUTH = `${BASE}/api/auth`;
const MAIL = process.env.MAIL_CAPTURE_URL ?? "";

async function post(path: string, body: unknown): Promise<{ status: number; json: any; retryAfter: string | null }> {
  const res = await fetch(`${AUTH}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", Origin: BASE },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null), retryAfter: res.headers.get("x-retry-after") };
}

test("a class of 50 behind one IP address signs in at the same time", async () => {
  const statuses = await Promise.all(Array.from({ length: 50 }, async (_, i) => {
    const email = `class-${i}-${Date.now()}@example.com`;
    const authorize = await fetch(`${AUTH}/oauth2/authorize?${new URLSearchParams({
      response_type: "code", client_id: "community-town-web", redirect_uri: "https://town.aastar.io/auth/callback", scope: "openid",
      state: "s", nonce: "n", code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256",
    })}`, { redirect: "manual" });
    await authorize.text();
    const send = await post("/email-otp/send-verification-otp", { email, type: "sign-in" });
    const mail = await (await fetch(`${MAIL}/latest?to=${encodeURIComponent(email)}`)).json() as { text?: string } | null;
    const otp = mail?.text?.match(/\b(\d{6})\b/)?.[1];
    const signIn = await post("/sign-in/email-otp", { email, otp });
    return [authorize.status === 429 ? 429 : 200, send.status, signIn.status];
  }));
  assert.deepEqual(statuses.filter((s) => s.join() !== "200,200,200"), []);
});

test("the apps' servers can exchange a class's codes from one IP address", async () => {
  const statuses = await Promise.all(Array.from({ length: 60 }, async () => {
    const res = await fetch(`${AUTH}/oauth2/token`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: "community-town-web", code: "wrong",
        redirect_uri: "https://town.aastar.io/auth/callback", code_verifier: "x".repeat(43) }),
    });
    await res.text();
    return res.status;
  }));
  assert.ok(!statuses.includes(429), `got ${statuses}`);
});

test("one address gets 3 codes a minute, then 429; other addresses still work", async () => {
  const email = `ratelimit-${Date.now()}@example.com`;
  const results = [];
  for (let i = 0; i < 4; i++) results.push(await post("/email-otp/send-verification-otp", { email: i % 2 ? email.toUpperCase() : email, type: "sign-in" }));
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 429]);
  assert.equal(results[3].json?.code, "TOO_MANY_CODES");
  assert.ok(Number(results[3].retryAfter) > 0 && Number(results[3].retryAfter) <= 60);
  const other = await post("/email-otp/send-verification-otp", { email: `other-${Date.now()}@example.com`, type: "sign-in" });
  assert.equal(other.status, 200);
});

// run-tests.mjs configures COMMUNITY_TOWN_REDIRECT_URIS with both the https
// callback and a loopback http one in this phase too: in production only the
// https callback may be used, the loopback one must be refused.
test("production refuses loopback http web callbacks, keeps the https one", async () => {
  const authorize = async (redirectUri: string) => {
    const q = new URLSearchParams({
      response_type: "code", client_id: "community-town-web", redirect_uri: redirectUri, scope: "openid",
      state: "s", nonce: "n", code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256",
    });
    const res = await fetch(`${AUTH}/oauth2/authorize?${q}`, { redirect: "manual" });
    const location = res.headers.get("location") ?? "";
    const body = res.status === 200 ? JSON.stringify(await res.json().catch(() => null)) : (await res.text(), "");
    return location.includes("/sign-in") || body.includes("/sign-in");
  };
  assert.equal(await authorize("https://town.aastar.io/auth/callback"), true, "https callback must reach sign-in");
  assert.equal(await authorize("http://127.0.0.1:5173/auth/callback"), false, "loopback http must be refused in production");
});
