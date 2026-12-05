// Guards `pnpm deploy`: refuses to run while wrangler.jsonc still carries the
// placeholder D1 database_id.
import { readFileSync } from "node:fs";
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
console.log(`deploy: database_id ${id} looks real, running wrangler deploy...`);
