// Runs the end-to-end tests against a local wrangler dev server with a local
// D1 and a loopback mail-capture server standing in for Resend.
//   pnpm test
import { createServer } from "node:http";
import { writeFileSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// Local wrangler state (D1 sqlite) persists between runs; the JWKS row is
// encrypted with BETTER_AUTH_SECRET, so stale state breaks key decryption.
// Start every test run from a clean slate.
rmSync(join(root, ".wrangler", "state"), { recursive: true, force: true });
const PORT = Number(process.env.TEST_PORT ?? 8787);
const BASE = `http://127.0.0.1:${PORT}`;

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

// --- .dev.vars for the local run (gitignored) -------------------------------
writeFileSync(join(root, ".dev.vars"), [
  `BETTER_AUTH_URL=${BASE}`,
  `BETTER_AUTH_SECRET=${randomBytes(32).toString("hex")}`,
  `RESEND_API_KEY=re_local_test`,
  `RESEND_API_URL=${MAIL_URL}/emails`,
  `MAIL_FROM=iDoris <no-reply@idoris.ai>`,
  `ENVIRONMENT=local`,
  "",
].join("\n"));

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
let wrangler = null;
let exitCode = 0;
try {
  console.log("[run-tests] applying local D1 migrations...");
  await run("pnpm", ["wrangler", "d1", "migrations", "apply", "idoris-passport", "--local"], { env: wranglerEnv });

  console.log(`[run-tests] starting wrangler dev on ${BASE} (mail capture on ${MAIL_URL})...`);
  wrangler = spawn("pnpm", ["wrangler", "dev", "--ip", "127.0.0.1", "--port", String(PORT)], {
    cwd: root, env: wranglerEnv, stdio: ["ignore", "pipe", "pipe"],
  });
  wrangler.stdout.on("data", (c) => process.stdout.write(`[wrangler] ${c}`));
  wrangler.stderr.on("data", (c) => process.stderr.write(`[wrangler] ${c}`));

  const deadline = Date.now() + 90_000;
  for (;;) {
    try {
      // Probe our own page: the auth endpoints are rate-limited and would 429
      // under polling.
      const res = await fetch(`${BASE}/sign-in`);
      if (res.ok) break;
    } catch {}
    if (Date.now() > deadline) throw new Error("wrangler dev did not become ready in 90s");
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log("[run-tests] server ready, running e2e tests...");

  exitCode = await new Promise((resolve) => {
    const child = spawn("node", ["--test", "test/e2e.test.ts"], {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, TEST_BASE_URL: BASE, MAIL_CAPTURE_URL: MAIL_URL },
    });
    child.on("exit", (code) => resolve(code ?? 1));
  });
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  if (wrangler) wrangler.kill("SIGTERM");
  mailServer.close();
  rmSync(join(root, ".dev.vars"), { force: true });
}
process.exit(exitCode);
