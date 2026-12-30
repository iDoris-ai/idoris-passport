// Runs scripts/check-deploy.mjs against temporary wrangler.jsonc files: the
// script reads the config next to its own directory, so each case copies it
// into a fresh temp tree instead of touching the real config.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "check-deploy.mjs");
const IDORIS = "e6ec9f9a-d96d-4767-b950-a2ae8f12895a";
const AASTAR = "1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9";
const ZERO = "00000000-0000-0000-0000-000000000000";

function config({ aastarId = AASTAR, aastar = {}, topVars = {} } = {}) {
  return {
    name: "idoris-passport",
    d1_databases: [{ binding: "DB", database_name: "idoris-passport", database_id: IDORIS }],
    vars: { BETTER_AUTH_URL: "https://passport.idoris.ai", ...topVars },
    env: {
      aastar: {
        name: "aastar-passport",
        d1_databases: [{ binding: "DB", database_name: "aastar-passport", database_id: aastarId }],
        vars: { BETTER_AUTH_URL: "https://passport.aastar.io", AIRACCOUNT: "on" },
        ...aastar,
      },
    },
  };
}

function run(cfg, args = [], env = {}, devVars) {
  const dir = mkdtempSync(join(tmpdir(), "check-deploy-"));
  try {
    mkdirSync(join(dir, "scripts"));
    copyFileSync(script, join(dir, "scripts", "check-deploy.mjs"));
    writeFileSync(join(dir, "wrangler.jsonc"), JSON.stringify(cfg));
    if (devVars !== undefined) writeFileSync(join(dir, ".dev.vars"), devVars);
    const childEnv = { ...process.env, ...env };
    if (!("CLOUDFLARE_ENV" in env)) delete childEnv.CLOUDFLARE_ENV;
    for (const name of ["BETTER_AUTH_SECRET", "GOOGLE_CLIENT_ID", "CONNECT_GOOGLE_CLIENT_ID", "CONNECT_GOOGLE_CLIENT_SECRET"]) {
      if (!(name in env)) delete childEnv[name];
    }
    const result = spawnSync(process.execPath, [join(dir, "scripts", "check-deploy.mjs"), ...args], { env: childEnv, encoding: "utf8" });
    return { code: result.status, out: `${result.stdout}${result.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("both targets pass with distinct real D1 ids", () => {
  assert.equal(run(config(), ["--env", ""]).code, 0);
  assert.equal(run(config(), ["--env", "aastar"]).code, 0);
});

test("the aastar placeholder D1 id is refused", () => {
  const r = run(config({ aastarId: ZERO }), ["--env", "aastar"]);
  assert.equal(r.code, 1);
  assert.match(r.out, /valid non-zero UUID/);
});

test("aastar may not reuse the idoris D1", () => {
  const r = run(config({ aastarId: IDORIS }), ["--env", "aastar"]);
  assert.equal(r.code, 1);
  assert.match(r.out, /different DB database_id/);
});

test("aastar must keep its worker name, issuer and switch", () => {
  assert.match(run(config({ aastar: { name: "idoris-passport" } }), ["--env", "aastar"]).out, /aastar-passport/);
  assert.match(run(config({ aastar: { vars: { BETTER_AUTH_URL: "https://passport.idoris.ai", AIRACCOUNT: "on" } } }), ["--env", "aastar"]).out, /passport\.aastar\.io/);
  assert.match(run(config({ aastar: { vars: { BETTER_AUTH_URL: "https://passport.aastar.io" } } }), ["--env", "aastar"]).out, /AIRACCOUNT must be on/);
});

test("CLOUDFLARE_ENV that conflicts with --env is refused", () => {
  const r = run(config(), ["--env", ""], { CLOUDFLARE_ENV: "aastar" });
  assert.equal(r.code, 1);
  assert.match(r.out, /conflicts/);
});

test("an inherited CLOUDFLARE_ENV is checked as that target", () => {
  const r = run(config({ aastarId: ZERO }), [], { CLOUDFLARE_ENV: "aastar" });
  assert.equal(r.code, 1);
  assert.match(r.out, /env\.aastar DB/);
});

test("the KMS API key may not sit in plain vars", () => {
  const r = run(config({ topVars: { AIRACCOUNT_KMS_API_KEY: "x" } }), ["--env", ""]);
  assert.equal(r.code, 1);
  assert.match(r.out, /must be a Wrangler secret/);
});

test("ADMIN_EMAILS is forbidden in every vars block, including unselected environments", () => {
  for (const name of ["", "aastar", "preview"]) {
    const cfg = config();
    if (name === "preview") cfg.env.preview = { vars: {} };
    (name ? cfg.env[name] : cfg).vars.ADMIN_EMAILS = "private@example.com";
    const r = run(cfg, ["--env", name ? "" : "aastar"]);
    assert.equal(r.code, 1);
    assert.match(r.out, /ADMIN_EMAILS must be a Wrangler secret/);
    assert.doesNotMatch(r.out, /private@example/);
  }
});

test("the passkey switches: never both on, AIRACCOUNT not at the top level, PASSKEY_SIGN_IN not in env.aastar", () => {
  assert.equal(run(config({ topVars: { PASSKEY_SIGN_IN: "on" } }), ["--env", ""]).code, 0);
  assert.equal(run(config({ topVars: { PASSKEY_SIGN_IN: "on" } }), ["--env", "aastar"]).code, 0);
  const aastar = (extra) => ({ vars: { BETTER_AUTH_URL: "https://passport.aastar.io", AIRACCOUNT: "on", ...extra } });
  for (const [cfg, message] of [
    [config({ topVars: { AIRACCOUNT: "on", PASSKEY_SIGN_IN: "on" } }), /wrangler\.jsonc vars must not set both/],
    [config({ aastar: aastar({ PASSKEY_SIGN_IN: "on" }) }), /env\.aastar vars must not set both/],
    [config({ topVars: { AIRACCOUNT: "on" } }), /AIRACCOUNT must not be on in the top-level vars/],
    [config({ aastar: aastar({ PASSKEY_SIGN_IN: "off" }) }), /env\.aastar\.vars must not contain PASSKEY_SIGN_IN/],
  ]) {
    for (const env of ["", "aastar"]) {
      const r = run(cfg, ["--env", env]);
      assert.equal(r.code, 1);
      assert.match(r.out, message);
    }
  }
});

test("the connector client: secret not in vars, both or neither, another Google project than sign-in", () => {
  const id = "222-connect.apps.googleusercontent.com";
  const login = "111-login.apps.googleusercontent.com";
  // The normal setup: the id in vars, the secret a Worker secret the script cannot see.
  assert.equal(run(config({ topVars: { CONNECT_GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_ID: login } }), ["--env", ""]).code, 0);
  const both = { CONNECT_GOOGLE_CLIENT_ID: id, CONNECT_GOOGLE_CLIENT_SECRET: "s", GOOGLE_CLIENT_ID: login };
  assert.equal(run(config(), ["--env", ""], both).code, 0);
  for (const [cfg, env, message] of [
    [config({ topVars: { CONNECT_GOOGLE_CLIENT_SECRET: "s3cret" } }), {}, /CONNECT_GOOGLE_CLIENT_SECRET must be a Wrangler secret/],
    [config(), { CONNECT_GOOGLE_CLIENT_ID: id }, /set both/],
    [config(), { CONNECT_GOOGLE_CLIENT_SECRET: "s3cret" }, /set both/],
    [config({ topVars: { CONNECT_GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_ID: "222-login" } }), {}, /another Google project/],
    [config({ topVars: { CONNECT_GOOGLE_CLIENT_ID: id } }), { GOOGLE_CLIENT_ID: "222-login" }, /another Google project/],
  ]) {
    const r = run(cfg, ["--env", ""], env);
    assert.equal(r.code, 1);
    assert.match(r.out, message);
    assert.doesNotMatch(r.out, /s3cret/);
  }
});

test("quoted .dev.vars values are read without the quotes", () => {
  const devVars = `CONNECT_GOOGLE_CLIENT_ID="222-connect"\nCONNECT_GOOGLE_CLIENT_SECRET='s'\n`;
  const r = run(config({ topVars: { GOOGLE_CLIENT_ID: "222-login" } }), ["--env", ""], {}, devVars);
  assert.equal(r.code, 1);
  assert.match(r.out, /another Google project/);
});
