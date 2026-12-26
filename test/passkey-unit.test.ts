// PASSKEY_SIGN_IN with the production configuration of passport.idoris.ai:
// the worker runs in process on an in-memory SQLite database, so these tests
// can move the clock, stub Google/GitHub/Resend and use the production limits.
// Any other outgoing request (the KMS included) fails the test.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { URL } from "node:url";
import { authOptions, type Env } from "../src/auth.ts";
import { passkeyChangedEmail } from "../src/email/messages.ts";
import worker from "../src/index.ts";
import { consentPage, passkeyCopy, passkeySetupPage, passkeysPage, signInPage } from "../src/pages.ts";
import { PROMPT_COOKIE } from "../src/passkey.ts";
import { Browser, pathOf, queryOf, setCookies, type Mail, type Site } from "./passkey-browser.ts";

const BASE = "https://passport.idoris.ai";
const migration = (name: string) => readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), "utf8");
const OLD_MIGRATIONS = ["0000_better_auth", "0001_airaccount", "0002_community_application"];

function database() {
  const sqlite = new DatabaseSync(":memory:");
  for (const name of [...OLD_MIGRATIONS, "0003_passkey_login_only"]) sqlite.exec(migration(name));
  return sqlite;
}

/** The production worker in process; its clock is frozen until the test moves it. */
function production(t: TestContext) {
  const sqlite = database();
  t.after(() => sqlite.close());
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  // Better Auth recognizes D1 by batch, exec and prepare.
  const DB = {
    batch() { throw new Error("Unexpected batch"); },
    exec: (sql: string) => sqlite.exec(sql),
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql);
      let params: SQLInputValue[] = [];
      return {
        bind(...args: SQLInputValue[]) { params = args; return this; },
        first: () => stmt.get(...params) ?? null,
        run: () => ({ meta: stmt.run(...params) }),
        all: () => ({
          results: stmt.all(...params),
          meta: sqlite.prepare("SELECT changes() AS changes, last_insert_rowid() AS last_row_id").get(),
        }),
      };
    },
  } as unknown as D1Database;
  const env: Env = {
    DB, BETTER_AUTH_URL: BASE, BETTER_AUTH_SECRET: randomBytes(32).toString("hex"), MAIL_FROM: "iDoris <no-reply@idoris.ai>", ENVIRONMENT: "production",
    RESEND_API_KEY: "test", PASSKEY_SIGN_IN: "on",
    GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gs", GITHUB_CLIENT_ID: "hid", GITHUB_CLIENT_SECRET: "hs",
  };
  const mails: Mail[] = [];
  const state = { mailStatus: 200, socialEmail: "" };
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    switch (url.host + url.pathname) {
      case "api.resend.com/emails":
        if (state.mailStatus === 200) mails.push(JSON.parse(String(init?.body)));
        return new Response("{}", { status: state.mailStatus });
      case "github.com/login/oauth/access_token":
        return Response.json({ access_token: "t", token_type: "bearer", scope: "read:user,user:email" });
      case "api.github.com/user":
        return Response.json({ id: 42, login: "teacher", name: "Teacher", email: state.socialEmail });
      case "api.github.com/user/emails":
        return Response.json([{ email: state.socialEmail, primary: true, verified: true }]);
      case "oauth2.googleapis.com/token": {
        const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
        const claims = { sub: "g42", email: state.socialEmail, email_verified: true, name: "Teacher", aud: "gid", iss: "https://accounts.google.com" };
        return Response.json({ access_token: "t", token_type: "Bearer", id_token: `${part({ alg: "RS256" })}.${part(claims)}.c2ln` });
      }
    }
    throw new Error(`unexpected request to ${url.href}`);
  });
  const site: Site = {
    base: BASE,
    send: (request) => worker.fetch(request, env, {} as ExecutionContext),
    latestMail: async (to) => mails.filter((mail) => mail.to?.includes(to)).at(-1) ?? null,
  };
  let ip = 0;
  /** Each browser has its own address unless one is given. */
  const browser = (address = `198.51.100.${++ip}`, device?: Browser["device"]) => new Browser(site, { "cf-connecting-ip": address }, device);
  return { sqlite, env, mails, state, browser, minutes: (n: number) => t.mock.timers.tick(n * 60_000) };
}

const env = { BETTER_AUTH_SECRET: "x".repeat(32), MAIL_FROM: "iDoris <no-reply@idoris.ai>", RESEND_API_KEY: "k" };
const pluginIds = (extra: Partial<Env>) => authOptions({ ...env, BETTER_AUTH_URL: BASE, ENVIRONMENT: "production", ...extra }).plugins?.map((p) => p.id);

test("the four switch combinations", () => {
  const base = ["jwt", "oauth-provider", "email-otp"];
  for (const PASSKEY_SIGN_IN of [undefined, "", "off", "ON", "true", "on "]) assert.deepEqual(pluginIds({ PASSKEY_SIGN_IN }), base);
  const off = authOptions({ ...env, BETTER_AUTH_URL: BASE });
  assert.equal(off.appName, undefined);
  assert.equal((off.plugins?.find((p) => p.id === "oauth-provider") as any).options.postLogin, undefined);
  assert.deepEqual(pluginIds({ PASSKEY_SIGN_IN: "on" }), ["jwt", "airaccount", "passkey-prompt", "oauth-provider", "email-otp"]);
  assert.deepEqual(pluginIds({ AIRACCOUNT: "on", BETTER_AUTH_URL: "https://passport.aastar.io" }), ["jwt", "airaccount", "oauth-provider", "email-otp"]);
  assert.throws(() => pluginIds({ AIRACCOUNT: "on", PASSKEY_SIGN_IN: "on" }), /cannot both be on/);
});

test("outside local development only passport.idoris.ai with rpId aastar.io starts", () => {
  const on = { PASSKEY_SIGN_IN: "on" };
  assert.doesNotThrow(() => pluginIds(on));
  for (const ENVIRONMENT of ["production", "staging", undefined]) {
    for (const BETTER_AUTH_URL of ["https://passport.aastar.io", "http://passport.idoris.ai", "https://passport.idoris.ai:8443", "https://x.passport.idoris.ai", "https://idoris.ai"]) {
      assert.throws(() => pluginIds({ ...on, ENVIRONMENT, BETTER_AUTH_URL }), /BETTER_AUTH_URL/, BETTER_AUTH_URL);
    }
    assert.throws(() => pluginIds({ ...on, ENVIRONMENT, AIRACCOUNT_RP_ID: "idoris.ai" }), /AIRACCOUNT_RP_ID/);
  }
  assert.doesNotThrow(() => pluginIds({ ...on, ENVIRONMENT: "local", BETTER_AUTH_URL: "http://localhost:8790", AIRACCOUNT_RP_ID: "localhost" }));
});

test("production: rpId aastar.io, sign-in and binding from passport.idoris.ai only", async (t) => {
  const { browser, sqlite } = production(t);
  const teacher = browser();
  await teacher.emailSignIn("rp@example.com");
  const { json } = await teacher.post("/airaccount/register/options", {});
  assert.deepEqual(json.options.rp, { id: "aastar.io", name: "iDoris Passport" });
  assert.deepEqual(json.options.pubKeyCredParams.map((p: { alg: number }) => p.alg), [-7]);
  const elsewhere = await teacher.device.register(json.options, { origin: "https://evil.example" });
  assert.equal((await teacher.post("/airaccount/register/verify", { challengeId: json.challengeId, response: elsewhere })).status, 400);
  assert.equal(teacher.cookies.has(PROMPT_COOKIE), false, "a failed binding is not remembered");
  assert.equal((await teacher.addPasskey()).status, 200);
  const row = sqlite.prepare("SELECT kmsEndpoint, kmsKeyId, transports FROM airAccountPasskey").get();
  assert.deepEqual({ ...row }, { kmsEndpoint: null, kmsKeyId: null, transports: "internal" });
});

test("the cookie is HttpOnly, Secure, one year, holds at most five hashes and no user id", async (t) => {
  const { browser, sqlite } = production(t);
  const shared = browser();
  let line = "";
  for (let i = 0; i < 7; i++) {
    shared.headers["cf-connecting-ip"] = `203.0.113.${i + 1}`;
    await shared.emailSignIn(`cookie${i}@example.com`);
    const response = await shared.fetch("/api/auth/passkey-setup/skip", { method: "POST", body: "{}", headers: { "Content-Type": "application/json", Origin: BASE } });
    line = setCookies(response).find((c) => c.startsWith(PROMPT_COOKIE)) ?? "";
  }
  assert.match(line, /; Max-Age=31536000/);
  for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) assert.ok(line.includes(attribute), attribute);
  const marks = (shared.cookies.get(PROMPT_COOKIE) ?? "").split(".");
  assert.equal(marks.length, 5);
  assert.equal(new Set(marks).size, 5);
  for (const mark of marks) assert.match(mark, /^[0-9a-f]{16}$/);
  for (const { id } of sqlite.prepare("SELECT id FROM user").all()) assert.ok(!line.includes(String(id)));
  // The newest is kept, the oldest is dropped.
  for (const [i, asked] of [[6, false], [0, true]] as const) {
    shared.headers["cf-connecting-ip"] = `203.0.113.${50 + i}`;
    const { url } = await shared.authorize({ prompt: "login" });
    assert.equal(pathOf((await shared.emailSignIn(`cookie${i}@example.com`, queryOf(url))).url) === "/passkey-setup", asked);
  }
});

for (const provider of ["google", "github"]) {
  test(`${provider} sign-in reaches the setup page and returns to the app`, async (t) => {
    const { browser, state } = production(t);
    state.socialEmail = `${provider}@example.com`;
    const teacher = browser();
    const signIn = async (extra: Record<string, unknown>) => {
      const started = await teacher.post("/sign-in/social", { provider, callbackURL: "/", ...extra });
      assert.equal(started.status, 200, JSON.stringify(started.json));
      const providerState = new URL(started.json.url).searchParams.get("state");
      return teacher.redirectOf(`/api/auth/callback/${provider}?code=c&state=${providerState}`, { headers: { Accept: "text/html" } });
    };
    const flow = await teacher.authorize({ prompt: "login" });
    const setup = await signIn({ oauth_query: queryOf(flow.url) });
    assert.equal(pathOf(setup), "/passkey-setup");
    assert.equal((await teacher.addPasskey()).status, 200);
    const next = await teacher.continue(setup);
    assert.equal(next.status, 200, JSON.stringify(next.json));
    assert.equal((await teacher.finish(next.json.url, flow.verifier)).id.email, state.socialEmail);
    assert.equal(pathOf(await signIn({ callbackURL: "/passkeys" })), "/passkeys", "the management page is a valid return page");
  });
}

test("an expired setup page cannot continue; the new passkey works on the next try", async (t) => {
  const { browser, minutes } = production(t);
  const teacher = browser();
  const flow = await teacher.authorize({ prompt: "login" });
  const setup = (await teacher.emailSignIn("slow@example.com", queryOf(flow.url))).url;
  assert.equal((await teacher.addPasskey()).status, 200);
  minutes(11);
  const late = await teacher.continue(setup);
  assert.equal(late.status, 400);
  assert.equal(late.json.error, "invalid_signature", "the pages show the expired notice for this");
  const again = await teacher.authorize({ prompt: "login" });
  const result = await teacher.passkeySignIn(queryOf(again.url));
  await teacher.finish(result.json.url, again.verifier);
});

test("only sign-ins of the last two minutes are followed by the setup page", async (t) => {
  const { browser, minutes } = production(t);
  const teacher = browser();
  await teacher.emailSignIn("age@example.com");
  minutes(1.9);
  assert.equal(pathOf((await teacher.authorize()).url), "/passkey-setup");
  minutes(0.2);
  assert.equal(pathOf((await teacher.authorize()).url), "/consent");
});

test("a failing mail neither blocks adding nor deleting, and logs no personal data", async (t) => {
  const { browser, state } = production(t);
  const logged: string[] = [];
  for (const level of ["error", "warn", "log", "info"] as const) t.mock.method(console, level, (...args: unknown[]) => { logged.push(args.map(String).join(" ")); });
  const teacher = browser();
  await teacher.emailSignIn("mailfail@example.com");
  state.mailStatus = 500;
  const added = await teacher.addPasskey();
  assert.equal(added.status, 200);
  const { credentialId } = added.json;
  assert.equal((await teacher.post("/airaccount/passkeys/delete", { credentialId })).status, 200);
  assert.equal(logged.filter((line) => /onPasskey(Added|Removed) callback failed/.test(line)).length, 2);
  for (const line of logged) assert.ok(!line.includes("mailfail") && !line.includes(credentialId), line);
});

test("30 users behind one address bind and sign in within a minute; the email limits are unchanged", async (t) => {
  const { browser } = production(t);
  const school = "203.0.113.7";
  for (let i = 0; i < 30; i++) {
    const teacher = browser();
    await teacher.emailSignIn(`school${i}@example.com`);
    teacher.headers["cf-connecting-ip"] = school;
    assert.equal((await teacher.addPasskey()).status, 200, `binding ${i + 1}`);
    assert.equal((await teacher.passkeySignIn()).status, 200, `sign-in ${i + 1}`);
  }
  const last = browser(school);
  const statuses: number[] = [];
  for (let i = 0; i < 31; i++) statuses.push((await last.post("/airaccount/sign-in/options", {})).status);
  assert.deepEqual([statuses[29], statuses[30]], [200, 429], "the limit is 60 per 60 seconds");
  const codes: number[] = [];
  for (let i = 0; i < 4; i++) codes.push((await last.post("/email-otp/send-verification-otp", { email: "l@example.com", type: "sign-in" })).status);
  assert.deepEqual(codes, [200, 200, 200, 429]);
});

test("migration 0003 keeps rows, unique, foreign key and index, with foreign keys enforced", () => {
  const sqlite = new DatabaseSync(":memory:");
  assert.equal(sqlite.prepare("PRAGMA foreign_keys").get()?.foreign_keys, 1);
  for (const name of OLD_MIGRATIONS) sqlite.exec(migration(name));
  const now = "2026-12-25T00:00:00.000Z";
  sqlite.exec(`INSERT INTO user VALUES ('u1','A','a@example.com',1,NULL,'${now}','${now}'), ('u2','B','b@example.com',1,NULL,'${now}','${now}');
    INSERT INTO airAccountPasskey VALUES
      ('p1','u1','c1','k1',7,'internal,hybrid','h1','https://kms.aastar.io','key1','0x11',10,'${now}'),
      ('p2','u1','c2','k2',0,NULL,'h2','https://kms.aastar.io','key2',NULL,NULL,'${now}'),
      ('p3','u2','c3','k3',1,'usb','h3','https://kms.aastar.io','key3',NULL,NULL,'${now}');`);
  const rows = () => sqlite.prepare("SELECT * FROM airAccountPasskey ORDER BY id").all();
  const columns = () => sqlite.prepare("PRAGMA table_info(airAccountPasskey)").all().map((c) => ({ ...c }));
  const extras = () => JSON.stringify([
    sqlite.prepare("PRAGMA foreign_key_list(airAccountPasskey)").all(),
    sqlite.prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'airAccountPasskey' ORDER BY name").all(),
  ]);
  const before = { rows: rows(), columns: columns(), extras: extras() };
  // D1 applies each migration file in one transaction.
  sqlite.exec(`BEGIN;${migration("0003_passkey_login_only")}COMMIT;`);
  assert.deepEqual(rows(), before.rows);
  assert.equal(extras(), before.extras);
  assert.deepEqual(columns(), before.columns.map((c) => c.name === "kmsEndpoint" || c.name === "kmsKeyId" ? { ...c, notnull: 0 } : c));
  assert.deepEqual(sqlite.prepare("PRAGMA foreign_key_check").all(), []);
  const insert = (id: string, userId: string, credentialId: string) => sqlite.exec(
    `INSERT INTO airAccountPasskey (id,userId,credentialId,publicKey,counter,userHandle,createdAt) VALUES ('${id}','${userId}','${credentialId}','k',0,'h','${now}')`);
  insert("p4", "u2", "c4");
  assert.throws(() => insert("p5", "u2", "c1"), /UNIQUE/);
  assert.throws(() => insert("p6", "nobody", "c6"), /FOREIGN KEY/);
  sqlite.exec("DELETE FROM user WHERE id = 'u1'");
  assert.deepEqual(rows().map((r) => r.id), ["p3", "p4"]);
  sqlite.close();
});

test("the notices are branded, in three languages, and link to the management page", () => {
  const subjects = new Set<string>();
  for (const language of ["zh", "en", "th"] as const) {
    for (const change of ["added", "removed"] as const) {
      const mail = passkeyChangedEmail(env.MAIL_FROM, "iDoris", language, change, `${BASE}/passkeys`);
      subjects.add(mail.subject);
      assert.ok(mail.html.includes(`lang="${language === "zh" ? "zh-CN" : language}"`));
      assert.ok(mail.html.includes(`href="${BASE}/passkeys"`) && mail.text.includes(`${BASE}/passkeys`));
      assert.ok(mail.html.includes("idoris-header.png"));
      assert.doesNotMatch(mail.text + mail.html, /undefined|kms|wallet|钱包/i);
    }
  }
  assert.equal(subjects.size, 6);
});

test("the passkey copy has the same keys in zh, en and th", () => {
  const keys = Object.keys(passkeyCopy.en).sort();
  for (const language of ["zh", "en", "th"] as const) {
    assert.deepEqual(Object.keys(passkeyCopy[language]).sort(), keys);
    for (const value of Object.values(passkeyCopy[language])) assert.ok(value.trim());
  }
});

const pageOf = (path: string, language = "en") => new Request(BASE + path, { headers: { "accept-language": language } });

test("the sign-in page puts the passkey button first only while the switch is on", async () => {
  const off = await signInPage(pageOf("/sign-in?next=/passkeys"), false, "iDoris").text();
  assert.doesNotMatch(off, /passkey/i);
  const on = await signInPage(pageOf("/sign-in?next=/passkeys"), false, "iDoris", [{ id: "google", name: "Google" }], null, true).text();
  assert.ok(on.indexOf('id="passkey-login"') < on.indexOf('id="request-code"'));
  assert.match(on, /const next = "\/passkeys"/);
  assert.match(on, /callbackURL: "\/passkeys"/);
  assert.match(on, /href="\/passkeys">Manage sign-in methods/);
  assert.doesNotMatch(on, /airaccount-login/);
  for (const next of ["/apply", "/airaccount", "//evil.example", "https://evil.example"]) {
    assert.match(await signInPage(pageOf(`/sign-in?next=${next}`), false, "iDoris", [], null, true).text(), /const next = null/);
  }
});

test("only while on, redirects may go to the setup page, and nowhere else new", async () => {
  const target = async (page: Response, url: string) => {
    const html = await page.text();
    const source = html.slice(html.indexOf("function safeRedirectTarget"), html.indexOf("function followRedirect"));
    return new Function("window", "oauthQuery", `${source}; return safeRedirectTarget;`)({ location: { origin: BASE } }, "")(url);
  };
  const setup = `${BASE}/passkey-setup?a=1`;
  for (const passkey of [true, false]) {
    assert.equal(await target(signInPage(pageOf("/sign-in"), false, "iDoris", [], null, passkey), setup), passkey ? setup : null);
    assert.equal(await target(consentPage(pageOf("/consent"), "iDoris", false, null, passkey), setup), passkey ? setup : null);
  }
  for (const url of ["https://evil.example/passkey-setup", `${BASE}/passkey-setup/x`, `${BASE}/passkeys`]) {
    assert.equal(await target(signInPage(pageOf("/sign-in"), false, "iDoris", [], null, true), url), null, url);
  }
});

test("setup and management pages: strict CSP, escaped query, no wallet or credential fields", async () => {
  for (const language of ["zh", "en", "th"] as const) {
    const setup = passkeySetupPage(pageOf(`/passkey-setup?client_id=a&x="><script>alert(1)</script>`, language), "iDoris");
    const manage = passkeysPage(pageOf("/passkeys?x=<script>", language), "iDoris");
    for (const response of [setup, manage]) {
      const csp = response.headers.get("content-security-policy") ?? "";
      assert.match(csp, /default-src 'none'; script-src 'nonce-[^']+'/);
      assert.doesNotMatch(csp, /unsafe/);
      const html = await response.text();
      assert.equal(html.match(/<script/g)?.length, 1);
      assert.doesNotMatch(html, /kmsKeyId|kmsEndpoint|wallet|钱包/i);
      assert.ok(html.includes(passkeyCopy[language].systemDialog) && html.includes("aastar.io"));
    }
  }
});

test("the capability check hides passkeys only on a clear no", async () => {
  const html = await passkeysPage(pageOf("/passkeys"), "iDoris").text();
  const source = html.slice(html.indexOf("async function passkeysUsable"), html.indexOf("async function addPasskey"));
  const usable = (PublicKeyCredential: unknown, credentials: unknown = {}) => new Function(
    "window", "navigator", "PublicKeyCredential", `${source}; return passkeysUsable();`,
  )({ PublicKeyCredential }, { credentials }, PublicKeyCredential) as Promise<boolean>;
  const capabilities = (value: object) => ({ getClientCapabilities: async () => value });
  assert.equal(await usable(undefined), false);
  assert.equal(await usable({}, null), false);
  assert.equal(await usable(capabilities({ relatedOrigins: false })), false);
  assert.equal(await usable(capabilities({ relatedOrigins: true })), true);
  assert.equal(await usable(capabilities({})), true, "a missing entry means unknown");
  assert.equal(await usable({}), true, "no getClientCapabilities means unknown");
  assert.equal(await usable({ getClientCapabilities: async () => { throw new Error("x"); } }), true);
});
