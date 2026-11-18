#!/usr/bin/env node
// Read-only source inventory. Deliberately does not construct executable SQL.
import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
const migrations = new URL("../../migrations/", import.meta.url);
const classification = {
  "002_fix_profiles_schema_clean.sql": "manual alternative; header identifies cleaned repair variant; selection unresolved",
  "005_paywall_clean.sql": "manual alternative; SQL_EXECUTION_GUIDE.md documents fallback to original 005",
  "005_verify_paywall.sql": "diagnostic; PAYWALL_STATUS_CHECK.md",
  "024_atomic_unlock_ppv_safe.sql": "manual alternative; SAFE VERSION header; prelaunch report references it",
  "024_pre_check.sql": "diagnostic; pre-migration check header",
  "024_rollback.sql": "rollback; never forward apply",
  "029_rls_policies_only.sql": "partial alternative; policy statements only; selection unresolved",
};
const files = readdirSync(migrations).filter(name => /^\d{3}_.*\.sql$/.test(name)).sort();
const inventory = files.map(name => {
  const text = readFileSync(new URL(name, migrations), "utf8");
  return {
    name,
    sha256: createHash("sha256").update(text).digest("hex"),
    classification: classification[name] ?? "forward candidate; not an approved replay plan",
    unsupportedPolicyIfNotExists: /CREATE\s+POLICY\s+IF\s+NOT\s+EXISTS/i.test(text),
  };
});
console.log(JSON.stringify({
  directory: fileURLToPath(migrations),
  boundary: "001 through 058 source files; 039 and 057 absent; no 059–069",
  warning: "Inventory only. Duplicate numeric prefixes and historical alternatives prohibit blind glob replay.",
  files: inventory,
}, null, 2));
