#!/usr/bin/env node
// Launch from a clean QA checkout using only explicitly supplied local config.
// No dotenv loading, remote calls, SQL, container changes, or credential output.
import { readFileSync, statSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";

function fail(message) {
  console.error(`Local QA refused: ${message}`);
  process.exit(2);
}
const [configPath, separator, command, ...args] = process.argv.slice(2);
if (!configPath || separator !== "--" || !command) {
  fail("usage: node scripts/qa/local-run.mjs /absolute/private/runtime-config.json -- command [args]");
}
if (!configPath.startsWith("/")) fail("config path must be absolute");
if ((statSync(configPath).mode & 0o077) !== 0) fail("config must have mode 0600");
let config;
try {
  config = JSON.parse(readFileSync(configPath, "utf8"));
} catch {
  fail("config is not valid JSON");
}
const values = config.env ?? config;
const api = values.NEXT_PUBLIC_SUPABASE_URL ?? values.API_URL;
const anon = values.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? values.ANON_KEY;
const service = values.SUPABASE_SERVICE_ROLE_KEY ?? values.SERVICE_ROLE_KEY;
const app = values.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000";
function requireLoopback(value, label) {
  let parsed;
  try { parsed = new URL(value); } catch { fail(`${label} is missing or invalid`); }
  if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1" || !parsed.port ||
      parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/") {
    fail(`${label} must be a plain http://127.0.0.1:<port> origin`);
  }
}
requireLoopback(api, "Supabase URL");
requireLoopback(app, "app URL");
if (typeof anon !== "string" || !anon || typeof service !== "string" || !service) {
  fail("local anon and service role keys are required");
}
// Next/Vitest may automatically load these files. Require a clean QA worktree.
for (const file of [".env", ".env.local", ".env.development", ".env.development.local",
  ".env.production", ".env.production.local", ".env.test", ".env.test.local"]) {
  if (existsSync(file)) fail(`remove external config from this QA checkout before running (${file})`);
}
// Intentionally do not inherit provider keys, remote URLs, payment switches, or NODE_OPTIONS.
const env = {};
for (const name of ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "TERM"]) {
  if (process.env[name]) env[name] = process.env[name];
}
Object.assign(env, {
  NEXT_PUBLIC_SUPABASE_URL: api,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: anon,
  SUPABASE_SERVICE_ROLE_KEY: service,
  PLAYWRIGHT_BASE_URL: app,
  NEXT_PUBLIC_TEST_MODE: "false",
  PLAYWRIGHT_TEST_MODE: "false",
  E2E: "false",
  PAYRAM_ENABLED: "false",
  NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED: "false",
  STRIPE_FIAT_ENABLED: "false",
});
const child = spawn(command, args, { env, stdio: "inherit", shell: false });
child.on("error", () => fail("command could not be launched"));
const forwardingHandlers = new Map();
for (const signal of ["SIGINT", "SIGTERM"]) {
  const forward = () => child.kill(signal);
  forwardingHandlers.set(signal, forward);
  process.on(signal, forward);
}
child.on("exit", (code, signal) => {
  // Restore default signal handling before reproducing the child's termination.
  // Otherwise our forwarding listener would consume the signal sent to ourselves.
  for (const [forwardedSignal, forward] of forwardingHandlers) {
    process.removeListener(forwardedSignal, forward);
  }
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
