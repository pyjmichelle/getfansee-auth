import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";

const launcher = fileURLToPath(new URL("./local-run.mjs", import.meta.url));
const flags = ["NEXT_PUBLIC_TEST_MODE", "PLAYWRIGHT_TEST_MODE", "E2E", "PAYRAM_ENABLED",
  "NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED", "STRIPE_FIAT_ENABLED"];

function fixture(t, overrides = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "getfansee-local-run-test-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const config = join(cwd, "runtime-config.json");
  const values = {
    API_URL: "http://127.0.0.1:55321",
    ANON_KEY: "local-anon-fixture",
    SERVICE_ROLE_KEY: "local-service-fixture",
    ...overrides,
  };
  writeFileSync(config, JSON.stringify(values), { mode: 0o600 });
  return { cwd, config };
}

function run(f, script, options = {}) {
  return spawnSync(process.execPath, [launcher, f.config, "--", process.execPath, "-e", script], {
    cwd: f.cwd, encoding: "utf8", timeout: 5000, ...options,
  });
}

for (const [name, overrides] of [
  ["remote API URL", { API_URL: "https://example.com:55321" }],
  ["API userinfo", { API_URL: "http://fixture:fixture@127.0.0.1:55321" }],
  ["API path", { API_URL: "http://127.0.0.1:55321/rest/v1" }],
  ["remote app URL", { PLAYWRIGHT_BASE_URL: "http://example.com:3000" }],
  ["app userinfo", { PLAYWRIGHT_BASE_URL: "http://fixture@127.0.0.1:3000" }],
  ["app path", { PLAYWRIGHT_BASE_URL: "http://127.0.0.1:3000/home" }],
]) {
  test(`refuses ${name} before launching child`, t => {
    const f = fixture(t, overrides);
    const result = run(f, 'require("node:fs").writeFileSync("child-ran", "true")');
    assert.ifError(result.error);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Local QA refused:/);
    assert.equal(existsSync(join(f.cwd, "child-ran")), false);
  });
}

test("refuses group/world readable runtime config before launching child", t => {
  const f = fixture(t);
  chmodSync(f.config, 0o644);
  const result = run(f, 'require("node:fs").writeFileSync("child-ran", "true")');
  assert.ifError(result.error);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /mode 0600/);
  assert.equal(existsSync(join(f.cwd, "child-ran")), false);
});

test("refuses dotenv file before launching child", t => {
  const f = fixture(t);
  writeFileSync(join(f.cwd, ".env.local"), "LOCAL_FIXTURE=true\n", { mode: 0o600 });
  const result = run(f, 'require("node:fs").writeFileSync("child-ran", "true")');
  assert.ifError(result.error);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /external config/);
  assert.equal(existsSync(join(f.cwd, "child-ran")), false);
});

test("valid local fixture receives only allowed environment and disabled flags", t => {
  const f = fixture(t);
  const script = `
    const allowed = new Set(${JSON.stringify([
      "PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "TERM",
      "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY",
      "PLAYWRIGHT_BASE_URL", ...flags,
    ])});
    const ok = Object.keys(process.env).every(name => allowed.has(name)) &&
      !process.env.PAYRAM_API_KEY && !process.env.STRIPE_SECRET_KEY &&
      !process.env.LOCAL_UNAPPROVED_FIXTURE &&
      ${JSON.stringify(flags)}.every(name => process.env[name] === "false") &&
      process.env.NEXT_PUBLIC_SUPABASE_URL === "http://127.0.0.1:55321" &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY === "local-anon-fixture" &&
      process.env.SUPABASE_SERVICE_ROLE_KEY === "local-service-fixture";
    console.log(ok);
    process.exit(ok ? 0 : 1);
  `;
  const result = run(f, script, {
    env: {
      ...process.env,
      PAYRAM_API_KEY: "local-provider-fixture",
      STRIPE_SECRET_KEY: "local-provider-fixture",
      LOCAL_UNAPPROVED_FIXTURE: "true",
      ...Object.fromEntries(flags.map(flag => [flag, "true"])),
    },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), "true");
});

test("preserves child exit code 7", t => {
  const result = run(fixture(t), "process.exit(7)");
  assert.ifError(result.error);
  assert.equal(result.status, 7);
  assert.equal(result.signal, null);
});

test("preserves child SIGTERM termination", t => {
  const result = run(fixture(t), 'process.kill(process.pid, "SIGTERM")');
  assert.ifError(result.error);
  assert.equal(result.status, null);
  assert.equal(result.signal, "SIGTERM");
});

test("forwards parent SIGINT and preserves signal termination", async t => {
  const f = fixture(t);
  const child = spawn(process.execPath, [launcher, f.config, "--", process.execPath, "-e",
    'console.log("ready"); setInterval(() => {}, 1000);'], {
    cwd: f.cwd, stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM"); });
  const result = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("launcher did not preserve forwarded SIGINT within 5 seconds"));
    }, 5000);
    let stdout = "";
    let forwarded = false;
    child.stdout.on("data", data => {
      stdout += data;
      if (!forwarded && stdout.includes("ready")) {
        forwarded = true;
        child.kill("SIGINT");
      }
    });
    child.once("error", error => { clearTimeout(timeout); reject(error); });
    child.once("exit", (code, signal) => { clearTimeout(timeout); resolve({ code, signal, forwarded }); });
  });
  assert.equal(result.forwarded, true);
  assert.equal(result.code, null);
  assert.equal(result.signal, "SIGINT");
});
