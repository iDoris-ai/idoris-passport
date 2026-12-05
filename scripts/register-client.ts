// Registers the first-party Pilothouse macOS client against a running server.
// Repeatable: the client is declared in code (src/trusted-clients.ts) and
// Better Auth's clientDiscovery extension persists it into the oauthClient
// table on first resolution, so running this again is a no-op verification.
//
// Usage (with `pnpm dev` running, after `pnpm db:migrate:local`):
//   node scripts/register-client.ts [baseURL]     # default http://127.0.0.1:8787
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { PILOTHOUSE_CLIENT_ID, resolvePilothouseRedirectUri } from "../src/trusted-clients.ts";

const base = (process.argv[2] ?? "http://127.0.0.1:8787").replace(/\/+$/, "");
const REDIRECT_URI = resolvePilothouseRedirectUri(process.env.PILOTHOUSE_REDIRECT_URI);

// The D1 CLI has no bind parameters; the client id is a code constant, so it
// is only interpolated after proving it contains no SQL metacharacters.
if (!/^[A-Za-z0-9_-]+$/.test(PILOTHOUSE_CLIENT_ID)) {
  fail(`client id contains characters that cannot be safely queried: ${PILOTHOUSE_CLIENT_ID}`);
}

function fail(message: string): never {
  console.error(`register-client: ${message}`);
  process.exit(1);
}

// 1. Resolve the client through the authorize endpoint; a known client with a
//    valid request is redirected to the sign-in page with a signed query.
const verifier = "idoris-register-client-check";
const challenge = createHash("sha256").update(verifier).digest("base64url");
const authorizeUrl = new URL(`${base}/api/auth/oauth2/authorize`);
authorizeUrl.searchParams.set("response_type", "code");
authorizeUrl.searchParams.set("client_id", PILOTHOUSE_CLIENT_ID);
authorizeUrl.searchParams.set("redirect_uri", REDIRECT_URI);
authorizeUrl.searchParams.set("scope", "openid offline_access");
authorizeUrl.searchParams.set("state", "register-client-check");
authorizeUrl.searchParams.set("nonce", "register-client-check");
authorizeUrl.searchParams.set("code_challenge", challenge);
authorizeUrl.searchParams.set("code_challenge_method", "S256");

const response = await fetch(authorizeUrl, { redirect: "manual" });
// Node's fetch sends `sec-fetch-mode: cors`, so Better Auth answers with
// 200 {redirect:true,url} instead of a real 302 — accept both forms.
let location = response.headers.get("location") ?? "";
if (!location && response.status === 200) {
  const json = (await response.json()) as any;
  if (json?.redirect && typeof json?.url === "string") location = json.url;
}
if (!location.includes("/sign-in")) {
  fail(`expected a redirect to the sign-in page, got ${response.status} ${location || "(no location)"}`);
}
console.log(`ok: authorize redirects to sign-in (${location.split("?")[0]})`);

// 2. Confirm the row landed in the local D1 (read-only query).
try {
  const out = execFileSync("pnpm", [
    "wrangler", "d1", "execute", "idoris-passport", "--local", "--json",
    "--command", `SELECT clientId, name, redirectUris, tokenEndpointAuthMethod, applicationType, requirePKCE, skipConsent, clientDiscoveryId FROM oauthClient WHERE clientId = '${PILOTHOUSE_CLIENT_ID}'`,
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const rows = JSON.parse(out)[0]?.results ?? [];
  if (rows.length !== 1) fail(`expected 1 oauthClient row for ${PILOTHOUSE_CLIENT_ID}, found ${rows.length}`);
  const row = rows[0];
  if (row.tokenEndpointAuthMethod !== "none" || Number(row.requirePKCE) !== 1 || Number(row.skipConsent) !== 0) {
    fail(`unexpected client row: ${JSON.stringify(row)}`);
  }
  console.log("ok: oauthClient row:", JSON.stringify(row));
} catch (error) {
  if (error instanceof Error && error.message.startsWith("register-client:")) throw error;
  console.warn("warn: could not read local D1 to verify the row (authorize resolution already succeeded).");
}

console.log(`registered ${PILOTHOUSE_CLIENT_ID} -> ${REDIRECT_URI}`);
