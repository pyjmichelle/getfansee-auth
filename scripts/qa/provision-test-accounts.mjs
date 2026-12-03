#!/usr/bin/env node
// Isolated, ephemeral Auth fixtures only. No dotenv, SQL, role/KYC changes or mail.
// Import withTemporaryTestAccounts(config, async accounts => { ...; return "PASS"; }).
// Credentials exist only during the callback. The callback must sign out any sessions
// and remove its exact owned application fixtures before returning. Auth deletion
// alone does not revoke previously issued JWTs. No credentials are printed or saved.
// Both identities start unverified and with the normal default application role:
// "creator" below is a test scenario label, never an authorization grant.
import { randomBytes, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const PROJECT = "cwrvrqstueecsssqwdys";
const URL = `https://${PROJECT}.supabase.co`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function configFromEnvironment(env = process.env) {
  return {
    url: env.GETFANSEE_QA_SUPABASE_URL || URL,
    confirmProject: env.GETFANSEE_QA_PROJECT_CONFIRM,
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
    production: [env.NODE_ENV, env.APP_ENV, env.VERCEL_ENV].includes("production"),
  };
}

function validServiceKey(key) {
  if (typeof key !== "string") return false;
  if (/^sb_secret_[A-Za-z0-9_-]+$/.test(key)) return true;
  try {
    const parts = key.split(".");
    if (parts.length !== 3) return false;
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    return claims.role === "service_role" && claims.ref === PROJECT;
  } catch {
    return false;
  }
}

export function preflight(config) {
  return (
    config?.url === URL &&
    config.confirmProject === PROJECT &&
    config.production === false &&
    validServiceKey(config.serviceKey)
  );
}

async function defaultFactory(url, key) {
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export async function withTemporaryTestAccounts(config, useAccounts, factory = defaultFactory) {
  const checks = [];
  const created = [];
  const cleanupRequired = [];
  const accounts = {};
  const runId = randomUUID();
  let manualReviewRequired = false;
  let creationInFlight = false;
  const record = (name, status) => checks.push({ name, status });
  const result = (status) => ({
    scope: "temporary-unverified-auth-users",
    runId,
    status,
    checks,
    emailDelivery: "NOT RUN",
    creatorAdmission: "NOT RUN",
    manualReviewRequired,
    ...(cleanupRequired.length ? { cleanupRequired } : {}),
  });
  if (!preflight(config)) {
    record("isolated target, explicit project confirmation and server credential", "BLOCKED");
    return result("BLOCKED");
  }
  // Without a consumer there is no reason to create short-lived accounts at all.
  if (typeof useAccounts !== "function") {
    record("in-process test consumer required; credentials are never exported", "BLOCKED");
    return result("BLOCKED");
  }
  let admin;
  let outcome = "FAIL";
  try {
    admin = (await factory(config.url, config.serviceKey)).auth.admin;
    for (const scenario of ["fan", "creator"]) {
      const email = `gfs-qa-${scenario}-${runId}@example.invalid`;
      const password = randomBytes(32).toString("base64url");
      creationInFlight = true;
      const response = await admin.createUser({
        email,
        password,
        email_confirm: false,
        user_metadata: { qa_run_id: runId, qa_scenario: scenario },
      });
      creationInFlight = false;
      // Never fall back to listing, adopting, updating or deleting an existing user.
      if (response.error || !UUID.test(response.data?.user?.id || "")) {
        manualReviewRequired = true;
        record(`${scenario} new Auth identity`, "FAIL");
        throw new Error("Creation refused");
      }
      const user = response.data.user;
      if (user.email !== email || user.user_metadata?.qa_run_id !== runId) {
        manualReviewRequired = true;
        record(
          `${scenario} creation ownership could not be confirmed; no deletion attempted`,
          "FAIL"
        );
        throw new Error("Creation ownership unconfirmed");
      }
      created.push(user.id);
      if (user.email_confirmed_at || created.length !== new Set(created).size) {
        record(`${scenario} fresh unverified identity response`, "FAIL");
        throw new Error("Unexpected identity state");
      }
      accounts[scenario] = { id: user.id, email, password };
      record(`${scenario} new unverified identity; scenario is not a role grant`, "PASS");
    }
    // Only a status is accepted; provider errors or callback objects never enter output.
    const status = await useAccounts(accounts);
    outcome = ["PASS", "FAIL", "BLOCKED"].includes(status) ? status : "FAIL";
    record("in-process test consumer", outcome);
  } catch {
    if (creationInFlight) manualReviewRequired = true;
    record("provisioning or consumer failed; no automatic creation retry", "FAIL");
  } finally {
    for (const id of [...new Set(created)].reverse()) {
      let removed = false;
      try {
        const deletion = await admin.deleteUser(id);
        const absence = await admin.getUserById(id);
        removed = !deletion.error && !!absence.error && Number(absence.error.status) === 404;
      } catch {
        // Provider error strings can contain credentials or request details.
      }
      record("exact newly created Auth identity cleanup confirmed", removed ? "PASS" : "FAIL");
      if (!removed) {
        outcome = "FAIL";
        cleanupRequired.push(id);
      }
    }
    // Best-effort release of references, not a secure-memory erasure guarantee.
    for (const account of Object.values(accounts)) {
      account.password = undefined;
      account.email = undefined;
    }
  }
  return result(outcome);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // CLI intentionally performs preflight only; imported callbacks keep credentials
  // inside a single controlled process rather than exporting a password file.
  const output = await withTemporaryTestAccounts(configFromEnvironment());
  console.log(JSON.stringify(output));
  process.exitCode = output.status === "PASS" ? 0 : output.status === "BLOCKED" ? 2 : 1;
}
