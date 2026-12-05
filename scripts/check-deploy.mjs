// Guards `pnpm deploy`: refuses to run while wrangler.jsonc still carries the
// placeholder D1 database_id, while BETTER_AUTH_SECRET is missing or too short
// in every local source (the worker itself also refuses secrets under 32
// characters at startup; remote secrets cannot be read from here).
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const raw = readFileSync(join(root, "wrangler.jsonc"), "utf8");
const jsonc = raw.replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const config = JSON.parse(jsonc);
const id = config?.d1_databases?.[0]?.database_id ?? "";

if (!id || id === "00000000-0000-0000-0000-000000000000" || /^0+$/.test(id.replace(/-/g, ""))) {
  console.error("deploy: wrangler.jsonc still has the placeholder D1 database_id.");
  console.error("Create the database first:  pnpm wrangler d1 create idoris-passport");
  console.error("Then put the real UUID into d1_databases[0].database_id and re-run pnpm deploy.");
  process.exit(1);
}

// BETTER_AUTH_SECRET must never live in plain vars; if a local source carries
// it, it has to be at least 32 characters (the worker enforces the same).
if (config?.vars?.BETTER_AUTH_SECRET !== undefined) {
  console.error("deploy: BETTER_AUTH_SECRET must be set with `pnpm wrangler secret put BETTER_AUTH_SECRET`, not in wrangler.jsonc vars.");
  process.exit(1);
}
const devVarsPath = join(root, ".dev.vars");
const localSecret = process.env.BETTER_AUTH_SECRET
  ?? (existsSync(devVarsPath)
    ? (readFileSync(devVarsPath, "utf8").split("\n")
      .map((l) => l.trim())
      .find((l) => l.startsWith("BETTER_AUTH_SECRET="))?.slice("BETTER_AUTH_SECRET=".length) ?? "")
    : "");
if (localSecret && localSecret.trim().length < 32) {
  console.error("deploy: BETTER_AUTH_SECRET is shorter than 32 characters; generate one with e.g. `openssl rand -hex 32`.");
  process.exit(1);
}

console.log(`deploy: database_id ${id} looks real, running wrangler deploy...`);
