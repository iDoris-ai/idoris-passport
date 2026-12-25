// Fingerprint / Face ID sign-in end to end (phase 4 of scripts/run-tests.mjs):
// wrangler dev with ENVIRONMENT=local, PASSKEY_SIGN_IN=on, AIRACCOUNT_RP_ID=localhost.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { Browser, pathOf, queryOf, type Site } from "./passkey-browser.ts";

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:8790";
const MAIL = process.env.MAIL_CAPTURE_URL ?? "http://127.0.0.1:9999";
const site: Site = {
  base: BASE,
  send: (request) => fetch(request),
  latestMail: async (to) => await (await fetch(`${MAIL}/latest?to=${encodeURIComponent(to)}`)).json() as any,
};
let counter = 0;
const freshEmail = () => `pk-${Date.now()}-${++counter}@example.com`;
const isFresh = (authTime: number, since: number) => authTime >= Math.floor(since / 1000) && authTime <= Date.now() / 1000 + 1;

/** Moves the user's sessions into the past instead of waiting. */
function ageSessions(email: string, minutes: number) {
  const output = execFileSync("pnpm", [
    "wrangler", "d1", "execute", "idoris-passport", "--local", "--json", "--command",
    `UPDATE session SET createdAt = '${new Date(Date.now() - minutes * 60_000).toISOString()}'
     WHERE userId = (SELECT id FROM user WHERE email = '${email}') RETURNING id`,
  ], { encoding: "utf8" });
  assert.ok(JSON.parse(output)[0].results.length > 0);
}

test("email sign-in with prompt=login: setup page, enable, back to the app without a second login", async () => {
  const email = freshEmail();
  const browser = new Browser(site, { "accept-language": "th" });
  const started = Date.now();
  const { url, verifier } = await browser.authorize({ prompt: "login" });
  assert.equal(pathOf(url), "/sign-in");
  const setup = (await browser.emailSignIn(email, queryOf(url))).url;
  assert.equal(pathOf(setup), "/passkey-setup");
  const page = await browser.fetch(setup);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /aastar\.io/);

  const added = await browser.addPasskey();
  assert.equal(added.status, 200, JSON.stringify(added.json));
  assert.equal(added.json.kmsKeyId, null, "no wallet key");
  const notice = await site.latestMail(email);
  assert.match(notice?.subject ?? "", /เพิ่มการเข้าสู่ระบบด้วยลายนิ้วมือ/);
  assert.ok(notice?.text?.includes(`${BASE}/passkeys`));

  const next = await browser.continue(setup);
  assert.equal(next.status, 200, JSON.stringify(next.json));
  const { id } = await browser.finish(next.json.url, verifier);
  assert.equal(id.email, email);
  assert.ok(isFresh(id.auth_time, started), "auth_time is the new sign-in");

  // Neither another email sign-in nor another app asks again in this browser.
  const again = await browser.authorize({ prompt: "login" });
  const direct = (await browser.emailSignIn(email, queryOf(again.url))).url;
  assert.notEqual(pathOf(direct), "/passkey-setup");
  await browser.finish(direct, again.verifier);
});

test("skip continues to the app and is remembered per user in this browser", async () => {
  const email = freshEmail();
  const browser = new Browser(site);
  const { url, verifier } = await browser.authorize({ prompt: "login" });
  const setup = (await browser.emailSignIn(email, queryOf(url))).url;
  assert.equal(pathOf(setup), "/passkey-setup");
  assert.equal((await browser.post("/passkey-setup/skip", {})).status, 200);
  const next = await browser.continue(setup);
  await browser.finish(next.json.url, verifier);

  const again = await browser.authorize({ prompt: "login" });
  assert.notEqual(pathOf((await browser.emailSignIn(email, queryOf(again.url))).url), "/passkey-setup");
  // The next person on the same browser is still asked.
  const other = await browser.authorize({ prompt: "login" });
  assert.equal(pathOf((await browser.emailSignIn(freshEmail(), queryOf(other.url))).url), "/passkey-setup");
});

test("passkey-only sign-in with prompt=login: same sub, no new claims, no setup page", async () => {
  const email = freshEmail();
  const first = new Browser(site);
  const start = await first.authorize();
  const setup = (await first.emailSignIn(email, queryOf(start.url))).url;
  assert.equal((await first.addPasskey()).status, 200);
  const byEmail = await first.finish((await first.continue(setup)).json.url, start.verifier);

  // Signed out of the app, still signed in at Passport: prompt=login asks again.
  const started = Date.now();
  const again = await first.authorize({ prompt: "login" });
  assert.equal(pathOf(again.url), "/sign-in");
  const result = await first.passkeySignIn(queryOf(again.url));
  assert.equal(result.status, 200, JSON.stringify(result.json));
  const byPasskey = await first.finish(result.json.url, again.verifier);
  assert.equal(byPasskey.id.sub, byEmail.id.sub);
  assert.ok(isFresh(byPasskey.id.auth_time, started));
  assert.deepEqual(Object.keys(byPasskey.id).sort(), Object.keys(byEmail.id).sort());
  assert.deepEqual(Object.keys(byPasskey.userinfo).sort(), Object.keys(byEmail.userinfo).sort());
  for (const claims of [byPasskey.id, byPasskey.userinfo]) assert.ok(!("wallet_address" in claims) && !("chain_id" in claims));

  // A synced passkey in a new browser: signs in, is not asked, and is remembered there.
  const synced = new Browser(site, {}, first.device);
  const flow = await synced.authorize();
  const signedIn = await synced.passkeySignIn(queryOf(flow.url));
  assert.notEqual(pathOf(signedIn.json.url), "/passkey-setup");
  const later = await synced.authorize({ prompt: "login" });
  assert.notEqual(pathOf((await synced.emailSignIn(email, queryOf(later.url))).url), "/passkey-setup");
});

test("a user with a passkey elsewhere is asked once in a new browser", async () => {
  const email = freshEmail();
  const first = new Browser(site);
  await first.emailSignIn(email);
  assert.equal((await first.addPasskey()).status, 200);
  const second = new Browser(site);
  const start = await second.authorize();
  const setup = (await second.emailSignIn(email, queryOf(start.url))).url;
  assert.equal(pathOf(setup), "/passkey-setup");
  assert.equal((await second.post("/passkey-setup/skip", {})).status, 200);
  await second.finish((await second.continue(setup)).json.url, start.verifier);
  const again = await second.authorize({ prompt: "login" });
  assert.notEqual(pathOf((await second.emailSignIn(email, queryOf(again.url))).url), "/passkey-setup");
});

test("prompt=none never meets the setup page, and older sessions are not interrupted", async () => {
  const email = freshEmail();
  const browser = new Browser(site);
  const outcome = (url: string) => new URL(url).searchParams.get("error") ?? (new URL(url).searchParams.has("code") ? "code" : url);
  assert.equal(outcome((await browser.authorize({ prompt: "none" })).url), "login_required");
  await browser.emailSignIn(email);
  // Fresh session without the cookie: exactly when an interactive request would be asked.
  assert.equal(outcome((await browser.authorize({ prompt: "none" })).url), "consent_required");
  const form = new URLSearchParams({
    response_type: "code", client_id: "eduai-web", redirect_uri: "https://edu.idoris.ai/auth/callback", scope: "openid", state: "s",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256", prompt: "none",
  });
  const posted = await browser.redirectOf("/api/auth/oauth2/authorize", {
    method: "POST", body: form.toString(), headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: BASE },
  });
  assert.equal(outcome(posted), "consent_required", "a form POST is covered too");
  const start = await browser.authorize();
  assert.equal(pathOf(start.url), "/passkey-setup");
  await browser.finish((await browser.continue(start.url)).json.url, start.verifier);
  assert.equal(outcome((await browser.authorize({ prompt: "none" })).url), "code");
  ageSessions(email, 3);
  assert.equal(outcome((await browser.authorize({ prompt: "none" })).url), "code");
  assert.equal(outcome((await browser.authorize()).url), "code", "an older session goes straight to the app");
});

test("a session older than 10 minutes cannot add or delete; signing in again helps", async () => {
  const email = freshEmail();
  const browser = new Browser(site);
  await browser.emailSignIn(email);
  assert.equal((await browser.addPasskey()).status, 200);
  ageSessions(email, 11);
  const [{ credentialId }] = (await browser.get("/airaccount/status")).json.passkeys;
  for (const reply of [await browser.addPasskey(), await browser.post("/airaccount/passkeys/delete", { credentialId })]) {
    assert.equal(reply.status, 403);
    assert.equal(reply.json.code, "SESSION_NOT_FRESH");
  }
  assert.equal((await browser.passkeySignIn()).status, 200);
  assert.equal((await browser.addPasskey()).status, 200);
});

test("deleting the only passkey ends its sessions and sign-in; email still works", async () => {
  const email = freshEmail();
  const owner = new Browser(site, { "accept-language": "zh-CN" });
  await owner.emailSignIn(email);
  assert.equal((await owner.addPasskey()).status, 200);
  const other = new Browser(site, {}, owner.device);
  assert.equal((await other.passkeySignIn()).status, 200);
  assert.ok((await other.get("/get-session")).json?.user);

  const [{ credentialId }] = (await owner.get("/airaccount/status")).json.passkeys;
  const stranger = new Browser(site);
  await stranger.emailSignIn(freshEmail());
  assert.equal((await stranger.post("/airaccount/passkeys/delete", { credentialId })).status, 404);

  assert.equal((await owner.post("/airaccount/passkeys/delete", { credentialId })).status, 200);
  assert.equal((await site.latestMail(email))?.subject, "你的 iDoris 账号删除了一个指纹 / Face ID 登录");
  assert.equal((await other.get("/get-session")).json, null, "the passkey's session is gone");
  assert.equal((await other.passkeySignIn()).status, 401);
  assert.deepEqual((await owner.get("/airaccount/status")).json.passkeys, []);
  await new Browser(site).emailSignIn(email);
});

test("only passkey sign-in is on: no wallet scope, home, community or AirAccount pages", async () => {
  const browser = new Browser(site);
  const discovery = await (await browser.fetch("/.well-known/openid-configuration")).json() as any;
  assert.deepEqual(discovery.scopes_supported, ["openid", "offline_access", "email"]);
  assert.deepEqual(discovery.claims_supported, ["sub", "iss", "aud", "exp", "iat", "sid", "scope", "azp"]);
  for (const path of ["/", "/apply", "/admin/communities", "/airaccount"]) assert.equal((await browser.fetch(path)).status, 404, path);
  assert.match((await browser.authorize({ scope: "openid wallet" })).url, /error=invalid_scope/);
  assert.match((await browser.authorize({ client_id: "airaccount-demo-web" })).url, /invalid_client/);
  assert.equal((await browser.fetch("/passkeys")).status, 200);
  const bare = await browser.fetch("/passkey-setup");
  assert.equal(bare.status, 302);
  assert.equal(bare.headers.get("location"), "/passkeys");
});

test("skip needs a session and the site's own origin", async () => {
  assert.equal((await new Browser(site).post("/passkey-setup/skip", {})).status, 401);
  const browser = new Browser(site);
  await browser.emailSignIn(freshEmail());
  const cross = await browser.fetch("/api/auth/passkey-setup/skip", {
    method: "POST", body: "{}", headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
  });
  assert.equal(cross.status, 403);
});
