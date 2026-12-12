// Exercise failure paths without changing the running Wrangler database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { URL } from "node:url";
import { createAuth, type Env } from "../src/auth.ts";
import { communities } from "../src/communities.ts";
import worker from "../src/index.ts";
import { approve, listedSites, validCallback, type Application, type Auth } from "../src/community-applications.ts";

const origin = "https://passport.aastar.io";
const user = { id: "owner", email: "owner@example.com", emailVerified: true };

function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of ["0000_better_auth", "0001_airaccount", "0002_community_application"]) {
    sqlite.exec(readFileSync(new URL("../migrations/" + file + ".sql", import.meta.url), "utf8"));
  }
  sqlite.exec("INSERT INTO user VALUES ('owner','Owner','owner@example.com',1,NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)");
  // Use Better Auth's D1 dialect on the same in-memory DB as the store.
  // Kysely uses anonymous placeholders, the store uses numbered ones.
  const DB = {
    batch() { throw new Error("Unexpected batch"); },
    exec: (sql: string) => sqlite.exec(sql),
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql);
      let named: Record<string, SQLInputValue> = {};
      let params: SQLInputValue[] = [];
      return {
        bind(...args: SQLInputValue[]) {
          if (sql.includes("?1")) named = Object.fromEntries(args.map((v, i) => [String(i + 1), v]));
          else params = args;
          return this;
        },
        first(column?: string) {
          const row = stmt.get(named, ...params);
          return (column ? row?.[column] : row) ?? null;
        },
        run: () => ({ meta: stmt.run(named, ...params) }),
        all: () => ({
          results: stmt.all(named, ...params),
          meta: sqlite.prepare("SELECT changes() AS changes, last_insert_rowid() AS last_row_id").get(),
        }),
      };
    },
  } as unknown as D1Database;
  const env = { DB, BETTER_AUTH_URL: origin, ENVIRONMENT: "production", AIRACCOUNT: "on" } as Env;
  const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
  return { sqlite, env, auth };
}

test("missing admins hide review and failed mail does not roll back a submission", async (t) => {
  const { sqlite, env, auth } = fixture();
  t.after(() => sqlite.close());
  const warn = t.mock.method(console, "warn", () => {});
  const error = t.mock.method(console, "error", () => {});
  const request = new Request(origin + "/apply", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({
      communityName: "Garden", description: "A community for gardeners.", websiteUrl: "https://garden.example",
      redirectUris: ["https://garden.example/auth"], agree: true,
    }),
  });
  assert.match(await (await communities(new Request(origin + "/admin/communities"), env, auth)).text(), /not an admin account/);
  assert.equal((await communities(request, env, auth)).status, 201);
  assert.equal(sqlite.prepare("SELECT status FROM communityApplication").get()?.status, "pending");
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(error.mock.callCount(), 1);
});

test("listedSites puts localized Cos72 first and limits active public approvals to the newest 50", async (t) => {
  const { sqlite, env } = fixture();
  t.after(() => sqlite.close());
  sqlite.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 54) " +
    "INSERT INTO oauthClient (id, clientId, redirectUris, disabled) SELECT i,i,'[]',i=52 FROM n");
  sqlite.exec("INSERT INTO communityApplication SELECT id,'owner','owner@example.com','Site '||id,'description'," +
    "'https://garden.example','garden.example','[]',NULL,id!='53',CASE WHEN id='54' THEN 'pending' ELSE 'approved' END," +
    "NULL,NULL,CAST(id AS INTEGER),clientId,NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP FROM oauthClient");
  const sites = await listedSites(env, "zh");
  assert.equal(sites[0].demo, true);
  assert.equal(sites[0].name, "Cos72 社区站（演示）");
  assert.equal(sites[0].url, "https://cos72.aastar.io");
  assert.notEqual((await listedSites(env, "en"))[0].description, sites[0].description);
  assert.deepEqual(sites.slice(1).map((s) => s.name), Array.from({ length: 50 }, (_, i) => "Site " + (51 - i)));
});

const callback = "https://login.garden.example/cb/?tenant=north&lang=en";
const application = {
  communityName: "Garden", description: "A community for gardeners.", websiteUrl: "https://garden.example",
  redirectUris: [callback, "https://garden.example/other"], agree: true, listPublicly: false,
};
const admin = "/admin/communities";

function reviewFixture(t: TestContext) {
  const { sqlite, env } = fixture();
  t.after(() => sqlite.close());
  Object.assign(env, {
    ADMIN_EMAILS: "admin@example.com", BETTER_AUTH_SECRET: crypto.randomUUID(),
    MAIL_FROM: "test@example.com", RESEND_API_KEY: "mock", ENVIRONMENT: "local",
  });
  const mail: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    mail.push(JSON.parse(String(init.body)).text);
    return Response.json({});
  });

  // Use the same SQLite database for Better Auth's real adapter and the
  // application's D1 queries. Stub only the session for application routes.
  function issuer(AIRACCOUNT: string) {
    return createAuth({ ...env, AIRACCOUNT });
  }
  const auth = issuer("on");
  const reviewer = { ...user, id: "reviewer", email: env.ADMIN_EMAILS! };
  function request(path: string, body?: unknown, actor: typeof user | null = reviewer, source = origin) {
    const req = new Request(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { Origin: source, "Content-Type": "application/json", "Accept-Language": "zh" },
      body: JSON.stringify(body),
    });
    return communities(req, env, {
      $context: auth.$context, api: { getSession: async () => actor && { user: actor } },
    } as unknown as Auth);
  }
  async function apply(websiteUrl = application.websiteUrl) {
    const response = await request("/apply", { ...application, websiteUrl }, user);
    assert.equal(response.status, 201);
    return (await response.json() as { id: string }).id;
  }
  const read = () => sqlite.prepare("SELECT * FROM communityApplication").get() as unknown as Application;
  const ageClaim = () => sqlite.prepare("UPDATE communityApplication SET provisioningAt = ?")
    .run(new Date(Date.now() - 121_000).toISOString());
  return { sqlite, env, auth, issuer, request, mail, apply, read, ageClaim };
}

test("interrupted provisioning rejects early retries and recovers once after two minutes", async (t) => {
  const { auth, request, apply, read, ageClaim, sqlite } = reviewFixture(t);
  const id = await apply();
  const path = admin + "/" + id + "/approve";
  const fail = t.mock.method((await auth.$context).adapter, "create", () => { throw new Error("interrupted"); });
  t.mock.method(console, "error", () => {});
  assert.equal((await request(path, {})).status, 500);
  fail.mock.restore();
  assert.ok(read().provisioningAt);
  sqlite.prepare("UPDATE communityApplication SET provisioningAt = ?").run(new Date(Date.now() - 110_000).toISOString());
  const claim = read();
  assert.equal(claim.status, "provisioning");
  assert.match(claim.clientId!, /^community-garden-[a-f0-9]{8}$/);
  assert.equal(claim.reviewedBy, null);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM oauthClient").get()?.n, 0);
  assert.doesNotMatch(await (await request(admin)).text(), /重试开通/);
  assert.doesNotMatch(await (await request("/apply", undefined, user)).text(), /client_id=|value="withdraw"/);
  assert.equal((await request(path, {})).status, 409);
  assert.equal((await request("/apply/" + id + "/withdraw", {}, user)).status, 409);
  assert.equal(read().provisioningAt, claim.provisioningAt);
  ageClaim();
  assert.match(await (await request(admin)).text(), /重试开通/);
  const race = await Promise.all([request(path, {}), request(path, {})]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  assert.equal(read().status, "approved");
  assert.equal(read().clientId, claim.clientId);
  assert.deepEqual(sqlite.prepare("SELECT clientId FROM oauthClient").all().map((c) => c.clientId), [claim.clientId]);
});

test("retry verifies the existing client and a stale worker cannot finish approval", async (t) => {
  const { auth, env, apply, sqlite, read, ageClaim } = reviewFixture(t);
  await apply();
  // Interrupt after the adapter's INSERT and before the final status change.
  sqlite.exec("CREATE TRIGGER interrupt BEFORE UPDATE OF status ON communityApplication " +
    "WHEN NEW.status='approved' BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  await assert.rejects(approve(env, auth, read(), "first"), /interrupted/);
  sqlite.exec("DROP TRIGGER interrupt");
  const client = sqlite.prepare("SELECT * FROM oauthClient").get()!;
  assert.equal(read().status, "provisioning");
  assert.equal(client.clientId, read().clientId);
  sqlite.exec("UPDATE oauthClient SET requirePKCE = 0");
  ageClaim();
  await assert.rejects(approve(env, auth, read(), "second"), /does not match/);
  assert.equal(read().status, "provisioning");
  sqlite.exec("UPDATE oauthClient SET requirePKCE = 1");
  ageClaim();
  const adapter = (await auth.$context).adapter;
  const create = t.mock.method(adapter, "create");
  const find = t.mock.method(adapter, "findOne", async () => {
    find.mock.restore();
    // A different claimant has taken over but not yet finished.
    ageClaim();
    return adapter.findOne({ model: "oauthClient", where: [{ field: "clientId", value: String(client.clientId) }] });
  });
  assert.equal(await approve(env, auth, read(), "stale"), null);
  assert.equal(read().status, "provisioning");
  assert.equal(await approve(env, auth, read(), "winner"), client.clientId);
  assert.equal(read().reviewedBy, "winner");
  assert.equal(read().status, "approved");
  assert.equal(create.mock.callCount(), 0);
  assert.deepEqual(sqlite.prepare("SELECT * FROM oauthClient").all(), [client]);
});

function oauth(auth: Auth, path: string, cookie = "", body?: object) {
  const form = body instanceof URLSearchParams;
  return auth.handler(new Request(origin + "/api/auth/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Origin: origin, Cookie: cookie, "cf-connecting-ip": "192.0.2.15",
      "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json",
    },
    body: form ? body.toString() : JSON.stringify(body),
  }));
}

async function signIn(auth: Auth, mail: string[], email: string) {
  const sent = await oauth(auth, "email-otp/send-verification-otp", "", { email, type: "sign-in" });
  assert.equal(sent.status, 200);
  const otp = mail.at(-1)?.match(/\b\d{6}\b/)?.[0];
  assert.ok(otp);
  const login = await oauth(auth, "sign-in/email-otp", "", { email, otp });
  assert.equal(login.status, 200);
  const cookie = (login.headers as unknown as { getSetCookie(): string[] }).getSetCookie().map((line) => line.split(";")[0]).join("; ");
  assert.ok(cookie);
  return cookie;
}

test("homepage verifies active community and first-party clients and ignores forged callbacks", async (t) => {
  const { env, apply, request, read, sqlite, auth } = reviewFixture(t);
  async function home(client_id: string) {
    const params = new URLSearchParams({ client_id, site: "https://untrusted.example", callback: "https://forged.example/cb" });
    const response = await worker.fetch(new Request(origin + "/?" + params, {
      headers: { "Accept-Language": "zh" },
    }), env, {} as ExecutionContext);
    const html = await response.text();
    assert.doesNotMatch(html, /forged\.example/);
    return html;
  }
  async function unverified(id: string) {
    const html = await home(id);
    assert.match(html, /id="verification"[^>]*>未核验，请确认 client_id 来自审核通过邮件/);
    assert.match(html, /id="step-tab-2"[^>]*aria-selected="false"/);
    assert.match(html, /data-step-panel\]"\)\], undefined,\s*0\);/);
    assert.match(html, /value="https:\/\/untrusted\.example"/);
    assert.doesNotMatch(html, /login\.garden\.example/);
  }
  await unverified("abc");
  const path = admin + "/" + await apply();
  assert.equal((await request(path + "/approve", {})).status, 200);
  const clientId = read().clientId!;
  const html = await home(clientId);
  assert.match(html, /class="badge">已核验/);
  assert.match(html, /id="step-tab-2"[^>]*aria-selected="true"/);
  assert.match(html, /data-step-panel\]"\)\], undefined,\s*1\);/);
  assert.doesNotMatch(html, /untrusted\.example/);
  assert.ok(html.includes('value="' + application.websiteUrl + '"'));
  assert.ok(html.includes(callback.replace("&", "&amp;")));
  sqlite.exec("UPDATE communityApplication SET status='provisioning'");
  await unverified(clientId);
  sqlite.exec("UPDATE communityApplication SET status='approved'");
  assert.equal((await request(path + "/disable", {})).status, 200);
  await unverified(clientId);

  const demo = "airaccount-demo-web";
  const redirect_uri = "https://demo.aastar.io/api/auth/callback/airaccount";
  await oauth(auth, "oauth2/authorize?" + new URLSearchParams({
    client_id: demo, redirect_uri, response_type: "code", scope: "openid wallet", state: "demo",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256",
  }));
  const firstParty = await home(demo);
  assert.match(firstParty, /class="badge">已核验/);
  assert.match(firstParty, /value="https:\/\/demo\.aastar\.io"/);
  assert.ok(firstParty.includes(redirect_uri));
  assert.doesNotMatch(firstParty, /untrusted\.example/);
});

test("public-client hides the applicant email from another ordinary account", async (t) => {
  const { apply, request, auth, sqlite, read, mail } = reviewFixture(t);
  const id = await apply();
  assert.equal((await request(admin + "/" + id + "/approve", {})).status, 200);
  assert.equal(sqlite.prepare("SELECT contacts FROM oauthClient").get()?.contacts, null);
  const cookie = await signIn(auth, mail, "visitor@example.com");
  const result = await oauth(auth, "oauth2/public-client?client_id=" + read().clientId, cookie);
  assert.equal(result.status, 200);
  const info = await result.json() as Record<string, unknown>;
  assert.equal(info.client_name, application.communityName);
  assert.ok(!JSON.stringify(info).includes(user.email));
});

function pkce(client_id: string, cookie: string) {
  const query = new URLSearchParams({
    client_id, redirect_uri: callback, response_type: "code", scope: "openid wallet", state: "garden",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256",
  });
  async function redirect(res: Response) {
    const url = res.headers.get("location") ?? (await res.json() as { url: string }).url;
    assert.ok(url, String(res.status));
    return new URL(url, origin);
  }
  const authorize = async (instance: Auth) => redirect(await oauth(instance, "oauth2/authorize?" + query, cookie));
  async function consentCode(auth: Auth) {
    const consent = await authorize(auth);
    assert.equal(consent.pathname, "/consent");
    const returned = await redirect(await oauth(auth, "oauth2/consent", cookie, {
      accept: true, oauth_query: consent.search.slice(1),
    }));
    const code = returned.searchParams.get("code");
    assert.ok(code);
    return code;
  }
  function exchange(instance: Auth, value: string) {
    return oauth(instance, "oauth2/token", "", new URLSearchParams({
      grant_type: "authorization_code", client_id, code: value, redirect_uri: callback,
      code_verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
    }));
  }
  return { authorize, consentCode, exchange };
}

test("provisioned client rejects authorize and token until approval completes", async (t) => {
  const { apply, auth, env, read, mail, sqlite, ageClaim } = reviewFixture(t);
  await apply();
  sqlite.exec("CREATE TRIGGER interrupt BEFORE UPDATE OF status ON communityApplication " +
    "WHEN NEW.status='approved' BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  await assert.rejects(approve(env, auth, read(), "first"), /interrupted/);
  sqlite.exec("DROP TRIGGER interrupt");
  const clientId = read().clientId!;
  assert.equal(read().status, "provisioning");
  assert.equal(sqlite.prepare("SELECT disabled FROM oauthClient WHERE clientId=?").get(clientId)?.disabled, 0);
  const { authorize, consentCode, exchange } = pkce(clientId, await signIn(auth, mail, "member@example.com"));
  assert.equal((await authorize(auth)).searchParams.get("error"), "invalid_client");
  const denied = await exchange(auth, "unused-code");
  assert.equal(denied.status, 400);
  assert.equal((await denied.json() as { error: string }).error, "invalid_client");
  ageClaim();
  assert.equal(await approve(env, auth, read(), "second"), clientId);
  assert.equal((await exchange(auth, await consentCode(auth))).status, 200);
  // A real, unused code must also fail if the matching approval disappears.
  const fresh = (await authorize(auth)).searchParams.get("code");
  assert.ok(fresh);
  sqlite.exec("DELETE FROM communityApplication");
  const orphan = await exchange(auth, fresh);
  assert.equal(orphan.status, 400);
  assert.equal((await orphan.json() as { error: string }).error, "invalid_client");
});

test("AIRACCOUNT off rejects authorization and PKCE exchange on the same database", async (t) => {
  const { apply, auth, issuer, request, read, mail } = reviewFixture(t);
  const path = admin + "/" + await apply();
  assert.equal((await request(path + "/approve", {})).status, 200);
  const { authorize, consentCode, exchange } = pkce(read().clientId!, await signIn(auth, mail, "member@example.com"));
  assert.equal((await exchange(auth, await consentCode(auth))).status, 200);
  const fresh = (await authorize(auth)).searchParams.get("code");
  assert.ok(fresh);
  const off = issuer("off");
  assert.equal((await authorize(off)).searchParams.get("error"), "invalid_client");
  const denied = await exchange(off, fresh);
  assert.equal(denied.status, 400);
  assert.equal((await denied.json() as { error: string }).error, "invalid_client");
  assert.equal((await request(path + "/disable", {})).status, 200);
  assert.equal((await authorize(auth)).searchParams.get("error"), "client_disabled");
});

test("only the verified owner can withdraw a pending application with same-origin POST", async (t) => {
  const { request, apply, read } = reviewFixture(t);
  const id = await apply();
  const path = "/apply/" + id + "/withdraw";
  assert.match(await (await request("/apply", undefined, user)).text(), /value="withdraw"/);
  assert.equal((await request(path, undefined, user)).status, 404);
  assert.equal((await request(path, {}, null)).status, 401);
  assert.equal((await request(path, {}, { ...user, emailVerified: false })).status, 403);
  assert.equal((await request(path, {}, user, "https://other.example")).status, 403);
  assert.equal((await request(path, {}, { ...user, id: "other" })).status, 409);
  assert.equal(read().status, "pending");
  assert.equal((await request(path, {}, user)).status, 200);
  assert.equal(read().status, "withdrawn");
  assert.equal((await request(path, {}, user)).status, 409);
  assert.equal((await request(admin + "/" + id + "/approve", {})).status, 409);
  assert.match(await (await request("/apply", undefined, user)).text(), /已撤回/);
});

test("one open application per normalized website host across users", async (t) => {
  const { request, read, sqlite } = reviewFixture(t);
  const other = { ...user, id: "other", email: "other@example.com" };
  sqlite.exec("INSERT INTO user VALUES ('other','Other','other@example.com',1,NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)");
  const variant = { ...application, websiteUrl: "https://WWW.Garden.Example:8443/other" };
  const race = await Promise.all([request("/apply", variant, user), request("/apply", application, other)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 429]);
  assert.match(await race.find((r) => !r.ok)!.text(), /这个网站已有/);
  assert.equal(read().websiteHost, "garden.example");
  sqlite.exec("UPDATE communityApplication SET status='provisioning'");
  assert.equal((await request("/apply", application, other)).status, 429);
  sqlite.exec("UPDATE communityApplication SET status='approved'");
  assert.equal((await request("/apply", variant, user)).status, 201);
});

test("open quota counts use the covering userId and status index", (t) => {
  const { sqlite } = fixture();
  t.after(() => sqlite.close());
  const plan = sqlite.prepare("EXPLAIN QUERY PLAN SELECT count(*) FROM communityApplication " +
    "WHERE userId = ? AND status IN ('pending', 'provisioning')").all(user.id);
  assert.ok(plan.some((row) => /COVERING INDEX communityApplication_user_status .*userId=\? AND status=\?/.test(String(row.detail))));
});

test("provisioning counts toward both caps and expired pending only frees global capacity", async (t) => {
  const { apply, request, sqlite } = reviewFixture(t);
  const id = await apply("https://old.example");
  sqlite.exec("UPDATE communityApplication SET status='provisioning', clientId='community-old', " +
    "provisioningAt='2020-01-01', createdAt='2020-01-01'");
  const expired = await apply("https://expired.example");
  await apply("https://pending.example");
  sqlite.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 197) " +
    "INSERT INTO communityApplication (id,userId,contactEmail,communityName,description,websiteUrl,websiteHost,redirectUris,listPublicly,status,createdAt,updatedAt) " +
    "SELECT 'cap-'||i,'owner','owner@example.com','Extra','Test','https://'||i||'.example.org',i||'.example.org','[]',0,'pending',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP FROM n");
  const visitor = { ...user, id: "visitor", email: "visitor@example.com" };
  sqlite.exec("INSERT INTO user SELECT 'visitor','Visitor','visitor@example.com',1,NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP");
  assert.equal((await request("/apply", application, visitor)).status, 429);
  const age = sqlite.prepare("UPDATE communityApplication SET createdAt = ? WHERE id = ?");
  age.run(new Date(Date.now() - 29 * 86_400_000).toISOString(), expired);
  assert.equal((await request("/apply", application, visitor)).status, 429);
  age.run(new Date(Date.now() - 31 * 86_400_000).toISOString(), expired);
  assert.match(await (await request(admin)).text(), /已过期/);
  assert.equal((await request("/apply", application, visitor)).status, 201);
  sqlite.exec("DELETE FROM communityApplication WHERE id LIKE 'cap-%'");
  assert.match(await (await request("/apply", undefined, user)).text(), /已过期/);
  const extra = { ...application, websiteUrl: "https://extra.example" };
  assert.equal((await request("/apply", extra, user)).status, 429);
  assert.equal((await request(admin + "/" + expired + "/approve", {})).status, 200);
  assert.equal((await request("/apply", extra, user)).status, 201);
  assert.equal(sqlite.prepare("SELECT status FROM communityApplication WHERE id = ?").get(id)?.status, "provisioning");
});

test("review lists the oldest 100 open and latest 50 closed applications, owners see 3 open plus 20 closed", async (t) => {
  const { request, sqlite } = reviewFixture(t);
  sqlite.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 170) " +
    "INSERT INTO communityApplication (id,userId,contactEmail,communityName,description,websiteUrl,websiteHost,redirectUris,listPublicly,status,createdAt,updatedAt) " +
    "SELECT i,'owner','owner@example.com','Garden '||i,'description','https://'||i||'.example',i||'.example','[]',0," +
    "CASE WHEN i>110 THEN 'withdrawn' WHEN i%2=0 THEN 'pending' ELSE 'provisioning' END," +
    "strftime('%Y-%m-%dT%H:%M:%fZ',i,'unixepoch'),CURRENT_TIMESTAMP FROM n");
  const names = (html: string) => [...html.matchAll(/<h3>Garden (\d+) ·/g)].map((m) => Number(m[1]));
  const recent = (n: number) => Array.from({ length: n }, (_, i) => 170 - i);
  assert.deepEqual(names(await (await request(admin)).text()), [
    ...Array.from({ length: 100 }, (_, i) => i + 1), ...recent(50),
  ]);
  const mine = await (await request("/apply", undefined, user)).text();
  assert.deepEqual(names(mine), [110, 109, 108, ...recent(20)]);
  assert.match(mine, /未结申请[\s\S]*value="withdraw"[\s\S]*历史申请/);
});

test("admin exact search finds an old approval by client or application ID", async (t) => {
  const { request, sqlite, apply, read } = reviewFixture(t);
  const id = await apply();
  assert.equal((await request(admin + "/" + id + "/approve", {})).status, 200);
  const clientId = read().clientId!;
  sqlite.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 51) " +
    "INSERT INTO communityApplication (id,userId,contactEmail,communityName,description,websiteUrl,websiteHost,redirectUris,listPublicly,status,createdAt,updatedAt) " +
    "SELECT i,'owner','owner@example.com','Other','Test','https://x.example','x.example','[]',0,'withdrawn','2099-01-01',CURRENT_TIMESTAMP FROM n");
  const page = await (await request(admin)).text();
  assert.doesNotMatch(page, /value="disable"/);
  const script = page.slice(page.indexOf('document.querySelectorAll("form")'), page.indexOf("</script>"));
  let destination = "";
  let submit!: (event: { preventDefault(): void }) => Promise<void>;
  const search = {
    getAttribute: () => "get", elements: { namedItem: () => ({ value: clientId }) },
    addEventListener(_event: string, handler: typeof submit) { submit = handler; },
  };
  new Function("document", "window", script)({ querySelectorAll: () => [search] },
    { location: { assign(url: string) { destination = url; } } });
  await submit({ preventDefault() {} });
  assert.equal(destination, admin + "?q=" + clientId);
  for (const key of [id, clientId]) {
    const html = await (await request(admin + "?q=" + key)).text();
    assert.match(html, /<form method="get">.*name="q"/);
    assert.match(html, /value="disable"/);
    assert.doesNotMatch(html, /<h3>Other/);
    assert.doesNotMatch(await (await request(admin + "?q=" + key.slice(1))).text(), /<article>/);
    const denied = await (await request(admin + "?q=" + key, undefined, user)).text();
    assert.match(denied, /not an admin account|不是管理员账号/);
    assert.doesNotMatch(denied, /<article>|value="disable"/);
  }
});

test("approval mail and owner link use the first callback, custom paths only show a hint", async (t) => {
  const { request, apply, read, mail } = reviewFixture(t);
  const id = await apply();
  assert.equal((await request(admin + "/" + id + "/approve", {})).status, 200);
  const link = "/?" + new URLSearchParams({ client_id: read().clientId!, site: application.websiteUrl, callback }) + "#steps";
  assert.ok(mail.at(-1)?.includes(origin + link));
  const html = await (await request("/apply", undefined, user)).text();
  assert.ok(html.includes('href="' + link.replaceAll("&", "&amp;") + '"'));
  assert.match(html, /其他框架可忽略/);
  const code = html.slice(html.indexOf("const callbacks ="), html.indexOf('document.querySelectorAll("form")'));
  const hint = { hidden: true };
  const input = { value: "", addEventListener(_event: string, fn: () => void) { this.update = fn; }, update() {} };
  new Function("document", code)({ querySelector: (s: string) => s === "#callback-hint" ? hint : input });
  input.value = application.redirectUris.join("\n");
  input.update();
  assert.equal(hint.hidden, false);
  input.value = "https://garden.example/api/auth/callback/airaccount?tenant=north";
  input.update();
  assert.equal(hint.hidden, false);
  input.value = "https://garden.example/api/auth/callback/airaccount";
  input.update();
  assert.equal(hint.hidden, true);
});

test("callbacks reject reserved OAuth response parameters and allow business parameters", async (t) => {
  const { env, request } = reviewFixture(t);
  for (const key of ["code", "state", "iss", "error", "error_description", "error_uri", "%63ode"]) {
    const redirectUris = [callback, "https://garden.example/cb?tenant=1&" + key + "="];
    assert.equal((await request("/apply", { ...application, redirectUris }, user)).status, 400, key);
  }
  assert.ok(validCallback(callback, env));
});
