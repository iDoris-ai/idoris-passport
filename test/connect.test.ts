// The connector authorization relay (/connect/*), with the worker in process, an
// in-memory SQLite database for the rate limits and a stand-in for Google's
// token endpoint. No request leaves the machine.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { URL, URLSearchParams } from "node:url";
import type { Env } from "../src/auth.ts";
import { seal } from "../src/connect.ts";
import worker from "../src/index.ts";

const BASE = "https://passport.example.com";
const APP = "http://127.0.0.1:51234";
const SECRET = "connect-test-secret-".repeat(3);
const CLIENT_SECRET = "google-client-secret-value";
const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url");

interface GoogleCall { url: string; init: RequestInit; form: Record<string, string> }

function fixture(t: TestContext, extra: Partial<Env> = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/0000_better_auth.sql", import.meta.url), "utf8"));
  t.after(() => sqlite.close());
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  // Better Auth recognizes D1 by batch, exec and prepare.
  const DB = {
    batch() { throw new Error("Unexpected batch"); },
    exec: (sql: string) => sqlite.exec(sql),
    prepare: (sql: string) => ({
      bind: (...args: (string | number)[]) => {
        const named = Object.fromEntries(args.map((value, i) => [String(i + 1), value]));
        return { first: async () => sqlite.prepare(sql).get(named) ?? null, run: async () => sqlite.prepare(sql).run(named) };
      },
    }),
  } as unknown as D1Database;
  const env: Env = {
    DB, BETTER_AUTH_URL: BASE, BETTER_AUTH_SECRET: SECRET, MAIL_FROM: "iDoris <no-reply@idoris.ai>", ENVIRONMENT: "production",
    CONNECT_GOOGLE_CLIENT_ID: "222-connect.apps.googleusercontent.com", CONNECT_GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
    GOOGLE_CLIENT_ID: "111-login.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "login-secret",
    ...extra,
  };

  const calls: GoogleCall[] = [];
  const google = {
    reply: (): Response | Promise<Response> => Response.json({
      access_token: "ya29.access", expires_in: 3599, scope: SCOPE, token_type: "Bearer", refresh_token: "1//refresh",
      id_token: "header.claims.signature", refresh_token_expires_in: 100,
    }),
  };
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init, form: Object.fromEntries(new URLSearchParams(String(init.body))) });
    return google.reply();
  });
  const logs: string[] = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    t.mock.method(console, method, (...args: unknown[]) => void logs.push(args.join(" ")));
  }

  const send = (path: string, init: RequestInit = {}, ip = "198.51.100.1") => {
    const headers = new Headers(init.headers);
    headers.set("cf-connecting-ip", ip);
    return worker.fetch(new Request(new URL(path, BASE), { ...init, headers }), env, {} as ExecutionContext);
  };
  const token = (form: Record<string, string> | [string, string][], ip?: string) => send("/connect/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString(),
  }, ip);

  const verifier = randomBytes(32).toString("base64url");
  const startParams = {
    connector: "gmail", redirect_uri: APP, state: "app state &=?", code_challenge: sha256(verifier), code_challenge_method: "S256",
  };
  /** /connect/start, as the browser sees it. */
  async function begin(params: Record<string, string> = startParams) {
    const response = await send(`/connect/start?${new URLSearchParams(params)}`);
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get("location")!);
    return { response, location, state: location.searchParams.get("state")!, cookie: response.headers.get("set-cookie")!.split(";")[0]! };
  }
  const callback = (params: Record<string, string>, cookie?: string) =>
    send(`/connect/callback?${new URLSearchParams(params)}`, cookie ? { headers: { cookie } } : {});
  /** The whole trip through Google; returns the form that redeems the ticket. */
  async function authorize() {
    const { state, cookie } = await begin();
    const response = await callback({ state, code: "4/google-code" }, cookie);
    assert.equal(response.status, 302);
    const code = new URL(response.headers.get("location")!).searchParams.get("code")!;
    return { grant_type: "authorization_code", connector: "gmail", code, code_verifier: verifier, redirect_uri: APP };
  }
  return {
    env, calls, google, logs, send, token, begin, callback, authorize, verifier, startParams,
    seconds: (n: number) => t.mock.timers.tick(n * 1000),
  };
}

function assertPrivate(response: Response) {
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("access-control-allow-origin"), null);
}

async function assertError(response: Response, status: number, error: string) {
  assertPrivate(response);
  assert.deepEqual([response.status, await response.json()], [status, { error }]);
}

async function assertPage(response: Response, status: number) {
  assertPrivate(response);
  assert.equal(response.status, status);
  assert.equal(response.headers.get("location"), null);
  assert.match(response.headers.get("content-security-policy")!, /default-src 'none'.*frame-ancestors 'none'/);
}

test("the whole flow: start, Google, callback, ticket, token, refresh", async (t) => {
  const { begin, callback, token, calls, google, logs, verifier, startParams } = fixture(t);
  const { response, location, state, cookie } = await begin();
  assertPrivate(response);
  assert.equal(location.origin + location.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  const query = Object.fromEntries(location.searchParams);
  assert.deepEqual(Object.keys(query).sort(), ["access_type", "client_id", "code_challenge", "code_challenge_method", "prompt", "redirect_uri", "response_type", "scope", "state"]);
  assert.deepEqual(
    [query.client_id, query.redirect_uri, query.scope, query.access_type, query.prompt, query.code_challenge_method, query.response_type],
    ["222-connect.apps.googleusercontent.com", `${BASE}/connect/callback`, SCOPE, "offline", "consent", "S256", "code"],
  );
  assert.notEqual(query.code_challenge, startParams.code_challenge, "Passport has its own PKCE towards Google");
  assert.ok(!Buffer.from(state, "base64url").toString().includes("app state"), "the state is encrypted");
  assert.match(response.headers.get("set-cookie")!, /^__Host-idoris-connect=[\w-]{43}; Path=\/; Max-Age=600; HttpOnly; Secure; SameSite=Lax$/);

  const back = await callback({ state, code: "4/google-code", scope: SCOPE }, `other=1; ${cookie}`);
  assertPrivate(back);
  assert.equal(back.status, 302);
  assert.match(back.headers.get("set-cookie")!, /^__Host-idoris-connect=; .*Max-Age=0/);
  const app = new URL(back.headers.get("location")!);
  assert.equal(app.origin + app.pathname, `${APP}/`);
  assert.equal(app.searchParams.get("state"), "app state &=?");
  assert.equal(calls.length, 0, "the code is not exchanged at the callback");
  const code = app.searchParams.get("code")!;
  assert.ok(!Buffer.from(code, "base64url").toString().includes("4/google-code"), "the ticket is encrypted");

  const issued = await token({ grant_type: "authorization_code", connector: "gmail", code, code_verifier: verifier, redirect_uri: APP });
  assertPrivate(issued);
  assert.equal(issued.status, 200);
  assert.deepEqual(await issued.json(), { access_token: "ya29.access", expires_in: 3599, scope: SCOPE, token_type: "Bearer", refresh_token: "1//refresh" });
  const [call] = calls;
  assert.equal(call!.url, "https://oauth2.googleapis.com/token");
  assert.equal(call!.init.redirect, "manual");
  assert.equal(sha256(call!.form.code_verifier!), query.code_challenge);
  assert.deepEqual({ ...call!.form, code_verifier: "" }, {
    grant_type: "authorization_code", code: "4/google-code", code_verifier: "", redirect_uri: `${BASE}/connect/callback`,
    client_id: "222-connect.apps.googleusercontent.com", client_secret: CLIENT_SECRET,
  });

  // Google sends no new refresh token on a refresh.
  google.reply = () => Response.json({ access_token: "ya29.next", expires_in: 3599, scope: SCOPE, token_type: "Bearer" });
  const refreshed = await token({ grant_type: "refresh_token", connector: "gmail", refresh_token: "1//refresh" });
  assert.deepEqual(await refreshed.json(), { access_token: "ya29.next", expires_in: 3599, scope: SCOPE, token_type: "Bearer" });
  assert.deepEqual(calls[1]!.form, {
    grant_type: "refresh_token", refresh_token: "1//refresh", client_id: "222-connect.apps.googleusercontent.com", client_secret: CLIENT_SECRET,
  });
  assert.deepEqual(logs, []);
});

test("the user refuses, or Google reports another error", async (t) => {
  const { begin, callback } = fixture(t);
  for (const [params, expected] of [
    [{ error: "access_denied" }, "access_denied"],
    [{ error: "admin_policy_enforced" }, "server_error"],
    [{ error: "access_denied", code: "4/x" }, "access_denied"],
    [{}, "server_error"],
  ] as const) {
    const { state, cookie } = await begin();
    const response = await callback({ state, ...params }, cookie);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), `${APP}/?${new URLSearchParams({ error: expected, state: "app state &=?" })}`);
  }
});

test("start never redirects on an invalid parameter", async (t) => {
  const { send, startParams, begin } = fixture(t);
  const bad: Record<string, string[]> = {
    connector: ["", "drive", "__proto__", "toString"],
    redirect_uri: ["", "http://127.0.0.1", "http://127.0.0.1:80", "http://127.0.0.1:1023", "http://127.0.0.1:65536", "http://127.0.0.1:05000",
      `${APP}/`, `${APP}/cb`, `${APP}?a=1`, `${APP}#x`, "https://127.0.0.1:51234", "http://localhost:51234", "http://127.0.0.2:51234",
      "http://127.0.0.1.evil.example:51234", "http://127.0.0.1:51234@evil.example", "http://user@127.0.0.1:51234", "https://evil.example"],
    state: ["", "x".repeat(257)],
    code_challenge: ["", "a".repeat(42), "a".repeat(44), `${"a".repeat(42)}=`],
    code_challenge_method: ["", "plain", "s256"],
  };
  const paths: string[] = [];
  for (const [name, values] of Object.entries(bad)) {
    for (const value of values) paths.push(`${new URLSearchParams({ ...startParams, [name]: value })}`);
    paths.push(`${new URLSearchParams(Object.entries(startParams).filter(([key]) => key !== name))}`);
    paths.push(`${new URLSearchParams(startParams)}&${name}=${encodeURIComponent(startParams[name as keyof typeof startParams])}`);
  }
  let ip = 0;
  for (const query of paths) await assertPage(await send(`/connect/start?${query}`, {}, `203.0.113.${ip++}`), 400);
  for (const redirect_uri of ["http://127.0.0.1:1024", "http://127.0.0.1:65535"]) await begin({ ...startParams, redirect_uri, state: "x".repeat(256) });
});

test("pages are in the browser's language", async (t) => {
  const { send } = fixture(t);
  for (const [language, text] of [["zh-CN", "连接请求无效"], ["th-TH", "คำขอเชื่อมต่อไม่ถูกต้อง"], ["fr", "not valid"]] as const) {
    assert.match(await (await send("/connect/start", { headers: { "accept-language": language } })).text(), new RegExp(text));
  }
});

test("callback refuses a changed, expired or foreign state and another browser", async (t) => {
  const { begin, callback, authorize, send, seconds } = fixture(t);
  const first = await begin();
  const second = await begin();
  const changed = first.state.slice(0, 20) + (first.state[20] === "A" ? "B" : "A") + first.state.slice(21);
  const ticket = (await authorize()).code;
  for (const [state, cookie] of [
    [changed, first.cookie], ["", first.cookie], ["not base64!", first.cookie], [ticket, first.cookie],
    [first.state, undefined], [first.state, second.cookie], [first.state, `${first.cookie}x`],
  ] as const) {
    await assertPage(await callback({ state, code: "4/x" }, cookie), 400);
  }
  const repeated = `/connect/callback?${new URLSearchParams({ state: first.state, code: "4/x" })}&code=4%2Fy`;
  await assertPage(await send(repeated, { headers: { cookie: first.cookie } }), 400);
  seconds(599);
  assert.equal((await callback({ state: first.state, code: "4/x" }, first.cookie)).status, 302);
  seconds(1);
  await assertPage(await callback({ state: first.state, code: "4/x" }, first.cookie), 400);
});

test("a ticket needs the same PKCE verifier, redirect_uri and connector, unchanged and in time", async (t) => {
  const { authorize, begin, token, calls, seconds } = fixture(t);
  const grant = await authorize();
  const { state } = await begin();
  const changed = grant.code.slice(0, 20) + (grant.code[20] === "A" ? "B" : "A") + grant.code.slice(21);
  const other = await seal(SECRET, "ticket", { connector: "drive", redirectUri: APP, challenge: sha256(grant.code_verifier), verifier: "v", code: "c" }, 300);
  const foreign = await seal(`${SECRET}x`, "ticket", { connector: "gmail", redirectUri: APP, challenge: sha256(grant.code_verifier), verifier: "v", code: "c" }, 300);
  for (const form of [
    { ...grant, code_verifier: `${grant.code_verifier}x` },
    { ...grant, redirect_uri: "http://127.0.0.1:51235" },
    { ...grant, code: changed },
    { ...grant, code: state },
    { ...grant, code: other },
    { ...grant, code: foreign },
    { ...grant, code: "4/google-code" },
  ]) {
    await assertError(await token(form), 400, "invalid_grant");
  }
  await assertError(await token({ ...grant, connector: "drive" }), 400, "invalid_target");
  seconds(300);
  await assertError(await token(grant), 400, "invalid_grant");
  assert.equal(calls.length, 0, "Google is not asked");
});

test("a verifier outside RFC 7636 is refused even when it matches the challenge", async (t) => {
  const { token, calls } = fixture(t);
  for (const code_verifier of ["abc", "a".repeat(42), "a".repeat(129), `${"a".repeat(42)}!`]) {
    const code = await seal(SECRET, "ticket", { connector: "gmail", redirectUri: APP, challenge: sha256(code_verifier), verifier: "v", code: "c" }, 300);
    await assertError(await token({ grant_type: "authorization_code", connector: "gmail", code, code_verifier, redirect_uri: APP }), 400, "invalid_grant");
  }
  assert.equal(calls.length, 0);
});

test("a replayed ticket is stopped by Google's one-time code", async (t) => {
  const { authorize, token, google } = fixture(t);
  const grant = await authorize();
  assert.equal((await token(grant)).status, 200);
  google.reply = () => Response.json({ error: "invalid_grant", error_description: "Code was already redeemed." }, { status: 400 });
  await assertError(await token(grant), 400, "invalid_grant");
});

test("only Google refusing the grant is invalid_grant; anything else is temporary", async (t) => {
  const { token, google, logs } = fixture(t);
  const refresh = () => token({ grant_type: "refresh_token", connector: "gmail", refresh_token: "1//refresh-token-value" });
  for (const [status, error] of [[400, "invalid_grant"], [401, "unauthorized_client"]] as const) {
    google.reply = () => Response.json({ error, error_description: "private detail" }, { status });
    await assertError(await refresh(), 400, "invalid_grant");
  }
  for (const reply of [
    () => Response.json({ error: "invalid_client" }, { status: 401 }),
    () => Response.json({ error: "invalid_grant" }, { status: 500 }),
    () => Response.json({ error: "invalid_grant" }, { status: 429 }),
    () => Response.json({ error: "internal_failure" }, { status: 503 }),
    () => Response.json({ error: "1//refresh-token-value" }, { status: 400 }),
    () => new Response("<html>bad gateway</html>", { status: 502 }),
    () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example" } }),
    () => Response.json(null),
    () => Response.json({ token_type: "Bearer" }),
    () => Promise.reject(new TypeError("network failure")),
    () => Promise.reject(new DOMException("timed out", "TimeoutError")),
  ]) {
    google.reply = reply;
    await assertError(await refresh(), 502, "temporarily_unavailable");
  }
  assert.ok(logs.length > 0);
  assert.doesNotMatch(logs.join("\n"), /refresh-token-value|private detail|google-client-secret/);
});

test("a database failure is temporary, and its message stays out of the log", async (t) => {
  const { env, token, send, startParams, logs } = fixture(t);
  env.DB = { prepare: () => { throw new Error("D1 failed near 1//refresh-token-value"); } } as unknown as D1Database;
  await assertError(await token({ grant_type: "refresh_token", connector: "gmail", refresh_token: "1//refresh-token-value" }), 502, "temporarily_unavailable");
  await assertPage(await send(`/connect/start?${new URLSearchParams(startParams)}`), 502);
  assert.doesNotMatch(logs.join("\n"), /refresh-token-value/);
});

test("malformed token requests", async (t) => {
  const { token, send, calls } = fixture(t);
  const refresh = { grant_type: "refresh_token", connector: "gmail", refresh_token: "r" };
  const malformed: (Record<string, string> | [string, string][])[] = [
    {}, { ...refresh, grant_type: "client_credentials" }, { ...refresh, refresh_token: "" },
    { grant_type: "refresh_token", refresh_token: "r" },
    { grant_type: "authorization_code", connector: "gmail", code: "c", redirect_uri: APP },
    [...Object.entries(refresh), ["refresh_token", "again"]],
  ];
  for (const form of malformed) {
    await assertError(await token(form), 400, "invalid_request");
  }
  await assertError(await token({ ...refresh, connector: "drive" }), 400, "invalid_target");
  await assertError(await send("/connect/token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(refresh) }), 400, "invalid_request");
  assert.equal(calls.length, 0);
  assert.equal((await send("/connect/token")).status, 404);
  assert.equal((await send("/connect/start", { method: "POST" })).status, 404);
  assert.equal((await send("/connect/other")).status, 404);
});

test("rate limits per IP address, wide enough for an office refreshing at once", async (t) => {
  const { token, send, seconds } = fixture(t);
  const refresh = { grant_type: "refresh_token", connector: "gmail", refresh_token: "r" };
  for (let i = 0; i < 600; i++) assert.equal((await token(refresh)).status, 200);
  const limited = await token(refresh);
  assert.equal(limited.headers.get("retry-after"), "60");
  await assertError(limited, 429, "slow_down");
  assert.equal((await token(refresh, "198.51.100.2")).status, 200, "another address is not affected");
  for (const path of ["/connect/start", "/connect/callback"]) {
    for (let i = 0; i < 200; i++) assert.equal((await send(path)).status, 400);
    const page = await send(path);
    assert.equal(page.headers.get("retry-after"), "60");
    await assertPage(page, 429);
  }
  seconds(60);
  assert.equal((await token(refresh)).status, 200);
});

const paths = [["/connect/start", "GET"], ["/connect/callback", "GET"], ["/connect/token", "POST"], ["/connect/other", "GET"]] as const;

test("off: /connect/* is 404", async (t) => {
  for (const off of [undefined, ""]) {
    await t.test(`variables ${off === "" ? "empty" : "unset"}`, async (t) => {
      const { send, startParams, calls } = fixture(t, { CONNECT_GOOGLE_CLIENT_ID: off, CONNECT_GOOGLE_CLIENT_SECRET: off });
      for (const [path, method] of paths) assert.equal((await send(path, { method })).status, 404);
      assert.equal((await send(`/connect/start?${new URLSearchParams(startParams)}`)).status, 404);
      assert.equal((await send("/sign-in")).status, 200);
      assert.equal(calls.length, 0);
    });
  }
});

test("set up wrong: /connect/* is 503 and sign-in still works", async (t) => {
  const cases: [string, Partial<Env>][] = [
    ["only the id", { CONNECT_GOOGLE_CLIENT_SECRET: undefined }],
    ["only the secret", { CONNECT_GOOGLE_CLIENT_ID: undefined }],
    ["the sign-in Google project", { CONNECT_GOOGLE_CLIENT_ID: "111-connect.apps.googleusercontent.com" }],
    ["a short Passport secret", { BETTER_AUTH_SECRET: "short" }],
  ];
  for (const [name, extra] of cases) {
    await t.test(name, async (t) => {
      const { send, token, startParams, calls, env } = fixture(t, extra);
      for (const [path, method] of paths) assert.equal((await send(path, { method })).status, 503, path);
      await assertPage(await send(`/connect/start?${new URLSearchParams(startParams)}`), 503);
      await assertError(await token({ grant_type: "refresh_token", connector: "gmail", refresh_token: "r" }), 503, "temporarily_unavailable");
      assert.equal(calls.length, 0);
      if (env.BETTER_AUTH_SECRET === SECRET) assert.equal((await send("/sign-in")).status, 200);
    });
  }
});

test("sign-in settings do not affect the relay", async (t) => {
  // createAuth refuses to start with both switches on.
  const { begin, send } = fixture(t, { AIRACCOUNT: "on", PASSKEY_SIGN_IN: "on", GOOGLE_CLIENT_ID: undefined });
  await assert.rejects(async () => send("/sign-in"), /cannot both be on/);
  await begin();
});

test("no code, ticket, verifier, token or secret is logged over a whole flow", async (t) => {
  const { authorize, token, google, logs, verifier } = fixture(t);
  const grant = await authorize();
  google.reply = () => Response.json({ error: "backend_error", error_description: "4/google-code" }, { status: 500 });
  await token(grant);
  const logged = logs.join("\n");
  for (const secret of [grant.code, verifier, "4/google-code", "google-client-secret", SECRET]) assert.ok(!logged.includes(secret));
});
