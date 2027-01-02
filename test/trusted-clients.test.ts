import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AIRACCOUNT_DEMO_CLIENT_ID,
  AIRACCOUNT_DEMO_REDIRECT_URI,
  COMMUNITY_TOWN_CLIENT_ID,
  PILOTHOUSE_CLIENT_ID,
  PILOTHOUSE_CLOUD_CONSOLE_CLIENT_ID,
  PILOTHOUSE_CLOUD_CONSOLE_POST_LOGOUT_REDIRECT_URI,
  PILOTHOUSE_CLOUD_CONSOLE_REDIRECT_URI,
  PILOTHOUSE_MY_POST_LOGOUT_REDIRECT_URI,
  PILOTHOUSE_MY_REDIRECT_URI,
  createFirstPartyClientDiscovery,
  resolveAirAccountDemoRedirectUris,
  resolveCommunityTownRedirectUris,
  resolveFirstPartyClients,
  resolvePilothouseCloudConsoleRedirectUris,
} from "../src/trusted-clients.ts";

const ids = (env: Parameters<typeof resolveFirstPartyClients>[0]) => resolveFirstPartyClients(env).map((c) => c.spec.clientId);

test("the AirAccount demo client exists only when AIRACCOUNT is exactly on", () => {
  for (const AIRACCOUNT of [undefined, "", "off", "ON", "true", " on"]) {
    assert.ok(!ids({ AIRACCOUNT }).includes(AIRACCOUNT_DEMO_CLIENT_ID), `AIRACCOUNT=${AIRACCOUNT}`);
  }
  assert.ok(ids({ AIRACCOUNT: "on" }).includes(AIRACCOUNT_DEMO_CLIENT_ID));
  assert.ok(ids({}).includes(COMMUNITY_TOWN_CLIENT_ID));
  assert.ok(ids({}).includes(PILOTHOUSE_CLOUD_CONSOLE_CLIENT_ID));
});

test("the demo client asks for openid and wallet and defaults to the Better Auth callback", () => {
  const demo = resolveFirstPartyClients({ AIRACCOUNT: "on" }).find((c) => c.spec.clientId === AIRACCOUNT_DEMO_CLIENT_ID)!;
  assert.deepEqual([...demo.spec.scopes].sort(), ["openid", "wallet"]);
  assert.deepEqual(demo.redirectUris, [AIRACCOUNT_DEMO_REDIRECT_URI]);
});

test("the demo client accepts /auth/callback and the genericOAuth callback, nothing else", () => {
  assert.deepEqual(
    resolveAirAccountDemoRedirectUris("https://demo.aastar.io/auth/callback,http://localhost:5299/api/auth/callback/airaccount"),
    ["https://demo.aastar.io/auth/callback", "http://localhost:5299/api/auth/callback/airaccount"],
  );
  for (const bad of [
    "https://demo.aastar.io/api/auth/callback/google",
    "https://demo.aastar.io/api/auth/oauth2/callback/airaccount",
    "http://demo.aastar.io/api/auth/callback/airaccount",
    "https://demo.aastar.io/api/auth/callback/airaccount?x=1",
  ]) {
    assert.throws(() => resolveAirAccountDemoRedirectUris(bad), /AIRACCOUNT_DEMO_REDIRECT_URIS/, bad);
  }
});

test("other web clients keep the /auth/callback-only rule", () => {
  assert.throws(() => resolveCommunityTownRedirectUris("https://town.aastar.io/api/auth/callback/airaccount"), /COMMUNITY_TOWN_REDIRECT_URIS/);
  assert.throws(
    () => resolvePilothouseCloudConsoleRedirectUris("https://cloud-console.idoris.ai/"),
    /PILOTHOUSE_CLOUD_CONSOLE_REDIRECT_URIS/,
  );
});

test("pilothouse-cloud-console defaults to its https callback and accepts the same web rules", () => {
  assert.deepEqual(resolvePilothouseCloudConsoleRedirectUris(undefined), [PILOTHOUSE_CLOUD_CONSOLE_REDIRECT_URI, PILOTHOUSE_MY_REDIRECT_URI]);
  assert.deepEqual(
    resolvePilothouseCloudConsoleRedirectUris(
      "https://cloud-console.idoris.ai/auth/callback,http://127.0.0.1:5173/auth/callback",
    ),
    ["https://cloud-console.idoris.ai/auth/callback", "http://127.0.0.1:5173/auth/callback"],
  );
  for (const bad of [
    "https://cloud-console.idoris.ai/auth/callback?x=1",
    "https://cloud-console.idoris.ai/auth/callback#",
    "http://cloud-console.idoris.ai/auth/callback",
    "https://cloud-console.idoris.ai/other",
  ]) {
    assert.throws(() => resolvePilothouseCloudConsoleRedirectUris(bad), /PILOTHOUSE_CLOUD_CONSOLE_REDIRECT_URIS/, bad);
  }
});

test("pilothouse-cloud-console is public PKCE with consent, openid and email, and a logout redirect", async () => {
  const discovery = createFirstPartyClientDiscovery(resolveFirstPartyClients());
  const ctx = { context: { adapter: { create: async () => undefined } } };
  const record = await discovery.resolve(ctx as never, PILOTHOUSE_CLOUD_CONSOLE_CLIENT_ID, null);
  assert.ok(record);
  assert.equal(record.tokenEndpointAuthMethod, "none");
  assert.equal(record.requirePKCE, true);
  assert.equal(record.skipConsent, false);
  assert.equal(record.applicationType, "web");
  assert.deepEqual(record.scopes, ["openid", "email"]);
  assert.deepEqual(record.grantTypes, ["authorization_code"]);
  assert.equal(record.enableEndSession, true);
  assert.deepEqual(record.postLogoutRedirectUris, [PILOTHOUSE_CLOUD_CONSOLE_POST_LOGOUT_REDIRECT_URI, PILOTHOUSE_MY_POST_LOGOUT_REDIRECT_URI]);
  assert.deepEqual(record.redirectUris, [PILOTHOUSE_CLOUD_CONSOLE_REDIRECT_URI, PILOTHOUSE_MY_REDIRECT_URI]);

  const town = await discovery.resolve(ctx as never, COMMUNITY_TOWN_CLIENT_ID, null);
  assert.deepEqual(town?.scopes, ["openid", "offline_access"]);
  assert.deepEqual(town?.grantTypes, ["authorization_code", "refresh_token"]);
  assert.equal(town?.enableEndSession, undefined);
  assert.equal(town?.postLogoutRedirectUris, undefined);

  const macos = await discovery.resolve(ctx as never, PILOTHOUSE_CLIENT_ID, null);
  assert.deepEqual(macos?.grantTypes, ["authorization_code", "refresh_token"]);
  assert.equal(macos?.enableEndSession, undefined);
});

test("NextStop only requests verified identity and isolates local redirects", async () => {
  for (const local of [false, true]) {
    const clients = resolveFirstPartyClients(local ? { ENVIRONMENT: "local" } : {});
    const discovery = createFirstPartyClientDiscovery(clients);
    const ctx = { context: { adapter: { create: async () => undefined } } };
    const client = await discovery.resolve(ctx as never, "nextstop-web", null);
    assert.ok(client?.requirePKCE);
    assert.equal(client.skipConsent, false);
    assert.deepEqual(client.scopes, ["openid", "email"]);
    assert.deepEqual(client.grantTypes, ["authorization_code"]);
    assert.deepEqual(client.redirectUris, local ? ["http://127.0.0.1:8801/auth/callback"]
      : ["https://nextstop.im/auth/callback"]);
  }
});

test("EDUAI only requests verified identity, isolates local redirects and allows RP-initiated logout", async () => {
  for (const local of [false, true]) {
    const clients = resolveFirstPartyClients(local ? { ENVIRONMENT: "local" } : {});
    const discovery = createFirstPartyClientDiscovery(clients);
    const ctx = { context: { adapter: { create: async () => undefined } } };
    const client = await discovery.resolve(ctx as never, "eduai-web", null);
    assert.ok(client?.requirePKCE);
    assert.equal(client.skipConsent, false);
    assert.deepEqual(client.scopes, ["openid", "email"]);
    assert.deepEqual(client.grantTypes, ["authorization_code"]);
    assert.deepEqual(client.redirectUris, local
      ? ["https://edu.idoris.ai/auth/callback", "http://127.0.0.1:3088/auth/callback"]
      : ["https://edu.idoris.ai/auth/callback"]);
    assert.equal(client.enableEndSession, true);
    assert.deepEqual(client.postLogoutRedirectUris, ["https://edu.idoris.ai/saas/"]);
  }
});

test("the internal sites share one client that only requests verified identity", async () => {
  const discovery = createFirstPartyClientDiscovery(resolveFirstPartyClients());
  const ctx = { context: { adapter: { create: async () => undefined } } };
  const client = await discovery.resolve(ctx as never, "idoris-subsites-web", null);
  assert.ok(client?.requirePKCE);
  assert.equal(client.tokenEndpointAuthMethod, "none");
  assert.equal(client.skipConsent, false);
  assert.deepEqual(client.scopes, ["openid", "email"]);
  assert.deepEqual(client.grantTypes, ["authorization_code"]);
  assert.deepEqual(client.redirectUris, [
    "https://e.idoris.ai/auth/callback",
    "https://cloud.idoris.ai/auth/callback",
    "https://agent24.idoris.ai/auth/callback",
  ]);
  assert.equal(client.enableEndSession, undefined);
});

test("Life Mentor has a web and a native client with email and refresh, and isolates local redirects", async () => {
  const web = "https://mentor.idoris.ai/api/auth/callback";
  for (const local of [false, true]) {
    const discovery = createFirstPartyClientDiscovery(resolveFirstPartyClients(local ? { ENVIRONMENT: "local" } : {}));
    const ctx = { context: { adapter: { create: async () => undefined } } };
    for (const [clientId, kind, redirectUris] of [
      ["life-mentor-web", "web", local ? [web, "http://localhost:3200/api/auth/callback", "http://127.0.0.1:3200/api/auth/callback"] : [web]],
      ["life-mentor-macos", "native", ["ai.idoris.lifementor:/callback"]],
    ] as const) {
      const client = await discovery.resolve(ctx as never, clientId, null);
      assert.ok(client?.requirePKCE);
      assert.equal(client.tokenEndpointAuthMethod, "none");
      assert.equal(client.skipConsent, false);
      assert.equal(client.applicationType, kind);
      assert.deepEqual(client.scopes, ["openid", "offline_access", "email"]);
      assert.deepEqual(client.grantTypes, ["authorization_code", "refresh_token"]);
      assert.deepEqual(client.redirectUris, redirectUris);
    }
  }
});
