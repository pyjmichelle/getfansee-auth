import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildEmptySchemaBootstrap } from "../../scripts/ops/build-empty-schema-bootstrap.mjs";
import { createTestDatabase, nativeSql } from "./sql-runtime.mjs";

// This regression is intentionally local-only, including when a shell has a
// native SQL URL configured. Its acceptance evidence is PGlite, not hosted RLS.
assert.equal(nativeSql, false, "Run with SQL_NATIVE_DATABASE_URL empty");
const db = await createTestDatabase();
let checks = 0;
function equal(actual, expected) {
  assert.deepEqual(actual, expected);
  checks++;
}
async function denied(sql) {
  await assert.rejects(db.exec(sql), (error) => error.code === "42501");
  checks++;
}
const owner = "11111111-1111-4111-8111-111111111111";
const newcomer = "22222222-2222-4222-8222-222222222222";
const normal = "33333333-3333-4333-8333-333333333333";
const eventId = "44444444-4444-4444-8444-444444444444";
const sessionId = "55555555-5555-4555-8555-555555555555";
const migration = readFileSync(
  "migrations/20261205081500_kyc_private_records_and_founding_guard.sql",
  "utf8"
);
try {
  // Supabase-managed primitives only. All app schema and policies come from
  // the reviewed full bootstrap and every existing timestamped patch.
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
  ])
    await db.exec(readFileSync(`migrations/${file}`, "utf8"));
  await db.exec(`
INSERT INTO auth.users(id,email) VALUES
('${owner}','owner@example.test'),('${newcomer}','new@example.test'),('${normal}','normal@example.test');
INSERT INTO profiles(id,email,username) VALUES('${owner}','owner@example.test','kyc_owner');
INSERT INTO kyc_sessions(id,user_id,external_session_id,verification_url,session_token)
VALUES('${sessionId}','${owner}','private-session','https://provider.test/private','private-token');
INSERT INTO kyc_events(id,user_id,event_type,payload_json)
VALUES('${eventId}','${owner}','status.updated','{"document":"private-document"}');
SET ROLE authenticated; SET request.jwt.claim.sub='${owner}';
`);
  // Reproduce both defects against the complete pre-patch schema.
  equal((await db.query("SELECT session_token FROM kyc_sessions")).rows, [
    { session_token: "private-token" },
  ]);
  equal((await db.query("SELECT payload_json FROM kyc_events")).rows, [
    { payload_json: { document: "private-document" } },
  ]);
  await db.exec(`UPDATE profiles SET is_founding_creator=true WHERE id='${owner}'`);
  equal(
    (await db.query(`SELECT is_founding_creator FROM profiles WHERE id='${owner}'`)).rows[0]
      .is_founding_creator,
    true
  );
  await db.exec(
    `SET request.jwt.claim.sub='${newcomer}'; INSERT INTO profiles(id,email,username,is_founding_creator) VALUES('${newcomer}','new@example.test','kyc_new',true)`
  );
  equal(
    (await db.query(`SELECT is_founding_creator FROM profiles WHERE id='${newcomer}'`)).rows[0]
      .is_founding_creator,
    true
  );
  await db.exec(
    `RESET ROLE; UPDATE profiles SET is_founding_creator=false WHERE id='${owner}'; DELETE FROM profiles WHERE id='${newcomer}'`
  );
  // Extra grants model inherited ACLs, separately from the real reproduction.
  // Explicit column/PUBLIC privileges must also be removed by the patch.
  await db.exec(`
GRANT SELECT(session_token), INSERT(session_token), UPDATE(session_token), REFERENCES(session_token) ON kyc_sessions TO PUBLIC,anon,authenticated;
GRANT SELECT(payload_json), INSERT(payload_json), UPDATE(payload_json), REFERENCES(payload_json) ON kyc_events TO PUBLIC,anon,authenticated;
`);
  await db.exec(migration);
  await db.exec(migration); // Idempotent; no historical data or grants are reset.
  equal(
    (await db.query(`SELECT count(*)::int AS n FROM kyc_sessions WHERE id='${sessionId}'`)).rows[0]
      .n,
    1
  );
  equal(
    (await db.query(`SELECT count(*)::int AS n FROM kyc_events WHERE id='${eventId}'`)).rows[0].n,
    1
  );
  for (const role of ["anon", "authenticated"]) {
    for (const table of ["kyc_sessions", "kyc_events"]) {
      for (const privilege of [
        "SELECT",
        "INSERT",
        "UPDATE",
        "DELETE",
        "TRUNCATE",
        "REFERENCES",
        "TRIGGER",
      ]) {
        equal(
          (
            await db.query(
              `SELECT has_table_privilege('${role}','public.${table}','${privilege}') AS allowed`
            )
          ).rows[0].allowed,
          false
        );
      }
      equal(
        (
          await db.query(
            `SELECT count(*)::int AS n FROM pg_attribute WHERE attrelid='public.${table}'::regclass AND attnum>0 AND NOT attisdropped AND (has_column_privilege('${role}',attrelid,attnum,'SELECT') OR has_column_privilege('${role}',attrelid,attnum,'INSERT') OR has_column_privilege('${role}',attrelid,attnum,'UPDATE') OR has_column_privilege('${role}',attrelid,attnum,'REFERENCES'))`
          )
        ).rows[0].n,
        0
      );
    }
    equal(
      (
        await db.query(
          `SELECT has_function_privilege('${role}','public.protect_profile_founding_status()','EXECUTE') AS allowed`
        )
      ).rows[0].allowed,
      false
    );
    await db.exec(`SET ROLE ${role}; SET request.jwt.claim.sub='${owner}'`);
    await denied("SELECT session_token FROM kyc_sessions");
    await denied("SELECT payload_json FROM kyc_events");
    await denied(
      `INSERT INTO kyc_sessions(user_id,external_session_id) VALUES('${owner}','forged')`
    );
    await denied(`UPDATE kyc_sessions SET session_token='forged' WHERE id='${sessionId}'`);
    await denied(`DELETE FROM kyc_events WHERE id='${eventId}'`);
    await db.exec("RESET ROLE");
  }
  await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub='${owner}'`);
  await denied(`UPDATE profiles SET is_founding_creator=true WHERE id='${owner}'`);
  await denied(`UPDATE profiles SET role='creator' WHERE id='${owner}'`);
  await denied(`UPDATE profiles SET age_verified=true WHERE id='${owner}'`);
  await db.exec(`UPDATE profiles SET display_name='Edited owner' WHERE id='${owner}'`);
  equal(
    (await db.query(`SELECT display_name,is_founding_creator FROM profiles WHERE id='${owner}'`))
      .rows[0],
    { display_name: "Edited owner", is_founding_creator: false }
  );
  await db.exec(`SET request.jwt.claim.sub='${newcomer}'`);
  await denied(
    `INSERT INTO profiles(id,email,username,is_founding_creator) VALUES('${newcomer}','new@example.test','kyc_new',true)`
  );
  await db.exec(
    `INSERT INTO profiles(id,email,username,is_founding_creator) VALUES('${newcomer}','new@example.test','kyc_new',false)`
  );
  equal(
    (await db.query(`SELECT role,is_founding_creator FROM profiles WHERE id='${newcomer}'`))
      .rows[0],
    { role: "fan", is_founding_creator: false }
  );
  await db.exec(
    `SET request.jwt.claim.sub='${normal}'; INSERT INTO profiles(id,email,username) VALUES('${normal}','normal@example.test','kyc_normal')`
  );
  equal(
    (await db.query(`SELECT role,is_founding_creator FROM profiles WHERE id='${normal}'`)).rows[0],
    { role: "fan", is_founding_creator: false }
  );
  await db.exec("RESET ROLE; SET ROLE service_role");
  // Preserve existing service permissions rather than granting new ones.
  for (const table of ["kyc_sessions", "kyc_events"]) {
    for (const privilege of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      equal(
        (
          await db.query(
            `SELECT has_table_privilege('service_role','public.${table}','${privilege}') AS allowed`
          )
        ).rows[0].allowed,
        true
      );
    }
  }
  equal(
    (await db.query("SELECT session_token FROM kyc_sessions")).rows[0].session_token,
    "private-token"
  );
  equal(
    (await db.query("SELECT payload_json FROM kyc_events")).rows[0].payload_json.document,
    "private-document"
  );
  await db.exec(`
UPDATE kyc_sessions SET status='initiated' WHERE id='${sessionId}';
UPDATE kyc_events SET error_message='service update' WHERE id='${eventId}';
INSERT INTO kyc_sessions(user_id,external_session_id) VALUES('${owner}','service-created');
INSERT INTO kyc_events(user_id,event_type) VALUES('${owner}','service.created');
UPDATE profiles SET is_founding_creator=true WHERE id='${owner}';
`);
  equal(
    (await db.query(`SELECT status FROM kyc_sessions WHERE id='${sessionId}'`)).rows[0].status,
    "initiated"
  );
  equal(
    (await db.query(`SELECT error_message FROM kyc_events WHERE id='${eventId}'`)).rows[0]
      .error_message,
    "service update"
  );
  equal((await db.query("SELECT count(*)::int AS n FROM kyc_sessions")).rows[0].n, 2);
  equal((await db.query("SELECT count(*)::int AS n FROM kyc_events")).rows[0].n, 2);
  equal(
    (await db.query(`SELECT is_founding_creator FROM profiles WHERE id='${owner}'`)).rows[0]
      .is_founding_creator,
    true
  );
  await db.exec(`RESET ROLE; SET ROLE authenticated; SET request.jwt.claim.sub='${owner}'`);
  await denied(`UPDATE profiles SET is_founding_creator=false WHERE id='${owner}'`);
  await db.exec(`UPDATE profiles SET display_name='Edited existing founder' WHERE id='${owner}'`);
  equal(
    (await db.query(`SELECT display_name,is_founding_creator FROM profiles WHERE id='${owner}'`))
      .rows[0],
    { display_name: "Edited existing founder", is_founding_creator: true }
  );
  await db.exec("RESET ROLE");
  console.log(
    `PASS ${checks} KYC privacy checks: full 69-migration bootstrap plus all 3 prior timestamped patches; reproduced owner raw KYC reads and founding INSERT/UPDATE, then verified table/column ACL denial, founding guard, ordinary registration/editing, service-role compatibility and idempotency. Engine=PGlite; no remote database.`
  );
} finally {
  await db.close();
}
