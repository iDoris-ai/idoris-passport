import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AIRACCOUNT_DEMO_CLIENT_ID,
  AIRACCOUNT_DEMO_REDIRECT_URI,
  COMMUNITY_TOWN_CLIENT_ID,
  resolveAirAccountDemoRedirectUris,
  resolveCommunityTownRedirectUris,
  resolveFirstPartyClients,
} from "../src/trusted-clients.ts";

const ids = (env: Parameters<typeof resolveFirstPartyClients>[0]) => resolveFirstPartyClients(env).map((c) => c.spec.clientId);

test("the AirAccount demo client exists only when AIRACCOUNT is exactly on", () => {
  for (const AIRACCOUNT of [undefined, "", "off", "ON", "true", " on"]) {
    assert.ok(!ids({ AIRACCOUNT }).includes(AIRACCOUNT_DEMO_CLIENT_ID), `AIRACCOUNT=${AIRACCOUNT}`);
  }
  assert.ok(ids({ AIRACCOUNT: "on" }).includes(AIRACCOUNT_DEMO_CLIENT_ID));
  assert.ok(ids({}).includes(COMMUNITY_TOWN_CLIENT_ID));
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
});
