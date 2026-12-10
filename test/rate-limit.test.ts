// Production-mode rate-limit test. scripts/run-tests.mjs runs this file
// against a second wrangler dev instance started with ENVIRONMENT=production,
// where the email-otp plugin's own rules apply: sending a sign-in OTP is
// limited to 3 requests per 60 seconds (no local relaxation).
import assert from "node:assert/strict";
import test from "node:test";

const BASE = process.env.TEST_BASE_URL ?? "http://127.0.0.1:8788";
const AUTH = `${BASE}/api/auth`;

test("OTP sending over the production limit returns 429", async () => {
  const email = `ratelimit-${Date.now()}@example.com`;
  const statuses: number[] = [];
  for (let i = 0; i < 4; i++) {
    const res = await fetch(`${AUTH}/email-otp/send-verification-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", Origin: BASE },
      body: JSON.stringify({ email, type: "sign-in" }),
    });
    statuses.push(res.status);
    await res.json().catch(() => null);
  }
  assert.deepEqual(statuses.slice(0, 3), [200, 200, 200], `first 3 sends must pass, got ${statuses}`);
  assert.equal(statuses[3], 429, `the 4th send inside 60s must be rate-limited, got ${statuses}`);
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
