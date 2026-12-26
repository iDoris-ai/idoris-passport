// Runs the end-to-end tests against local wrangler dev servers with a local
// D1 and a loopback mail-capture server standing in for Resend.
//   pnpm test
// Phase 1: ENVIRONMENT=local  -> test/e2e.test.ts (relaxed rate limits).
// Phase 2: ENVIRONMENT=production -> test/rate-limit.test.ts (real limits:
//          a class behind one IP address signs in, one mailbox is protected).
// Phase 3: ENVIRONMENT=local + AIRACCOUNT=on, rpId localhost, against a
//          loopback fake KMS -> test/airaccount.test.ts and test/communities.test.ts.
// Phase 4: PASSKEY_SIGN_IN=on -> test/passkey-unit.test.ts (in process, with the
//          production configuration), then ENVIRONMENT=local, rpId localhost
//          -> test/passkey.test.ts. The fake KMS must receive no request.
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
const PORT_AIR = Number(process.env.TEST_PORT_AIR ?? 8789);
const PORT_PASSKEY = Number(process.env.TEST_PORT_PASSKEY ?? 8790);
const BASE = `http://127.0.0.1:${PORT}`;
const BASE_PROD = `http://127.0.0.1:${PORT_PROD}`;
// WebAuthn rpId cannot be an IP, so the AirAccount phase must use the
// hostname localhost end to end (BETTER_AUTH_URL included).
const BASE_AIR = `http://localhost:${PORT_AIR}`;
const BASE_PASSKEY = `http://localhost:${PORT_PASSKEY}`;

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

// --- loopback fake KMS (stands in for kms.aastar.io in phase 3) --------------
// Implements the contract of @aastar/better-auth-airaccount's KMS calls
// (see test/fake-kms.ts in the plugin repo): POST /BeginRegistration returns
// { ChallengeId, Options } with a valid PublicKeyCredentialCreationOptionsJSON
// (rp.id = localhost, random base64url user.id and challenge), POST
// /CompleteRegistration checks the ChallengeId and returns
// { KeyId, CredentialId, Status: "pending" }.
const kmsChallenges = new Map();
let kmsRequests = 0;
const kmsServer = createServer((req, res) => {
  kmsRequests += 1;
  const json = (status, obj) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  if (req.method !== "POST") return json(405, { error: "method not allowed" });
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    let parsed;
    try { parsed = JSON.parse(body); } catch { return json(400, { error: "invalid json" }); }
    if (req.url === "/BeginRegistration") {
      const challenge = randomBytes(32).toString("base64url");
      const challengeId = randomBytes(16).toString("base64url");
      kmsChallenges.set(challengeId, challenge);
      return json(200, {
        ChallengeId: challengeId,
        Options: {
          rp: { id: "localhost", name: "AirAccount" },
          user: {
            id: randomBytes(16).toString("base64url"),
            name: typeof parsed.UserName === "string" ? parsed.UserName : "user",
            displayName: typeof parsed.UserDisplayName === "string" ? parsed.UserDisplayName : "user",
          },
          challenge,
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          timeout: 60000,
          attestation: "none",
          authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
        },
      });
    }
    if (req.url === "/CompleteRegistration") {
      if (typeof parsed.ChallengeId !== "string" || !kmsChallenges.has(parsed.ChallengeId)) {
        return json(400, { error: "unknown challenge" });
      }
      kmsChallenges.delete(parsed.ChallengeId);
      return json(200, {
        KeyId: `key-${randomBytes(8).toString("base64url")}`,
        CredentialId: parsed.Credential?.id,
        Status: "pending",
      });
    }
    return json(404, { error: "not found" });
  });
});
await new Promise((resolve) => kmsServer.listen(0, "127.0.0.1", resolve));
const KMS_URL = `http://localhost:${kmsServer.address().port}`;

// --- .dev.vars for the local runs (gitignored) ------------------------------
function writeDevVars(base, environment, extra = []) {
  writeFileSync(join(root, ".dev.vars"), [
    `BETTER_AUTH_URL=${base}`,
    `BETTER_AUTH_SECRET=${randomBytes(32).toString("hex")}`,
    `RESEND_API_KEY=re_local_test`,
    `RESEND_API_URL=${MAIL_URL}/emails`,
    `MAIL_FROM=iDoris <no-reply@idoris.ai>`,
    `ENVIRONMENT=${environment}`,
    // Exercises the multi-value form: the production default plus a loopback http callback.
    `COMMUNITY_TOWN_REDIRECT_URIS=https://town.aastar.io/auth/callback,http://127.0.0.1:5173/auth/callback`,
    // wrangler.jsonc turns this on for production; a phase tests it only when it asks.
    ...(extra.some((line) => line.startsWith("PASSKEY_SIGN_IN=")) ? [] : ["PASSKEY_SIGN_IN=off"]),
    ...extra,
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

async function startWrangler(port, upstreamHost = "127.0.0.1") {
  // wrangler.jsonc has a custom-domain route, and `wrangler dev` then rewrites
  // the Host/Origin of every request to that domain, which Better Auth's
  // origin check rejects (INVALID_ORIGIN) against the local BETTER_AUTH_URL.
  // --local-upstream pins the upstream host instead; it must match
  // BETTER_AUTH_URL's host (phase 3 uses localhost because the WebAuthn rpId
  // cannot be an IP).
  const wrangler = spawn("pnpm", ["wrangler", "dev", "--ip", "127.0.0.1", "--port", String(port), "--local-upstream", `${upstreamHost}:${port}`], {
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

  // --- phase 3: AIRACCOUNT=on against the loopback fake KMS -----------------
  if (exitCode === 0) {
    console.log("[run-tests] phase 3 (AIRACCOUNT=on): resetting state and applying migrations...");
    rmSync(stateDir, { recursive: true, force: true });
    writeDevVars(BASE_AIR, "local", [
      "AIRACCOUNT=on",
      "BRAND_NAME=AAStar",
      "ADMIN_EMAILS=Reviewer@Example.com,second-reviewer@example.com",
      "AIRACCOUNT_RP_ID=localhost",
      `AIRACCOUNT_KMS_URL=${KMS_URL}`,
      `AIRACCOUNT_DEMO_REDIRECT_URIS=${BASE_AIR}/auth/callback`,
    ]);
    await run("pnpm", ["wrangler", "d1", "migrations", "apply", "idoris-passport", "--local"], { env: wranglerEnv });

    console.log(`[run-tests] phase 3: starting wrangler dev on ${BASE_AIR} (fake KMS on ${KMS_URL})...`);
    wrangler = await startWrangler(PORT_AIR, "localhost");
    console.log("[run-tests] phase 3: server ready, running airaccount tests...");
    exitCode = await runTests("test/airaccount.test.ts", BASE_AIR);
    if (exitCode === 0) exitCode = await runTests("test/communities.test.ts", BASE_AIR);
    wrangler.kill("SIGTERM");
  }

  // --- phase 4: PASSKEY_SIGN_IN=on, sign-in only, never the KMS --------------
  if (exitCode === 0) {
    console.log("[run-tests] phase 4 (PASSKEY_SIGN_IN=on): running in-process tests...");
    exitCode = await runTests("test/passkey-unit.test.ts", BASE_PASSKEY);
  }
  if (exitCode === 0) {
    console.log("[run-tests] phase 4: resetting state and applying migrations...");
    rmSync(stateDir, { recursive: true, force: true });
    writeDevVars(BASE_PASSKEY, "local", [
      "PASSKEY_SIGN_IN=on",
      "AIRACCOUNT_RP_ID=localhost",
      `AIRACCOUNT_KMS_URL=${KMS_URL}`,
    ]);
    await run("pnpm", ["wrangler", "d1", "migrations", "apply", "idoris-passport", "--local"], { env: wranglerEnv });

    console.log(`[run-tests] phase 4: starting wrangler dev on ${BASE_PASSKEY}...`);
    wrangler = await startWrangler(PORT_PASSKEY, "localhost");
    console.log("[run-tests] phase 4: server ready, running passkey tests...");
    const before = kmsRequests;
    exitCode = await runTests("test/passkey.test.ts", BASE_PASSKEY);
    wrangler.kill("SIGTERM");
    if (kmsRequests !== before) {
      console.error(`[run-tests] phase 4: the KMS received ${kmsRequests - before} requests, expected 0`);
      exitCode = 1;
    }
  }
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  mailServer.close();
  kmsServer.close();
  rmSync(join(root, ".dev.vars"), { force: true });
}
process.exit(exitCode);
