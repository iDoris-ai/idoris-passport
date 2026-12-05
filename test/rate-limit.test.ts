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
