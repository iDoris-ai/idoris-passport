// Phase 3, against the same local D1 and loopback mail capture as AirAccount.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { validCallback } from "../src/community-applications.ts";

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:8789";
const MAIL = process.env.MAIL_CAPTURE_URL ?? "http://127.0.0.1:9999";
const ADMIN = "/admin/communities";
const REVIEWER = "reviewer@example.com";
const callback = "https://orchard.example.org/callback?tenant=north";
const application = {
  communityName: "The Orchard", description: "Meet other gardeners and exchange fruit trees.",
  websiteUrl: "https://orchard.example.org", logoUrl: "https://orchard.example.org/tree.webp",
  redirectUris: [callback, callback, "https://orchard.example.org/other"], listPublicly: true, agree: true,
};

function localD1(sql: string) {
  const output = execFileSync("pnpm", [
    "wrangler", "d1", "execute", "idoris-passport", "--local", "--json", "--command", sql,
  ], { encoding: "utf8" });
  return JSON.parse(output)[0].results;
}

function get(path: string, cookie = "", language = "en") {
  return fetch(BASE + path, { headers: { Cookie: cookie, "Accept-Language": language } });
}

function post(path: string, body: unknown, cookie = "", origin = BASE, type = "application/json") {
  return fetch(BASE + path, {
    method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": type },
    body: JSON.stringify(body),
  });
}

async function mail(email: string) {
  const result = await fetch(MAIL + "/latest?to=" + encodeURIComponent(email));
  return await result.json() as { subject: string; text: string };
}

async function otpLogin(email: string, oauth_query?: string) {
  const sent = await post("/api/auth/email-otp/send-verification-otp", { type: "sign-in", email });
  assert.equal(sent.status, 200);
  const otp = (await mail(email)).text.match(/\b\d{6}\b/)?.[0];
  assert.ok(otp);
  const result = await post("/api/auth/sign-in/email-otp", { email, otp, oauth_query });
  assert.equal(result.status, 200);
  const cookies = (result.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
  const cookie = cookies.map((line) => line.split(";")[0]).join("; ");
  assert.ok(cookie);
  return { result, cookie };
}

async function signIn(email: string) {
  return (await otpLogin(email)).cookie;
}

async function apply(cookie: string, extra = {}) {
  const response = await post("/apply", { ...application, ...extra }, cookie);
  const body = await response.json() as { id: string; status: string };
  assert.equal(response.status, 201, JSON.stringify(body));
  assert.equal(body.status, "pending");
  assert.match(body.id, /^[a-f0-9-]{36}$/);
  return ADMIN + "/" + body.id;
}

async function authorize(clientId: string, redirectUri: string) {
  const query = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: "code", scope: "openid wallet",
    state: "garden", code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256",
  });
  const res = await fetch(BASE + "/api/auth/oauth2/authorize?" + query, { redirect: "manual" });
  const url = res.headers.get("location") ?? (await res.json() as { url: string }).url;
  assert.ok(url);
  return new URL(url, BASE);
}

test("next only resumes an allowed local page outside OAuth", async () => {
  async function finish(next: string, oauth = false) {
    const html = await (await get("/sign-in?next=" + encodeURIComponent(next) + (oauth ? "&client_id=example" : ""))).text();
    if (!oauth) assert.match(html, /data-oauth-query=""/);
    const source = html.slice(html.indexOf("function finishSignIn"), html.indexOf("const requestForm"));
    let assigned;
    new Function("window", "followRedirect", "showStatus", "t", source + ";finishSignIn({})")(
      { location: { assign: (path: string) => assigned = path } }, () => false, () => {}, {},
    );
    return assigned;
  }
  for (const path of ["/apply", ADMIN, "/airaccount"]) assert.equal(await finish(path), path);
  for (const path of ["//evil.com", "https://evil.com", "/\\evil", "/other", "/apply#x", "/apply?x", "/%2fevil"]) {
    assert.equal(await finish(path), undefined, path);
  }
  assert.equal(await finish("/apply", true), undefined);
});

test("apply requires verified sign-in and same-origin bounded JSON; admin stays hidden", async () => {
  const page = await get("/apply", "", "zh");
  const html = await page.text();
  assert.match(html, /登录 Passport/);
  assert.match(html, /href="\/sign-in\?next=\/apply"/);
  assert.match(html, /src="\/brand\/logo.webp"/);
  assert.equal((await get("/brand/logo.webp")).headers.get("content-type"), "image/webp");
  const nonce = html.match(/<script nonce="([^"]+)"/)?.[1];
  assert.ok(nonce && page.headers.get("content-security-policy")?.includes("'nonce-" + nonce + "'"));
  assert.match(page.headers.get("content-security-policy")!, /img-src 'self'/);
  assert.equal((await post("/apply", application)).status, 401);
  const cookie = await signIn("visitor@example.com");
  const anonymous = await fetch(BASE + ADMIN, { redirect: "manual" });
  assert.equal(anonymous.status, 302);
  assert.equal(anonymous.headers.get("location"), "/sign-in?next=" + ADMIN);
  const notAdmin = await get(ADMIN, cookie, "zh");
  assert.equal(notAdmin.status, 200);
  const notAdminHtml = await notAdmin.text();
  assert.match(notAdminHtml, /visitor@example.com/);
  assert.match(notAdminHtml, /退出并用管理员邮箱登录/);
  assert.ok(!notAdminHtml.includes("communityApplication"));
  for (const who of ["", cookie]) {
    assert.equal((await post(ADMIN + "/unknown/approve", {}, who)).status, 404);
  }
  assert.equal((await post("/apply", application, cookie, "https://evil.example")).status, 403);
  assert.equal((await post("/apply", application, cookie, BASE, "text/plain")).status, 415);
  assert.equal((await post("/apply", { ...application, padding: "果".repeat(3000) }, cookie)).status, 413);
  assert.equal((await post("/apply", null, cookie)).status, 400);
  localD1("UPDATE user SET emailVerified = 0 WHERE email = 'visitor@example.com'");
  assert.equal((await post("/apply", application, cookie)).status, 403);
  assert.match(await (await get("/apply", cookie)).text(), /Verify your email/);
  const unverified = await signIn("second-reviewer@example.com");
  localD1("UPDATE user SET emailVerified = 0 WHERE email = 'second-reviewer@example.com'");
  assert.match(await (await get(ADMIN, unverified)).text(), /not an admin account/);
  assert.equal((await post(ADMIN + "/unknown/approve", {}, unverified)).status, 404);
});

test("production callbacks require HTTPS and local HTTP is restricted to explicit loopback", () => {
  const env = { ENVIRONMENT: "production", BETTER_AUTH_URL: "https://passport.aastar.io" };
  assert.ok(validCallback(callback, env));
  for (const uri of ["http://127.0.0.1/cb", "http://localhost:8000/cb"]) {
    assert.equal(validCallback(uri, env), false);
    assert.equal(validCallback(uri, { ...env, ENVIRONMENT: "local" }), true);
  }
  for (const uri of ["https://passport.aastar.io./cb", "https://PASSPORT.aastar.io:8443/", "http://127.1/cb"]) {
    assert.equal(validCallback(uri, { ...env, ENVIRONMENT: "local" }), false);
  }
});

test("application fields, terms and callbacks are validated before insertion", async () => {
  const cookie = await signIn("fields@example.com");
  for (const invalid of [
    { agree: false }, { communityName: "x" }, { communityName: "x".repeat(61) },
    { description: "short" }, { description: "a".repeat(1001) }, { websiteUrl: "http://example.com" },
    { logoUrl: "data:text/html,x" }, { listPublicly: "yes" }, { redirectUris: [] },
    { redirectUris: Array.from({ length: 6 }, (_, i) => "https://example.org/" + i) },
    ...["not a URL", "http://example.org/cb", callback + "#", callback + "#bad", "https://user:pw@example.org",
      "https://*.example.org/cb", "https://example.org/*", BASE + "/cb"].map((uri) => ({ redirectUris: [uri] })),
  ]) {
    assert.equal((await post("/apply", { ...application, ...invalid }, cookie)).status, 400, JSON.stringify(invalid));
  }
  await apply(cookie, { websiteUrl: "https://fields.example.org", redirectUris: "http://127.0.0.1:9000/callback\n" + callback, logoUrl: "" });
  const done = await (await get("/apply?submitted=1", cookie)).text();
  assert.match(done, /Application submitted/);
  assert.ok(!done.includes('name="communityName"'));
  assert.match(await (await get("/apply", cookie)).text(), /name="communityName"/);
});

test("approval claims once, sends mail, provisions PKCE OAuth, lists the site and supports disable", async () => {
  const email = "grower@example.com";
  const applicant = await signIn(email);
  const admin = await signIn(REVIEWER);
  const path = await apply(applicant, { contactEmail: "forged@example.com" });
  assert.match((await mail(email)).subject, /application received/);
  for (const to of [REVIEWER, "second-reviewer@example.com"]) {
    assert.ok((await mail(to)).text.includes(BASE + ADMIN));
  }
  const pending = await (await get(ADMIN, admin)).text();
  assert.match(pending, /grower@example.com/);
  assert.doesNotMatch(pending, /forged@example.com/);
  assert.equal((await post(path + "/approve", {}, admin, "https://evil.example")).status, 403);
  const results = await Promise.all([post(path + "/approve", {}, admin), post(path + "/approve", {}, admin)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const { clientId } = await results.find((r) => r.ok)!.json() as { clientId: string };
  assert.match(clientId, /^community-the-orchard-[0-9a-f]{8}$/);
  assert.equal((await post(path + "/approve", {}, admin)).status, 409);
  assert.equal((await post(path + "/reject", { reason: "late" }, admin)).status, 409);
  const clients = localD1("SELECT c.*, a.status, a.reviewedAt, a.reviewedBy FROM oauthClient c " +
    "LEFT JOIN communityApplication a ON a.clientId = c.clientId WHERE c.name = 'The Orchard'");
  assert.equal(clients.length, 1);
  const [client] = clients;
  assert.equal(client.clientId, clientId);
  assert.equal(client.status, "approved");
  assert.ok(client.reviewedAt && client.reviewedBy);
  assert.equal(client.clientSecret, null);
  assert.equal(client.requirePKCE, 1);
  assert.equal(client.skipConsent, 0);
  assert.equal(client.disabled, 0);
  assert.equal(client.tokenEndpointAuthMethod, "none");
  assert.equal(client.applicationType, "web");
  assert.equal(client.subjectType, "public");
  assert.equal(client.uri, application.websiteUrl);
  assert.equal(client.icon, application.logoUrl);
  assert.deepEqual(JSON.parse(client.scopes), ["openid", "wallet"]);
  assert.equal(client.contacts, null);
  assert.equal(client.clientDiscoveryId, "community-applications");
  assert.deepEqual(JSON.parse(client.grantTypes), ["authorization_code"]);
  assert.deepEqual(JSON.parse(client.responseTypes), ["code"]);
  assert.deepEqual(JSON.parse(client.redirectUris), [...new Set(application.redirectUris)]);
  const message = (await mail(email)).text;
  const link = "/?" + new URLSearchParams({ client_id: clientId, site: application.websiteUrl, callback }) + "#steps";
  for (const part of [clientId, callback, BASE + link,
    "https://github.com/AAStarCommunity/better-auth-airaccount"]) assert.ok(message.includes(part), part);
  const mine = await (await get("/apply", applicant)).text();
  assert.ok(mine.includes(link.replaceAll("&", "&amp;")));
  assert.ok(!(await (await get("/apply", admin)).text()).includes(clientId));
  const login = await authorize(clientId, callback);
  assert.equal(login.pathname, "/sign-in");
  const { result, cookie } = await otpLogin(email, login.search.slice(1));
  const consent = new URL((await result.json() as { url: string }).url, BASE);
  assert.equal(consent.pathname, "/consent");
  const allowed = await post("/api/auth/oauth2/consent", { accept: true, oauth_query: consent.search.slice(1) }, cookie);
  const returned = new URL((await allowed.json() as { url: string }).url);
  assert.equal(returned.origin + returned.pathname, application.websiteUrl + "/callback");
  assert.equal(returned.searchParams.get("tenant"), "north");
  assert.ok(returned.searchParams.get("code"));
  const bad = await authorize(clientId, "https://elsewhere.example.org/callback");
  assert.notEqual(bad.pathname, "/sign-in");
  assert.ok(bad.searchParams.has("error"));
  assert.match(await (await get("/")).text(), /The Orchard/);
  assert.equal((await post(path + "/disable", {}, admin)).status, 200);
  assert.match(await (await get("/apply", applicant, "zh")).text(), /已停用/);
  assert.doesNotMatch(await (await get("/")).text(), /The Orchard/);
  assert.notEqual((await authorize(clientId, callback)).pathname, "/sign-in");
});

test("rejection requires a reason, escapes fields and notifies the applicant", async () => {
  const email = "rejected@example.com";
  const applicant = await signIn(email);
  const admin = await signIn(REVIEWER);
  const path = await apply(applicant, { communityName: "<script>bad()</script>" });
  const page = await (await get(ADMIN, admin)).text();
  assert.match(page, /&lt;script&gt;bad/);
  assert.doesNotMatch(page, /<script>bad/);
  assert.equal((await post(path + "/reject", { reason: "  " }, admin)).status, 400);
  const reason = "Missing <contact>";
  assert.equal((await post(path + "/reject", { reason }, admin)).status, 200);
  assert.equal((await post(path + "/approve", {}, admin)).status, 409);
  assert.ok((await mail(email)).text.includes(reason));
  const mine = await (await get("/apply", applicant)).text();
  assert.match(mine, /Rejected/);
  assert.match(mine, /Missing &lt;contact&gt;/);
});

test("concurrent pending cap, rolling daily submissions and global pending cap", async () => {
  const cookie = await signIn("quota@example.com");
  const admin = await signIn(REVIEWER);
  const site = (n: number) => ({ ...application, websiteUrl: "https://quota" + n + ".example.org" });
  const first = await apply(cookie, site(1));
  const second = await apply(cookie, site(2));
  const race = await Promise.all([post("/apply", site(3), cookie), post("/apply", site(4), cookie)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 429]);
  assert.match(await race.find((r) => !r.ok)!.text(), /3 pending/);
  const third = ADMIN + "/" + (await race.find((r) => r.ok)!.json() as { id: string }).id;
  for (const path of [first, second, third]) {
    assert.equal((await post(path + "/reject", { reason: "duplicate" }, admin)).status, 200);
  }
  await apply(cookie, site(1));
  await apply(cookie, site(2));
  const daily = await post("/apply", application, cookie);
  assert.equal(daily.status, 429);
  assert.match(await daily.text(), /24 hours/);
  localD1("UPDATE communityApplication SET createdAt = '2020-01-01' WHERE contactEmail = 'quota@example.com'");
  await apply(cookie, site(3));
  localD1("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < " +
    "(SELECT 200-count(*) FROM communityApplication WHERE status='pending' AND createdAt >= datetime('now','-30 days'))) " +
    "INSERT INTO communityApplication (id,userId,contactEmail,communityName,description,websiteUrl,websiteHost,redirectUris,listPublicly,status,createdAt,updatedAt) " +
    "SELECT 'cap-'||i,user.id,user.email,'Test','Test','https://'||i||'.example.org',i||'.example.org','[]',0,'pending',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP FROM n,user WHERE user.email='quota@example.com'");
  const global = await post("/apply", application, await signIn("queue@example.com"));
  assert.equal(global.status, 429);
  assert.match(await global.text(), /queue is full/);
});
