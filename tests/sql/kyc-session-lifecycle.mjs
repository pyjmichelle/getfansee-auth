import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { buildEmptySchemaBootstrap } from "../../scripts/ops/build-empty-schema-bootstrap.mjs";
import { createTestDatabase, nativeSql } from "./sql-runtime.mjs";
assert.equal(nativeSql, false, "Local PGlite only: SQL_NATIVE_DATABASE_URL must be empty");
const db = await createTestDatabase();
let checks = 0;
const equal = (actual, expected) => {
  assert.deepEqual(actual, expected);
  checks++;
};
const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
const call = async (fn, args) =>
  (await db.query(`SELECT public.${fn}(${args}) AS result`)).rows[0].result;
const reserve = (user = owner) => call("reserve_kyc_session_v1", quote(user));
const finalize = (id, user = owner) =>
  call("finalize_kyc_session_v1", `${quote(user)},${quote(id)}`);
const rows = async (table) => (await db.query(`SELECT * FROM public.${table} ORDER BY 1`)).rows;
const snapshot = async () =>
  Object.fromEntries(
    await Promise.all(
      ["creator_verifications", "kyc_sessions", "kyc_events", "profiles", "creators"].map(
        async (t) => [t, await rows(t)]
      )
    )
  );
const retain = async (id, session = "new-session") =>
  db.query(
    `UPDATE kyc_session_attempts SET state='response_ready',provider_response=${quote(JSON.stringify({ session_id: session, verification_url: "https://provider.test/session", session_token: "private-token", status: "Not Started" }))}::jsonb WHERE id=${quote(id)}`
  );
try {
  await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE ROLE supabase_admin;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,raw_user_meta_data jsonb DEFAULT '{}',raw_app_meta_data jsonb DEFAULT '{}');
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT current_user::text $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE SCHEMA storage;
CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
CREATE TABLE storage.objects(id uuid PRIMARY KEY,bucket_id text,name text,owner uuid,metadata jsonb);
CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql AS $$ SELECT string_to_array($1,'/') $$;
GRANT USAGE ON SCHEMA public,auth,storage TO anon,authenticated,service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
`);
  const plan = buildEmptySchemaBootstrap();
  await db.exec(plan.sql.replace(/CREATE EXTENSION IF NOT EXISTS ("?[\w-]+"?);/g, ""));
  equal(plan.entries.length, 69);
  for (const file of [
    "20261123021538_harden_public_referral_projection.sql",
    "20261126160114_private_media_gateway.sql",
    "20261203082544_report_resolution_atomic.sql",
    "20261205081500_kyc_private_records_and_founding_guard.sql",
  ])
    await db.exec(readFileSync(`migrations/${file}`, "utf8"));

  // Remove installation defaults: the new migration must provide its own invoker ACLs.
  await db.exec(
    "REVOKE ALL ON public.kyc_sessions,public.creator_verifications,public.kyc_events FROM service_role"
  );
  const migration = readFileSync("migrations/20261207130056_kyc_session_lifecycle.sql", "utf8");
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(`INSERT INTO auth.users(id,email) VALUES ('${owner}','owner@example.test'),('${other}','other@example.test');
INSERT INTO profiles(id,email,username) VALUES ('${owner}','owner@example.test','session_owner'),('${other}','other@example.test','session_other');`);

  for (const role of ["anon", "authenticated"]) {
    await db.exec(`SET ROLE ${role}`);
    await assert.rejects(reserve(), (e) => e.code === "42501");
    checks++;
    await assert.rejects(db.query("SELECT * FROM kyc_session_attempts"), (e) => e.code === "42501");
    checks++;
    await assert.rejects(finalize(owner), (e) => e.code === "42501");
    checks++;
    await db.exec("RESET ROLE");
  }
  await db.exec("SET ROLE service_role");
  const first = await reserve();
  equal(first.outcome, "reserved");
  equal((await reserve()).outcome, "uncertain");
  equal((await rows("kyc_session_attempts")).length, 1);
  await assert.rejects(finalize(first.attempt_id));
  checks++;
  await assert.rejects(finalize(first.attempt_id, other));
  checks++;
  await retain(first.attempt_id);
  equal((await reserve()).outcome, "recover");
  const before = await snapshot();
  // Each suppressed critical write must fail and leave all identity/audit state unchanged.
  await db.exec("RESET ROLE");
  await db.exec(
    `CREATE FUNCTION public.suppress_session_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$`
  );
  for (const [table, operation] of [
    ["kyc_sessions", "INSERT"],
    ["creator_verifications", "INSERT"],
    ["kyc_events", "INSERT"],
    ["kyc_session_attempts", "UPDATE"],
  ]) {
    await db.exec(
      `CREATE TRIGGER suppress_test BEFORE ${operation} ON ${table} FOR EACH ROW EXECUTE FUNCTION suppress_session_test()`
    );
    await db.exec("SET ROLE service_role");
    await assert.rejects(finalize(first.attempt_id));
    checks++;
    equal(await snapshot(), before);
    equal((await reserve()).outcome, "recover");
    await db.exec("RESET ROLE");
    await db.exec(`DROP TRIGGER suppress_test ON ${table}`);
  }
  await db.exec("SET ROLE service_role");
  const created = await finalize(first.attempt_id);
  equal(created.outcome, "created");
  equal((await rows("kyc_events")).length, 1);
  equal((await rows("kyc_sessions")).length, 1);
  equal((await rows("creator_verifications"))[0].kyc_session_id, "new-session");
  equal((await rows("kyc_session_attempts"))[0].state, "completed");
  equal((await reserve()).outcome, "existing");
  equal((await finalize(first.attempt_id)).outcome, "existing");
  equal((await rows("kyc_events")).length, 1);
  // A new current state never gets overwritten by a stale attempt/finalizer.
  await db.exec("UPDATE creator_verifications SET status='approved'");
  equal((await reserve()).outcome, "unavailable");
  equal((await finalize(first.attempt_id)).outcome, "unavailable");
  equal((await rows("kyc_session_attempts")).length, 1);
  await db.exec("UPDATE creator_verifications SET status='declined'");
  const retry = await reserve();
  equal(retry.outcome, "reserved");
  await retain(retry.attempt_id, "retry-session");
  await db.exec("UPDATE creator_verifications SET status='approved'");
  const advanced = await snapshot();
  await assert.rejects(finalize(retry.attempt_id));
  checks++;
  equal(await snapshot(), advanced);
  equal((await reserve()).outcome, "recover");
  // UPDATE suppression cannot silently complete a retry of an existing verification.
  await db.exec("UPDATE creator_verifications SET status='declined'");
  const retryBefore = await snapshot();
  await db.exec("RESET ROLE");
  await db.exec(
    "CREATE TRIGGER suppress_test BEFORE UPDATE ON creator_verifications FOR EACH ROW EXECUTE FUNCTION suppress_session_test()"
  );
  await db.exec("SET ROLE service_role");
  await assert.rejects(finalize(retry.attempt_id));
  checks++;
  equal(await snapshot(), retryBefore);
  await db.exec("RESET ROLE");
  await db.exec("DROP TRIGGER suppress_test ON creator_verifications");
  await db.exec("SET ROLE service_role");
  // Unique open-attempt guard also rejects direct competing inserts.
  await assert.rejects(
    db.query(`INSERT INTO kyc_session_attempts(user_id,state) VALUES('${owner}','reserved')`),
    (e) => e.code === "23505"
  );
  checks++;
  // Owner-polluted current references cannot leak another session's continuation.
  await db.exec(
    `INSERT INTO creator_verifications(user_id,status,kyc_session_id) VALUES('${other}','initiated','new-session')`
  );
  await assert.rejects(reserve(other));
  checks++;
  await db.exec(
    `UPDATE creator_verifications SET kyc_session_id='legacy' WHERE user_id='${other}'`
  );
  // Old bound sessions with missing creation audits are repaired, not silently resumed.
  await db.exec(
    `INSERT INTO kyc_sessions(user_id,external_session_id,status,verification_url) VALUES('${other}','legacy','initiated','https://provider.test/legacy');`
  );
  await db.exec("RESET ROLE");
  await db.exec(
    "CREATE TRIGGER suppress_test BEFORE INSERT ON kyc_events FOR EACH ROW EXECUTE FUNCTION suppress_session_test()"
  );
  await db.exec("SET ROLE service_role");
  await assert.rejects(reserve(other));
  checks++;
  await db.exec("RESET ROLE");
  await db.exec("DROP TRIGGER suppress_test ON kyc_events");
  await db.exec("SET ROLE service_role");
  equal((await reserve(other)).outcome, "existing");
  equal((await rows("kyc_events")).filter((e) => e.external_session_id === "legacy").length, 1);
  equal((await reserve(other)).outcome, "existing");
  equal((await rows("kyc_events")).filter((e) => e.external_session_id === "legacy").length, 1);
  // Defensive NULL-provider checks even against drifted legacy NOT NULL constraints.
  for (const [table, column] of [
    ["kyc_sessions", "provider"],
    ["creator_verifications", "kyc_provider"],
  ]) {
    await db.exec("RESET ROLE");
    await db.exec(`ALTER TABLE ${table} ALTER COLUMN ${column} DROP NOT NULL;
UPDATE ${table} SET ${column}=NULL WHERE user_id='${other}'`);
    await db.exec("SET ROLE service_role");
    await assert.rejects(reserve(other));
    checks++;
    await db.exec("RESET ROLE");
    await db.exec(`UPDATE ${table} SET ${column}='didit' WHERE user_id='${other}';
ALTER TABLE ${table} ALTER COLUMN ${column} SET NOT NULL`);
    await db.exec("SET ROLE service_role");
  }
  // No automatic attachment of legacy orphan external sessions.
  await db.exec(`UPDATE creator_verifications SET status='expired' WHERE user_id='${other}';
INSERT INTO kyc_sessions(user_id,external_session_id,status) VALUES('${other}','orphan','initiated');`);
  equal((await reserve(other)).outcome, "legacy_orphan");
  equal((await rows("kyc_session_attempts")).filter((a) => a.user_id === other).length, 0);
  equal(
    (await rows("creator_verifications")).find((v) => v.user_id === other).kyc_session_id,
    "legacy"
  );
  // Snapshot includes profiles and creators: finalization never grants qualification.
  equal((await snapshot()).profiles, before.profiles);
  equal((await snapshot()).creators, before.creators);
  console.log(
    `KYC session lifecycle: ${checks} PASS (local PGlite; native concurrency/vendor NOT RUN)`
  );
} finally {
  await db.close();
}
