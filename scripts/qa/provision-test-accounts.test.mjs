import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, openSync, closeSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configFromEnvironment, withTemporaryTestAccounts } from "./provision-test-accounts.mjs";

const project = "cwrvrqstueecsssqwdys";
const config = {
  url: `https://${project}.supabase.co`,
  confirmProject: project,
  serviceKey: "sb_secret_synthetic-test-credential",
  production: false,
};
const ids = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];

function fixture(overrides = {}) {
  const requests = [];
  const deleted = [];
  const lookedUp = [];
  const factoryCalls = [];
  const admin = {
    async createUser(request) {
      requests.push(request);
      return {
        data: { user: { id: ids[requests.length - 1], ...request, email_confirmed_at: null } },
        error: null,
      };
    },
    async deleteUser(id) {
      deleted.push(id);
      return { data: {}, error: null };
    },
    async getUserById(id) {
      lookedUp.push(id);
      return { data: { user: null }, error: { status: 404 } };
    },
    ...overrides,
  };
  return {
    requests,
    deleted,
    lookedUp,
    factoryCalls,
    admin,
    factory: async (...args) => {
      factoryCalls.push(args);
      return { auth: { admin } };
    },
  };
}

for (const [name, changes] of [
  ["missing server key", { serviceKey: undefined }],
  ["public key", { serviceKey: "sb_publishable_synthetic-fixture" }],
  ["foreign host", { url: "https://example.invalid" }],
  ["host with credentials", { url: `https://synthetic@${project}.supabase.co` }],
  ["host with path", { url: `${config.url}/auth/v1` }],
  ["no isolation confirmation", { confirmProject: undefined }],
  ["production", { production: true }],
]) {
  test(`${name} is BLOCKED before factory or consumer`, async () => {
    const f = fixture();
    let consumed = false;
    const result = await withTemporaryTestAccounts(
      { ...config, ...changes },
      async () => {
        consumed = true;
        return "PASS";
      },
      f.factory
    );
    assert.equal(result.status, "BLOCKED");
    assert.equal(consumed, false);
    assert.equal(f.factoryCalls.length, 0);
    assert.equal(f.requests.length, 0);
  });
}

test("every production environment marker refuses runtime configuration", () => {
  for (const marker of ["NODE_ENV", "APP_ENV", "VERCEL_ENV"]) {
    assert.equal(configFromEnvironment({ [marker]: "production" }).production, true);
  }
});

test("a legacy service JWT belonging to another project is refused", async () => {
  const claims = Buffer.from(
    JSON.stringify({ role: "service_role", ref: "other-project" })
  ).toString("base64url");
  const f = fixture();
  const result = await withTemporaryTestAccounts(
    { ...config, serviceKey: `header.${claims}.fixture` },
    () => "PASS",
    f.factory
  );
  assert.equal(result.status, "BLOCKED");
  assert.equal(f.factoryCalls.length, 0);
});

test("no consumer means no accounts or credentials exported", async () => {
  const f = fixture();
  const result = await withTemporaryTestAccounts(config, undefined, f.factory);
  assert.equal(result.status, "BLOCKED");
  assert.equal(f.factoryCalls.length, 0);
});

test("creates distinct unverified identities, never grants roles, passes credentials only in process and precisely cleans up", async () => {
  const f = fixture();
  let retained;
  const result = await withTemporaryTestAccounts(
    config,
    async (accounts) => {
      retained = accounts;
      assert.notEqual(accounts.fan.email, accounts.creator.email);
      assert.notEqual(accounts.fan.password, accounts.creator.password);
      assert.ok(accounts.fan.password.length >= 40);
      assert.ok(accounts.creator.email.endsWith("@example.invalid"));
      return "PASS";
    },
    f.factory
  );
  assert.equal(result.status, "PASS");
  assert.equal(result.scope, "temporary-unverified-auth-users");
  assert.equal(result.emailDelivery, "NOT RUN");
  assert.equal(result.creatorAdmission, "NOT RUN");
  for (const request of f.requests) {
    assert.equal(request.email_confirm, false);
    assert.equal(request.user_metadata.role, undefined);
    assert.equal(request.app_metadata, undefined);
    assert.equal(request.user_metadata.age_verified, undefined);
    assert.equal(request.user_metadata.qa_run_id, result.runId);
    assert.ok(!JSON.stringify(result).includes(request.password));
    assert.ok(!JSON.stringify(result).includes(request.email));
  }
  assert.ok(!JSON.stringify(result).includes(config.serviceKey));
  assert.deepEqual(f.deleted, [...ids].reverse());
  assert.deepEqual(f.lookedUp, f.deleted);
  assert.equal(retained.fan.password, undefined);
  assert.equal(retained.creator.email, undefined);
});

test("second create failure cleans up only the successful first create, never the existing ID returned alongside an error", async () => {
  const f = fixture();
  const create = f.admin.createUser;
  f.admin.createUser = async (request) => {
    if (f.requests.length === 1)
      return { data: { user: { id: ids[1] } }, error: { message: "existing user" } };
    return create(request);
  };
  const result = await withTemporaryTestAccounts(
    config,
    () => assert.fail("consumer must not run"),
    f.factory
  );
  assert.equal(result.status, "FAIL");
  assert.deepEqual(f.deleted, [ids[0]]);
});

test("unrelated user response is never adopted or deleted", async () => {
  const f = fixture({
    createUser: async () => ({
      data: { user: { id: ids[0], email: "existing@example.invalid" } },
      error: null,
    }),
  });
  const result = await withTemporaryTestAccounts(config, () => "PASS", f.factory);
  assert.equal(result.status, "FAIL");
  assert.equal(f.deleted.length, 0);
  assert.equal(result.manualReviewRequired, true);
});

test("consumer exception cannot leak secrets and still removes both new users", async () => {
  const f = fixture();
  const result = await withTemporaryTestAccounts(
    config,
    (accounts) => {
      throw new Error(`${config.serviceKey} ${accounts.fan.password}`);
    },
    f.factory
  );
  assert.equal(result.status, "FAIL");
  assert.deepEqual(f.deleted, [...ids].reverse());
  assert.ok(!JSON.stringify(result).includes(config.serviceKey));
  assert.ok(!JSON.stringify(result).includes(f.requests[0].password));
});

test("creation transport exception is not retried and no existing users are searched or removed", async () => {
  let attempts = 0;
  const f = fixture({
    createUser: async () => {
      attempts++;
      throw new Error(config.serviceKey);
    },
  });
  const result = await withTemporaryTestAccounts(config, () => "PASS", f.factory);
  assert.equal(result.status, "FAIL");
  assert.equal(attempts, 1);
  assert.equal(result.manualReviewRequired, true);
  assert.equal(f.deleted.length, 0);
  assert.ok(!JSON.stringify(result).includes(config.serviceKey));
});

test("cleanup failure overrides consumer PASS and identifies only owned IDs for recovery", async () => {
  const f = fixture({ deleteUser: async () => ({ error: { message: config.serviceKey } }) });
  const result = await withTemporaryTestAccounts(config, () => "PASS", f.factory);
  assert.equal(result.status, "FAIL");
  assert.deepEqual(result.cleanupRequired, [...ids].reverse());
  assert.ok(!JSON.stringify(result).includes(config.serviceKey));
});

test("delete without confirmed absence fails cleanup", async () => {
  const f = fixture({ getUserById: async (id) => ({ data: { user: { id } }, error: null }) });
  const result = await withTemporaryTestAccounts(config, () => "PASS", f.factory);
  assert.equal(result.status, "FAIL");
  assert.deepEqual(result.cleanupRequired, [...ids].reverse());
});

test("callback cannot place arbitrary sensitive objects into report", async () => {
  const f = fixture();
  const result = await withTemporaryTestAccounts(config, (accounts) => accounts, f.factory);
  assert.equal(result.status, "FAIL");
  assert.ok(!JSON.stringify(result).includes(f.requests[0].password));
});

test("CLI with missing bindings returns BLOCKED exit 2 without SDK loading or account mutation", () => {
  const script = fileURLToPath(new URL("./provision-test-accounts.mjs", import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), "gfs-provision-cli-"));
  const stdout = join(dir, "stdout");
  const stderr = join(dir, "stderr");
  const outFd = openSync(stdout, "wx", 0o600);
  const errFd = openSync(stderr, "wx", 0o600);
  try {
    const proc = spawnSync(process.execPath, [script], {
      env: {},
      stdio: ["ignore", outFd, errFd],
    });
    assert.ifError(proc.error);
    assert.equal(proc.status, 2);
    assert.equal(JSON.parse(readFileSync(stdout, "utf8")).status, "BLOCKED");
    assert.equal(readFileSync(stderr, "utf8"), "");
  } finally {
    closeSync(outFd);
    closeSync(errFd);
    rmSync(dir, { recursive: true, force: true });
  }
});
