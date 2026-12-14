import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { localEnvironment, upgrades } from "./local-stack.mjs";
const token = (role, ref) =>
  "header." + Buffer.from(JSON.stringify({ role, ref })).toString("base64url") + ".signature";
const local = {
  API_URL: "http://127.0.0.1:54321",
  DB_URL: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
  ANON_KEY: token("anon"),
  SERVICE_ROLE_KEY: token("service_role"),
};
test("exports only the three application settings", () => {
  assert.deepEqual(localEnvironment(local), {
    NEXT_PUBLIC_SUPABASE_URL: local.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: local.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: local.SERVICE_ROLE_KEY,
  });
});
test("reject remote targets, URL tricks and unsafe or mismatched keys", () => {
  for (const patch of [
    { API_URL: "https://example.supabase.co" },
    { API_URL: local.API_URL + "@example.org" },
    { API_URL: local.API_URL + "/?redirect=remote" },
    { DB_URL: "postgresql://example.org/postgres" },
    { ANON_KEY: local.SERVICE_ROLE_KEY },
    { SERVICE_ROLE_KEY: token("service_role", "remote") },
    { SERVICE_ROLE_KEY: local.SERVICE_ROLE_KEY + "\nEXTRA=value" },
    { SERVICE_ROLE_KEY: undefined },
  ])
    assert.throws(() => localEnvironment({ ...local, ...patch }));
});
test("timestamped upgrades include privacy and identity in order", () => {
  assert.deepEqual(
    upgrades()
      .slice(0, 6)
      .map((file) => file.split("_")[0]),
    [
      "20261123021538",
      "20261126160114",
      "20261203082544",
      "20261205081500",
      "20261206144916",
      "20261207130056",
    ]
  );
});
test("both jobs verify before fixtures and discard their stack", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  assert.doesNotMatch(workflow, /secrets\./);
  for (const job of ["qa-gate", "e2e-tests"]) {
    const block = workflow.split("\n  " + job + ":")[1].split(/\n  [a-z-]+:/)[0];
    assert.match(
      block,
      /supabase start.*node scripts\/ci\/local-stack.mjs.*scripts\/create-test-users.ts.*pnpm build.*supabase stop --no-backup/s
    );
  }
});
