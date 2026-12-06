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
const key = (session, status, type) =>
  createHash("sha256")
    .update(
      "didit-identity-fact:v1:" +
        [session, status, type].map((v) => `${Buffer.byteLength(v, "utf8")}:${v}`).join("")
    )
    .digest("hex");
const call = async (session = "current-用户", status = "Approved", type = "status.updated") =>
  (
    await db.query(
      `SELECT public.apply_didit_identity_fact_v1(${quote(session)},${quote(status)},${quote(type)}) AS result`
    )
  ).rows[0].result;
const rows = async (table) => (await db.query(`SELECT * FROM public.${table} ORDER BY 1`)).rows;
const snapshot = async () => ({
  verification: await rows("creator_verifications"),
  sessions: await rows("kyc_sessions"),
  receipts: await rows("kyc_identity_fact_receipts"),
  events: await rows("kyc_events"),
});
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

  const migration = readFileSync(
    "migrations/20261206144916_kyc_identity_fact_transaction.sql",
    "utf8"
  );
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(`
INSERT INTO auth.users(id,email) VALUES ('${owner}','owner@example.test'),('${other}','other@example.test');
INSERT INTO profiles(id,email,username) VALUES ('${owner}','owner@example.test','identity_owner'),('${other}','other@example.test','identity_other');
INSERT INTO kyc_sessions(user_id,external_session_id,status) VALUES ('${owner}','current-用户','initiated'),('${owner}','old','initiated'),('${other}','other','initiated');
INSERT INTO creator_verifications(user_id,status,kyc_session_id) VALUES ('${owner}','initiated','current-用户'),('${other}','initiated','other');
-- Old non-atomic processed markers are neither migrated nor considered completion proof.
INSERT INTO webhook_events(provider,event_id,payload_hash) VALUES ('didit','legacy-processed','old');
`);
  // Discover actual referral tables from the full bootstrap, including future additions.
  const referralTables = (
    await db.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'creator_referral_%' ORDER BY tablename"
    )
  ).rows.map((r) => r.tablename);
  const sideEffects = async () =>
    Object.fromEntries(
      await Promise.all(
        ["profiles", "creators", ...referralTables].map(async (t) => [t, await rows(t)])
      )
    );
  const baseline = await sideEffects();
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`SET ROLE ${role}`);
    await assert.rejects(call(), (e) => e.code === "42501");
    checks++;
    await assert.rejects(
      db.query("SELECT * FROM kyc_identity_fact_receipts"),
      (e) => e.code === "42501"
    );
    checks++;
    await db.exec("RESET ROLE");
  }
  equal(
    (
      await db.query(
        "SELECT prosecdef,proconfig FROM pg_proc WHERE oid='public.apply_didit_identity_fact_v1(text,text,text)'::regprocedure"
      )
    ).rows[0],
    { prosecdef: false, proconfig: ["search_path=pg_catalog, pg_temp"] }
  );
  for (const privilege of ["UPDATE", "DELETE"]) {
    equal(
      (
        await db.query(
          `SELECT has_table_privilege('service_role','public.kyc_identity_fact_receipts','${privilege}') AS allowed`
        )
      ).rows[0].allowed,
      false
    );
  }
  // Real database triggers fail each stage. Statement rollback must undo earlier writes,
  // including a successful verification update before a session/audit failure.
  for (const table of [
    "kyc_identity_fact_receipts",
    "creator_verifications",
    "kyc_sessions",
    "kyc_events",
  ]) {
    for (const suppress of [false, true]) {
      await db.exec(`CREATE OR REPLACE FUNCTION public.inject_identity_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${suppress ? "RETURN NULL;" : "RAISE EXCEPTION 'injected identity failure';"} END; $$;
CREATE TRIGGER inject_identity_failure BEFORE ${["kyc_events", "kyc_identity_fact_receipts"].includes(table) ? "INSERT" : "UPDATE"} ON public.${table} FOR EACH ROW EXECUTE FUNCTION public.inject_identity_failure();`);
      const before = await snapshot();
      await db.exec("SET ROLE service_role");
      await assert.rejects(call());
      checks++;
      await db.exec("RESET ROLE");
      equal(await snapshot(), before);
      equal(await sideEffects(), baseline);
      await db.exec(`DROP TRIGGER inject_identity_failure ON public.${table}`);
    }
  }
  await db.exec("SET ROLE service_role");
  const approved = await call();
  equal(approved, {
    outcome: "applied",
    fact_key: key("current-用户", "Approved", "status.updated"),
    reason: null,
  });
  equal(await call(), { outcome: "duplicate", fact_key: approved.fact_key });
  await db.exec("RESET ROLE");
  equal(
    (
      await db.query(
        `SELECT status,kyc_age_verified FROM creator_verifications WHERE user_id='${owner}'`
      )
    ).rows[0],
    { status: "approved", kyc_age_verified: false }
  );
  equal(
    (await db.query("SELECT status FROM kyc_sessions WHERE external_session_id='current-用户'"))
      .rows[0].status,
    "approved"
  );
  equal((await rows("kyc_events")).length, 1);
  equal((await rows("kyc_identity_fact_receipts")).length, 1);
  equal(await sideEffects(), baseline);
  const currentBefore = await rows("creator_verifications");
  const sessionsBefore = await rows("kyc_sessions");
  for (const [session, status, type, reason] of [
    ["old", "Approved", "status.updated", "superseded_session"],
    ["current-用户", "Declined", "status.updated", "invalid_transition"],
    ["current-用户", "In Progress", "status.updated", "invalid_transition"],
    ["current-用户", "Mystery", "status.updated", "unknown_status"],
    ["current-用户", "Approved", "data.updated", "unsupported_event"],
    ["current-用户", "Approved", "user.status.updated", "unsupported_event"],
  ]) {
    await db.exec("SET ROLE service_role");
    equal((await call(session, status, type)).reason, reason);
    equal((await call(session, status, type)).outcome, "duplicate");
    await db.exec("RESET ROLE");
    equal(await rows("creator_verifications"), currentBefore);
    equal(await rows("kyc_sessions"), sessionsBefore);
    const event = (
      await db.query(
        `SELECT * FROM kyc_events WHERE external_session_id=${quote(session)} AND error_message=${quote(reason)}`
      )
    ).rows;
    assert.ok(event.length);
    checks++;
  }
  equal(await sideEffects(), baseline);
  equal(
    (await db.query(`SELECT status FROM creator_verifications WHERE user_id='${other}'`)).rows[0]
      .status,
    "initiated"
  );
  // Missing local session/current and ambiguous local workflow are hard failures,
  // with no receipts; an unsigned owner cannot be supplied to this RPC.
  for (const defect of ["unknown", "missing-current", "ambiguous", "wrong-provider"]) {
    if (defect === "missing-current")
      await db.exec(`DELETE FROM creator_verifications WHERE user_id='${other}'`);
    if (defect === "ambiguous")
      await db.exec(
        `INSERT INTO age_assurance_checks(id,provider,provider_session_id,country,required_tier,method,status) VALUES(gen_random_uuid(),'didit','other','US','document','document','pending')`
      );
    if (defect === "wrong-provider")
      await db.exec("UPDATE kyc_sessions SET provider='other' WHERE external_session_id='other'");
    const before = await snapshot();
    await db.exec("SET ROLE service_role");
    await assert.rejects(call(defect === "unknown" ? "unknown" : "other"));
    checks++;
    await db.exec("RESET ROLE");
    equal(await snapshot(), before);
    if (defect === "missing-current")
      await db.exec(
        `INSERT INTO creator_verifications(user_id,status,kyc_session_id) VALUES('${other}','initiated','other')`
      );
    if (defect === "ambiguous")
      await db.exec("DELETE FROM age_assurance_checks WHERE provider_session_id='other'");
  }
  // Every allowed edge is exercised in SQL, not only mirrored application tests.
  for (const [before, nexts] of [
    [
      "initiated",
      [
        ["In Progress", "in_progress"],
        ["In Review", "submitted"],
        ["Approved", "approved"],
        ["Declined", "declined"],
        ["Expired", "expired"],
      ],
    ],
    [
      "in_progress",
      [
        ["In Review", "submitted"],
        ["Approved", "approved"],
        ["Declined", "declined"],
        ["Abandoned", "expired"],
      ],
    ],
    [
      "submitted",
      [
        ["Approved", "approved"],
        ["Declined", "declined"],
        ["Expired", "expired"],
      ],
    ],
  ]) {
    for (const [external, internal] of nexts) {
      const session = `edge-${before}-${internal}`;
      await db.exec(`INSERT INTO kyc_sessions(user_id,external_session_id,status) VALUES('${other}',${quote(session)},${quote(before)});
UPDATE creator_verifications SET status=${quote(before)},kyc_session_id=${quote(session)} WHERE user_id='${other}'; SET ROLE service_role`);
      equal((await call(session, external)).outcome, "applied");
      await db.exec("RESET ROLE");
      equal(
        (await db.query(`SELECT status FROM creator_verifications WHERE user_id='${other}'`))
          .rows[0].status,
        internal
      );
    }
  }
  await db.exec(`UPDATE creator_verifications SET kyc_session_id='other' WHERE user_id='${other}'`);
  // A declined terminal fact also cannot be flipped by a later approval.
  await db.exec(
    `UPDATE kyc_sessions SET provider='didit',status='declined' WHERE external_session_id='other'; UPDATE creator_verifications SET status='declined' WHERE user_id='${other}'; SET ROLE service_role`
  );
  equal((await call("other")).reason, "invalid_transition");
  await db.exec("RESET ROLE");
  equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM webhook_events WHERE provider='didit' AND event_id='legacy-processed'"
      )
    ).rows[0].n,
    1
  );
  equal(await sideEffects(), baseline);
  console.log(
    `PASS ${checks} identity transaction checks; full 69-migration bootstrap + all 4 prior timestamped patches; real PGlite statement rollback/retry/dedupe, failure injection, binding, transition, ACL and zero qualification side effects. Native cross-connection concurrency remains unverified. No remote database.`
  );
} finally {
  await db.close();
}
