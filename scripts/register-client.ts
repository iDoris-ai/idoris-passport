// Registers the configured first-party clients against a running server.
// Repeatable: the client is declared in code (src/trusted-clients.ts) and
// Better Auth's clientDiscovery extension persists it into the oauthClient
// table on first resolution, so running this again is a no-op verification.
//
// Usage (with `pnpm dev` running, after `pnpm db:migrate:local`):
//   node scripts/register-client.ts [baseURL]     # default http://127.0.0.1:8787
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { resolveFirstPartyClients } from "../src/trusted-clients.ts";

const base = (process.argv[2] ?? "http://127.0.0.1:8787").replace(/\/+$/, "");
const server = new URL(base);
const local = ["127.0.0.1", "localhost", "[::1]"].includes(server.hostname);

// Every row of the first-party client table is verified; the first configured
// redirect URI of each is used for the authorize check.
const CLIENTS = resolveFirstPartyClients(process.env).map(({ spec, redirectUris }) => ({
  clientId: spec.clientId,
  redirectUri: redirectUris[0],
  scope: spec.scopes.join(" "),
}));

// The D1 CLI has no bind parameters; the client ids are code constants, so
// they are only interpolated after proving they contain no SQL metacharacters.
for (const { clientId } of CLIENTS) {
  if (!/^[A-Za-z0-9_-]+$/.test(clientId)) {
    fail(`client id contains characters that cannot be safely queried: ${clientId}`);
  }
}

function fail(message: string): never {
  console.error(`register-client: ${message}`);
  process.exit(1);
}

async function registerClient({ clientId, redirectUri, scope }: typeof CLIENTS[number]) {
  // 1. Resolve the client through the authorize endpoint; a known client with a
  //    valid request is redirected to the sign-in page with a signed query.
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorizeUrl = new URL(`${base}/api/auth/oauth2/authorize`);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", clientId);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("scope", scope);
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
  const redirect = new URL(location, server);
  if (redirect.origin !== server.origin || redirect.pathname !== "/sign-in" || redirect.searchParams.has("error")) {
    fail(`expected a redirect to the sign-in page, got ${response.status} ${location || "(no location)"}`);
  }
  console.log(`ok: ${clientId} (${scope}) redirects to ${server.origin}/sign-in`);
  if (!local) return;

  // 2. Confirm the row landed in the local D1 (read-only query).
  try {
    const out = execFileSync("pnpm", [
      "wrangler", "d1", "execute", "idoris-passport", "--local", "--json",
      "--command", `SELECT clientId, name, redirectUris, tokenEndpointAuthMethod, applicationType, requirePKCE, skipConsent, clientDiscoveryId FROM oauthClient WHERE clientId = '${clientId}'`,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const rows = JSON.parse(out)[0]?.results ?? [];
    if (rows.length !== 1) fail(`expected 1 oauthClient row for ${clientId}, found ${rows.length}`);
    const row = rows[0];
    if (row.tokenEndpointAuthMethod !== "none" || Number(row.requirePKCE) !== 1 || Number(row.skipConsent) !== 0) {
      fail(`unexpected client row: ${JSON.stringify(row)}`);
    }
    console.log("ok: oauthClient row:", JSON.stringify(row));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("register-client:")) throw error;
    console.warn("warn: could not read local D1 to verify the row (authorize resolution already succeeded).");
  }

  console.log(`registered ${clientId} -> ${redirectUri}`);
}

for (const client of CLIENTS) await registerClient(client);
