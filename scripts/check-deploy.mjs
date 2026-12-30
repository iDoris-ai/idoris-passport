// Preflight only. Wrangler selects the top-level config with an explicit --env "".
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

function fail(message) {
  console.error(`deploy: ${message}`);
  process.exit(1);
}

const { values } = parseArgs({ options: { env: { type: "string", multiple: true } } });
if (values.env?.length > 1) fail("pass --env only once.");
const explicit = values.env?.[0];
const inherited = process.env.CLOUDFLARE_ENV;
if (inherited && explicit !== undefined && inherited !== explicit) {
  fail("CLOUDFLARE_ENV conflicts with --env. Unset CLOUDFLARE_ENV for the top-level deployment.");
}
const envName = explicit ?? inherited ?? "";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const raw = readFileSync(join(root, "wrangler.jsonc"), "utf8");
const jsonc = raw.replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const config = JSON.parse(jsonc);

const target = envName ? config.env?.[envName] : config;
if (envName && !Object.hasOwn(config.env ?? {}, envName)) {
  fail(`wrangler.jsonc has no env.${envName} block.`);
}
const label = envName ? `env.${envName}` : "wrangler.jsonc";

function databaseId(block, name) {
  const databases = block?.d1_databases?.filter((db) => db.binding === "DB") ?? [];
  if (databases.length !== 1) fail(`${name} must have exactly one D1 binding named DB.`);
  const id = databases[0].database_id;
  if (typeof id !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
      || id === "00000000-0000-0000-0000-000000000000") {
    fail(`${name} DB database_id must be a valid non-zero UUID. Create the database and replace the placeholder.`);
  }
  return id.toLowerCase();
}

for (const [name, block] of [["", config], ...Object.entries(config.env ?? {})]) {
  for (const secret of ["AIRACCOUNT_KMS_API_KEY", "ADMIN_EMAILS", "CONNECT_GOOGLE_CLIENT_SECRET"]) {
    if (Object.hasOwn(block.vars ?? {}, secret)) {
      fail(`${secret} must be a Wrangler secret. Remove it from ${name ? `env.${name}` : "wrangler.jsonc"} vars.`);
    }
  }
}

for (const [name, block] of [["wrangler.jsonc", config], ...Object.entries(config.env ?? {}).map(([key, value]) => [`env.${key}`, value])]) {
  if (block.vars?.AIRACCOUNT === "on" && block.vars.PASSKEY_SIGN_IN === "on") fail(`${name} vars must not set both AIRACCOUNT and PASSKEY_SIGN_IN to on.`);
}
if (config.vars?.AIRACCOUNT === "on") fail("AIRACCOUNT must not be on in the top-level vars. Use PASSKEY_SIGN_IN for passkey sign-in on passport.idoris.ai.");
if (Object.hasOwn(config.env?.aastar?.vars ?? {}, "PASSKEY_SIGN_IN")) fail("env.aastar.vars must not contain PASSKEY_SIGN_IN.");

const id = databaseId(target, label);
if (envName === "aastar") {
  if (id === databaseId(config, "wrangler.jsonc")) fail("env.aastar must use a different DB database_id from the top level.");
  if (target.name !== "aastar-passport") fail("env.aastar.name must be aastar-passport.");
  if (target.vars?.BETTER_AUTH_URL !== "https://passport.aastar.io") fail("env.aastar.vars.BETTER_AUTH_URL must be https://passport.aastar.io.");
  if (target.vars?.AIRACCOUNT !== "on") fail("env.aastar.vars.AIRACCOUNT must be on.");
}

// BETTER_AUTH_SECRET must never live in plain vars; if a local source carries
// it, it has to be at least 32 characters (the worker enforces the same).
if (target?.vars?.BETTER_AUTH_SECRET !== undefined) {
  console.error(`deploy: BETTER_AUTH_SECRET must be set with \`pnpm wrangler secret put BETTER_AUTH_SECRET${envName ? ` --env ${envName}` : ""}\`, not in ${label} vars.`);
  process.exit(1);
}
const devVarsPath = join(root, ".dev.vars");
const devVars = existsSync(devVarsPath) ? readFileSync(devVarsPath, "utf8").split("\n").map((l) => l.trim()) : [];
// .dev.vars values may be quoted, as in any dotenv file.
const local = (name) => process.env[name]
  ?? devVars.find((l) => l.startsWith(`${name}=`))?.slice(name.length + 1).replace(/^(["'])(.*)\1$/, "$2") ?? "";
const localSecret = local("BETTER_AUTH_SECRET");
if (localSecret && localSecret.trim().length < 32) {
  console.error("deploy: BETTER_AUTH_SECRET is shorter than 32 characters; generate one with e.g. `openssl rand -hex 32`.");
  process.exit(1);
}

// The connector relay. Worker secrets cannot be read here, so this checks what
// vars, the shell and .dev.vars show; the Worker itself answers 503 otherwise.
const connectId = target.vars?.CONNECT_GOOGLE_CLIENT_ID ?? local("CONNECT_GOOGLE_CLIENT_ID");
const connectSecret = local("CONNECT_GOOGLE_CLIENT_SECRET");
if ((connectSecret && !connectId) || (local("CONNECT_GOOGLE_CLIENT_ID") && !connectSecret)) {
  fail("set both CONNECT_GOOGLE_CLIENT_ID and CONNECT_GOOGLE_CLIENT_SECRET, or neither.");
}
const loginId = target.vars?.GOOGLE_CLIENT_ID ?? local("GOOGLE_CLIENT_ID");
const project = (clientId) => clientId.trim().split("-", 1)[0];
if (connectId && loginId && project(connectId) === project(loginId)) {
  fail("CONNECT_GOOGLE_CLIENT_ID must belong to another Google project than GOOGLE_CLIENT_ID.");
}

console.log(`deploy: preflight passed for ${label}.`);
