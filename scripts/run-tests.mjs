// Runs the end-to-end tests against local wrangler dev servers with a local
// D1 and a loopback mail-capture server standing in for Resend.
//   pnpm test
// Phase 1: ENVIRONMENT=local  -> test/e2e.test.ts (relaxed rate limits).
// Phase 2: ENVIRONMENT=production -> test/rate-limit.test.ts (strict limits,
//          verifies OTP sending returns 429 over the limit).
import { createServer } from "node:http";
import { writeFileSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// Local wrangler state (D1 sqlite) persists between runs; the JWKS row is
// encrypted with BETTER_AUTH_SECRET, so stale state breaks key decryption.
// Start every phase from a clean slate.
const stateDir = join(root, ".wrangler", "state");
rmSync(stateDir, { recursive: true, force: true });
const PORT = Number(process.env.TEST_PORT ?? 8787);
const PORT_PROD = Number(process.env.TEST_PORT_PROD ?? 8788);
const BASE = `http://127.0.0.1:${PORT}`;
const BASE_PROD = `http://127.0.0.1:${PORT_PROD}`;

// --- loopback mail capture (stands in for api.resend.com) -------------------
const mails = [];
const mailServer = createServer((req, res) => {
  if (req.method === "POST" && req.url === "/emails") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try { mails.push(JSON.parse(body)); } catch {}
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: `mail_${mails.length}` }));
    });
    return;
  }
  if (req.method === "GET" && req.url.startsWith("/latest")) {
    const to = new URL(req.url, "http://x").searchParams.get("to");
    const mail = [...mails].reverse().find((m) => (m.to ?? []).includes(to));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(mail ?? null));
    return;
  }
  res.writeHead(404); res.end();
});
await new Promise((resolve) => mailServer.listen(0, "127.0.0.1", resolve));
const MAIL_PORT = mailServer.address().port;
const MAIL_URL = `http://127.0.0.1:${MAIL_PORT}`;

// --- .dev.vars for the local runs (gitignored) ------------------------------
function writeDevVars(base, environment) {
  writeFileSync(join(root, ".dev.vars"), [
    `BETTER_AUTH_URL=${base}`,
    `BETTER_AUTH_SECRET=${randomBytes(32).toString("hex")}`,
    `RESEND_API_KEY=re_local_test`,
    `RESEND_API_URL=${MAIL_URL}/emails`,
    `MAIL_FROM=iDoris <no-reply@idoris.ai>`,
    `ENVIRONMENT=${environment}`,
    // Exercises the multi-value form: the production default plus a loopback http callback.
    `COMMUNITY_TOWN_REDIRECT_URIS=https://town.aastar.io/auth/callback,http://127.0.0.1:5173/auth/callback`,
    "",
  ].join("\n"));
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], ...opts });
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (out += c));
    child.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} ${args.join(" ")} exited ${code}\n${out}`))));
  });
}

const wranglerEnv = { ...process.env, CI: "1", BETTER_AUTH_TELEMETRY: "0" };

async function startWrangler(port) {
  // wrangler.jsonc has a custom-domain route, and `wrangler dev` then rewrites
  // the Host/Origin of every request to that domain, which Better Auth's
  // origin check rejects (INVALID_ORIGIN) against the local BETTER_AUTH_URL.
  // --local-upstream pins the upstream host to the local address instead.
  const wrangler = spawn("pnpm", ["wrangler", "dev", "--ip", "127.0.0.1", "--port", String(port), "--local-upstream", `127.0.0.1:${port}`], {
    cwd: root, env: wranglerEnv, stdio: ["ignore", "pipe", "pipe"],
  });
  wrangler.stdout.on("data", (c) => process.stdout.write(`[wrangler:${port}] ${c}`));
  wrangler.stderr.on("data", (c) => process.stderr.write(`[wrangler:${port}] ${c}`));

  const deadline = Date.now() + 90_000;
  for (;;) {
    try {
      // Probe our own page: the auth endpoints are rate-limited and would 429
      // under polling.
      const res = await fetch(`http://127.0.0.1:${port}/sign-in`);
      if (res.ok) return wrangler;
    } catch {}
    if (Date.now() > deadline) throw new Error(`wrangler dev on ${port} did not become ready in 90s`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function runTests(file, base) {
  return new Promise((resolve) => {
    const child = spawn("node", ["--test", file], {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, TEST_BASE_URL: base, MAIL_CAPTURE_URL: MAIL_URL },
    });
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

let exitCode = 0;
try {
  // --- phase 1: local environment, full e2e suite ---------------------------
  console.log("[run-tests] phase 1 (ENVIRONMENT=local): applying local D1 migrations...");
  writeDevVars(BASE, "local");
  await run("pnpm", ["wrangler", "d1", "migrations", "apply", "idoris-passport", "--local"], { env: wranglerEnv });

  console.log(`[run-tests] phase 1: starting wrangler dev on ${BASE} (mail capture on ${MAIL_URL})...`);
  let wrangler = await startWrangler(PORT);
  console.log("[run-tests] phase 1: server ready, running e2e tests...");
  exitCode = await runTests("test/e2e.test.ts", BASE);
  wrangler.kill("SIGTERM");
  wrangler = null;

  // --- phase 2: production environment, strict rate limits -----------------
  if (exitCode === 0) {
    console.log("[run-tests] phase 2 (ENVIRONMENT=production): resetting state and applying migrations...");
    rmSync(stateDir, { recursive: true, force: true });
    writeDevVars(BASE_PROD, "production");
    await run("pnpm", ["wrangler", "d1", "migrations", "apply", "idoris-passport", "--local"], { env: wranglerEnv });

    console.log(`[run-tests] phase 2: starting wrangler dev on ${BASE_PROD}...`);
    wrangler = await startWrangler(PORT_PROD);
    console.log("[run-tests] phase 2: server ready, running rate-limit tests...");
    exitCode = await runTests("test/rate-limit.test.ts", BASE_PROD);
    wrangler.kill("SIGTERM");
  }
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  mailServer.close();
  rmSync(join(root, ".dev.vars"), { force: true });
}
process.exit(exitCode);
