import { testCreatorArchive } from "./creator-archive.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createTestDatabase, nativeSql } from "./sql-runtime.mjs";
import { buildEmptySchemaBootstrap } from "../../scripts/ops/build-empty-schema-bootstrap.mjs";

import { expansion, gatewayRemainder } from "../../scripts/ops/media-rollout.mjs";

const db = await createTestDatabase();
// Emulate only Supabase-managed auth/storage primitives. All application
// tables, functions, views and policies come from the repository migration plan.
await db.exec(`
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role BYPASSRLS; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='supabase_admin') THEN CREATE ROLE supabase_admin; END IF;
END; $$;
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
// Reproduce why059's schema-only revoke cannot remove global PUBLIC EXECUTE.
await db.exec(
  "ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC; CREATE FUNCTION public.qa_legacy_default_probe() RETURNS integer LANGUAGE sql SECURITY DEFINER AS 'SELECT 1'"
);
assert.equal(
  (
    await db.query(
      "SELECT has_function_privilege('anon','public.qa_legacy_default_probe()','EXECUTE') AS allowed"
    )
  ).rows[0].allowed,
  true
);
await db.exec("DROP FUNCTION public.qa_legacy_default_probe()");
const plan = buildEmptySchemaBootstrap();
const query = nativeSql
  ? plan.sql
  : plan.sql.replace(/CREATE EXTENSION IF NOT EXISTS ("?[\w-]+"?);/g, "");
await db.exec(query);
assert.equal(plan.entries.length, 69);
assert.equal(
  (await db.query("SELECT COUNT(*) AS n FROM pg_tables WHERE schemaname='public'")).rows[0].n,
  47
);
assert.equal(
  (
    await db.query(
      "SELECT COUNT(*) AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND NOT c.relrowsecurity"
    )
  ).rows[0].n,
  0
);
const fan = "11111111-1111-4111-8111-111111111111",
  creator = "22222222-2222-4222-8222-222222222222",
  admin = "33333333-3333-4333-8333-333333333333";
await db.exec(`INSERT INTO auth.users(id,email) VALUES ('${fan}','e2e+fan@example.test'),('${creator}','e2e+creator@example.test'),('${admin}','e2e+admin@example.test');
INSERT INTO profiles(id,email,display_name,username,role) VALUES ('${fan}','e2e+fan@example.test','QA Fan','qa_fan','fan'),('${creator}','e2e+creator@example.test','QA Creator','qa_creator','creator'),('${admin}','e2e+admin@example.test','QA Admin','qa_admin','admin');`);
assert.equal(
  (await db.query(`SELECT subscription_price_cents FROM profiles WHERE id='${creator}'`)).rows[0]
    .subscription_price_cents,
  0
);
await db.exec(`UPDATE profiles SET subscription_price_cents=1200 WHERE id='${creator}'`);
await assert.rejects(
  db.exec(`UPDATE profiles SET subscription_price_cents=-1 WHERE id='${creator}'`)
);
await assert.rejects(
  db.exec(`UPDATE profiles SET subscription_price_cents=NULL WHERE id='${creator}'`)
);
await db.exec(
  `BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${fan}',true);`
);
await assert.rejects(db.exec(`UPDATE profiles SET role='admin' WHERE id='${fan}'`));
await db.exec("ROLLBACK");
await db.exec("SET ROLE anon");
await assert.rejects(db.query("SELECT email FROM public.profiles"));
const publicCreator = await db.query(
  "SELECT id,display_name,username FROM public_creator_profiles WHERE username='qa_creator'"
);
assert.equal(publicCreator.rows[0].id, creator);
await assert.rejects(db.query("SELECT email FROM public_creator_profiles"));
await db.exec("RESET ROLE");
const newcomer = "44444444-4444-4444-8444-444444444444";
await db.exec(`INSERT INTO auth.users(id,email) VALUES('${newcomer}','e2e+new@example.test')`);
await db.exec(
  `BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${newcomer}',true); INSERT INTO profiles(id,email,username) VALUES('${newcomer}','e2e+new@example.test','qa_new');`
);
assert.equal(
  (await db.query(`SELECT email FROM profiles WHERE id='${newcomer}'`)).rows[0].email,
  "e2e+new@example.test"
);
assert.equal((await db.query(`SELECT email FROM profiles WHERE id='${creator}'`)).rows.length, 0);
await db.exec("ROLLBACK");
// Verify the paid path against the full app schema, not only a hand-built fixture.
assert.equal(
  (
    await db.query(
      `SELECT (recharge_wallet('${fan}',5000,'full-schema-funding')->>'success')::boolean AS ok`
    )
  ).rows[0].ok,
  true
);
const purchase = (
  await db.query(
    `SELECT spend_wallet_on_subscription('${fan}','${creator}',1,0,'full-schema-subscription',30,NULL,NULL,now()) AS result`
  )
).rows[0].result;
assert.equal(purchase.success, true, JSON.stringify(purchase));
assert.equal(purchase.gross_amount_cents, 1200);
assert.equal(
  (await db.query(`SELECT available_balance_cents FROM wallet_accounts WHERE user_id='${fan}'`))
    .rows[0].available_balance_cents,
  3800
);
await db.exec(
  "CREATE FUNCTION public.qa_future_function_probe() RETURNS integer LANGUAGE sql SECURITY DEFINER AS 'SELECT 1'"
);
assert.equal(
  (
    await db.query(
      "SELECT has_function_privilege('anon','public.qa_future_function_probe()','EXECUTE') AS allowed"
    )
  ).rows[0].allowed,
  false
);
assert.equal(
  (
    await db.query(
      "SELECT has_function_privilege('authenticated','public.qa_future_function_probe()','EXECUTE') AS allowed"
    )
  ).rows[0].allowed,
  false
);
assert.equal(
  (
    await db.query(
      "SELECT has_function_privilege('service_role','public.qa_future_function_probe()','EXECUTE') AS allowed"
    )
  ).rows[0].allowed,
  true
);
await db.exec("DROP FUNCTION public.qa_future_function_probe()");
assert.equal(
  (
    await db.query(
      "SELECT has_function_privilege('anon','public.cleanup_old_webhook_events(integer)','EXECUTE') AS allowed"
    )
  ).rows[0].allowed,
  false
);
assert.equal(
  (
    await db.query(
      "SELECT has_function_privilege('authenticated','public.cleanup_old_webhook_events(integer)','EXECUTE') AS allowed"
    )
  ).rows[0].allowed,
  false
);
const posture = readFileSync("scripts/ops/verify-financial-security.sql", "utf8").replace(
  /^\\set .*$/gm,
  ""
);
await db.exec(posture);
// Supabase-managed owners' default grants must not be mistaken for this app's.
await db.exec(
  "ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon"
);
await db.exec(posture);
for (const scope of ["", "IN SCHEMA public"]) {
  await db.exec(
    `BEGIN; ALTER DEFAULT PRIVILEGES ${scope} GRANT EXECUTE ON FUNCTIONS TO authenticated;`
  );
  await assert.rejects(db.exec(posture), /future public-schema/);
  await db.exec("ROLLBACK");
}

assert.equal(
  (await db.query("SELECT COUNT(*) AS n FROM reconciliation_report() WHERE difference<>0")).rows[0]
    .n,
  0
);
await assert.rejects(db.exec(query), /empty isolated/);
await db.exec("ROLLBACK");
assert.equal(
  (await db.query(`SELECT available_balance_cents FROM wallet_accounts WHERE user_id='${fan}'`))
    .rows[0].available_balance_cents,
  3800
);
const paidPost = "55555555-5555-4555-8555-555555555555";
await db.exec(
  `INSERT INTO profiles(id,email,username) VALUES('${newcomer}','e2e+new@example.test','qa_new'); INSERT INTO posts(id,creator_id,title,content,visibility,review_status) VALUES('${paidPost}','${creator}','Paid','Protected','subscribers','approved'); INSERT INTO post_comments(post_id,user_id,content) VALUES('${paidPost}','${fan}','Paid comment'); SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${newcomer}',false);`
);
assert.equal(
  (await db.query(`SELECT * FROM post_comments WHERE post_id='${paidPost}'`)).rows.length,
  0
);
await assert.rejects(
  db.exec(
    `INSERT INTO post_comments(post_id,user_id,content) VALUES('${paidPost}','${newcomer}','No access')`
  )
);
await db.exec(`SELECT set_config('request.jwt.claim.sub','${fan}',false)`);
assert.equal(
  (await db.query(`SELECT * FROM post_comments WHERE post_id='${paidPost}'`)).rows.length,
  1
);
await assert.rejects(
  db.exec(
    `INSERT INTO post_comments(post_id,user_id,content) VALUES('${paidPost}','${creator}','Forged author')`
  )
);
await db.exec(
  `INSERT INTO post_comments(post_id,user_id,content) VALUES('${paidPost}','${fan}','Own authorized comment'); SELECT set_config('request.jwt.claim.sub','${creator}',false);`
);
assert.equal((await db.query(`SELECT email FROM profiles WHERE id='${fan}'`)).rows.length, 0);
assert.equal(
  (await db.query(`SELECT display_name FROM public_profile_labels WHERE id='${fan}'`)).rows[0]
    .display_name,
  "QA Fan"
);
await db.exec("RESET ROLE");
// Preserve every baseline assertion above, then exercise the timestamped patches
// against the actual application schema, including its profile/post triggers.
const tipMigration = "20261222070000_creator_tip_settings_api_writes.sql";
const archiveMigration = "20261221030000_creator_archive.sql";
const upgrades = [
  "20261123021538_harden_public_referral_projection.sql",
  "20261126160114_private_media_gateway.sql",
  "20261203082544_report_resolution_atomic.sql",
  "20261205081500_kyc_private_records_and_founding_guard.sql",
  "20261206144916_kyc_identity_fact_transaction.sql",
  "20261207130056_kyc_session_lifecycle.sql",
  "20261214040000_creator_post_requests.sql",
  "20261218090000_creator_post_drafts.sql",
  "20261220010000_creator_draft_media.sql",
  "20261221021500_archive_read_preparation.sql",
];
assert.deepEqual(
  readdirSync("migrations")
    .filter((name) => /^[0-9]{14}_.*\.sql$/.test(name))
    .sort(),
  [...upgrades, archiveMigration, tipMigration]
);
// Exercise a production-shaped staged rollout in a rollback-only transaction.
// Then run the unchanged full upgrade stream below, starting from the same base.
const textDraft = readFileSync("migrations/20261218090000_creator_post_drafts.sql", "utf8")
  .replace(/^BEGIN;/, "")
  .replace(/COMMIT;\s*$/, "");
const legacyAccess = async () =>
  (
    await db.query(`SELECT relname,relacl::text AS acl
  FROM pg_class WHERE oid IN ('public.posts'::regclass,'public.post_media'::regclass,'storage.objects'::regclass)
  ORDER BY relname`)
  ).rows;
const beforeExpansion = await legacyAccess();
await db.exec("BEGIN;" + textDraft);
const oldSave = `SELECT creator_post_draft('${creator}','save',NULL,'{"title":"before upgrade","content":""}') AS draft`;
const previousDraft = (await db.query(oldSave)).rows[0].draft;
await db.exec(expansion);
assert.deepEqual(await legacyAccess(), beforeExpansion);
assert.deepEqual(
  (await db.query(`SELECT creator_post_draft('${creator}','read',NULL,NULL) AS draft`)).rows[0]
    .draft,
  previousDraft
);
assert.equal(
  (await db.query("SELECT to_regclass('public.media_upload_issuances') AS name")).rows[0].name,
  null
);
await db.exec(gatewayRemainder);
assert.equal(
  (
    await db.query(
      "SELECT to_regprocedure('public.commit_media_post(uuid,uuid,jsonb,uuid[])') IS NOT NULL AS present"
    )
  ).rows[0].present,
  true
);
await db.exec("ROLLBACK");
assert.equal(
  (await db.query("SELECT to_regclass('public.media_uploads') AS name")).rows[0].name,
  null
);

for (const migration of upgrades) {
  await db.exec(readFileSync(`migrations/${migration}`, "utf8"));
}
assert.equal(
  (await db.query(`SELECT archived_at FROM posts WHERE id='${paidPost}'`)).rows[0].archived_at,
  null
);
await assert.rejects(
  db.exec(`UPDATE posts SET archived_at = now() WHERE id='${paidPost}'`),
  /posts_archive_writes_disabled/
);
await db.exec(readFileSync(`migrations/${archiveMigration}`, "utf8"));
await db.exec(readFileSync(`migrations/${tipMigration}`, "utf8"));
for (const client of ["anon", "authenticated"]) {
  await db.exec(`SET ROLE ${client}; SELECT set_config('request.jwt.claim.sub','${fan}',false)`);
  await db.query("SELECT enabled FROM creator_tip_settings LIMIT 1");
  await assert.rejects(
    db.exec(`INSERT INTO creator_tip_settings(creator_id) VALUES ('${fan}')`),
    /permission denied/
  );
  await assert.rejects(
    db.exec("UPDATE creator_tip_settings SET enabled=false"),
    /permission denied/
  );
  await db.exec("RESET ROLE");
}
await db.exec("BEGIN; SET LOCAL ROLE service_role");
await db.exec(
  `INSERT INTO creator_tip_settings(creator_id) VALUES ('${fan}') ON CONFLICT (creator_id) DO UPDATE SET enabled=true`
);
await db.exec(`UPDATE creator_tip_settings SET enabled=false WHERE creator_id='${fan}'`);
assert.equal(
  (await db.query(`SELECT enabled FROM creator_tip_settings WHERE creator_id='${fan}'`)).rows[0]
    .enabled,
  false
);
await db.exec("ROLLBACK");
// Verify owner and Fan projections after a real upgrade with pre-existing accounts.
await db.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${fan}',false)`);
await assert.rejects(db.exec(`UPDATE profiles SET role='creator' WHERE id='${fan}'`));
await db.exec("RESET ROLE; SET ROLE service_role");
assert.equal((await db.query(`SELECT role FROM profiles WHERE id='${fan}'`)).rows[0].role, "fan");
const attemptId = "dab07771-1111-4111-8111-111111111111";
const publish = `SELECT create_post_once('${creator}','${attemptId}','{"content":"review","visibility":"free"}',ARRAY[]::uuid[],false) AS id`;
assert.equal((await db.query(publish.replace("false)", "true)"))).rows[0].id, null);
await db.exec("BEGIN");
const receipt = (await db.query(publish)).rows[0].id;
if (nativeSql) {
  const peer = await db.connectSibling();
  try {
    await peer.exec("SET ROLE service_role");
    const retry = peer.query(publish);
    await db.exec("COMMIT");
    assert.equal((await retry).rows[0].id, receipt);
  } finally {
    await peer.close();
  }
} else await db.exec("COMMIT");
assert.equal((await db.query(publish)).rows[0].id, receipt);
assert.equal((await db.query(publish.replace("false)", "true)"))).rows[0].id, receipt);
await assert.rejects(db.query(publish.replace("review", "different")), { code: "GF409" });
assert.equal(
  (
    await db.query(
      `SELECT count(*)::int AS n FROM posts WHERE creator_id='${creator}' AND content='review'`
    )
  ).rows[0].n,
  1
);
await db.exec("RESET ROLE; SET ROLE authenticated");
await assert.rejects(db.query(publish), { code: "42501" });
await assert.rejects(db.query("SELECT * FROM creator_post_requests"), { code: "42501" });
async function checkAudience(status) {
  await db.exec(
    `RESET ROLE; SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${creator}',false)`
  );
  const query = `SELECT review_status FROM posts WHERE id='${receipt}'`;
  assert.deepEqual((await db.query(query)).rows, [{ review_status: status }]);
  await assert.rejects(db.exec(`UPDATE posts SET review_status='approved' WHERE id='${receipt}'`));
  await assert.rejects(db.query(`SELECT rejection_reason FROM posts WHERE id='${receipt}'`));
  await db.exec(`SELECT set_config('request.jwt.claim.sub','${fan}',false)`);
  assert.deepEqual(
    (await db.query(query)).rows,
    status === "approved" ? [{ review_status: status }] : []
  );
  await db.exec("RESET ROLE; SET ROLE service_role");
}
await checkAudience("pending");
for (const status of ["rejected", "approved"]) {
  await db.exec(`UPDATE posts SET review_status='${status}' WHERE id='${receipt}'`);
  await checkAudience(status);
}
await db.exec(
  `SELECT commit_media_post('${creator}','${receipt}','{"content":"revised"}',ARRAY[]::uuid[])`
);
await checkAudience("pending");
await db.exec("RESET ROLE");
// Private text drafts are never posts and do not share the post lifecycle.
{
  const read = `SELECT creator_post_draft('${creator}','read',NULL,NULL) AS draft`;
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`SET ROLE ${role}`);
    await assert.rejects(db.query(read), { code: "42501" });
    await assert.rejects(db.query("SELECT * FROM creator_post_drafts"), { code: "42501" });
    await db.exec("RESET ROLE");
  }
  await db.exec("SET ROLE service_role");
  await assert.rejects(db.query(read.replace(creator, fan)), { code: "GF403" });
  assert.equal((await db.query(read)).rows[0].draft, null);
  const count = "SELECT count(*) AS n FROM posts";
  const before = (await db.query(count)).rows[0].n;
  const save = (version = "NULL") =>
    `SELECT creator_post_draft('${creator}','save',${version},'{"title":"private draft","content":"","visibility":"free","priceCents":null,"previewEnabled":false,"watermarkEnabled":false,"tagIds":[]}') AS draft`;
  const initial = (await db.query(save())).rows[0].draft;
  assert.equal(initial.title, "private draft");
  assert.deepEqual((await db.query(read)).rows[0].draft, initial);
  await assert.rejects(db.query(save()), { code: "GF409" });
  const update = save(`'${initial.version}'`);
  await db.exec("BEGIN");
  const next = (await db.query(update)).rows[0].draft;
  assert.notEqual(next.version, initial.version);
  if (nativeSql) {
    const peer = await db.connectSibling();
    try {
      await peer.exec("SET ROLE service_role");
      const stale = assert.rejects(peer.query(update), { code: "GF409" });
      await db.exec("COMMIT");
      await stale;
    } finally {
      await peer.close();
    }
  } else await db.exec("COMMIT");
  await assert.rejects(db.query(update), { code: "GF409" });
  const remove = (version) =>
    `SELECT creator_post_draft('${creator}','delete','${version}',NULL) AS removed`;
  await assert.rejects(db.query(remove(initial.version)), { code: "GF409" });
  assert.deepEqual((await db.query(read)).rows[0].draft, next);
  assert.equal((await db.query(remove(next.version))).rows[0].removed, true);
  assert.equal((await db.query(read)).rows[0].draft, null);
  await assert.rejects(db.query(update), { code: "GF409" });
  assert.equal((await db.query(count)).rows[0].n, before);
  await db.exec("RESET ROLE");
}
// Retention is scoped to the current creator and the exact saved media set.
{
  const [image, video, other, pending, expired, missing] = Array.from(
    { length: 6 },
    (_, i) => `acacacac-1111-4111-8111-11111111111${i}`
  );
  await db.exec("SET ROLE service_role");
  for (const id of [image, video, other, pending, expired]) {
    const owner = id === other ? fan : creator;
    const extension = id === video ? "mp4" : "jpg";
    await db.exec(`INSERT INTO media_uploads(id,owner_id,object_path,file_name,file_size,mime_type,state,expires_at)
      VALUES('${id}','${owner}','${owner}/pending/${id}/source.${extension}','file.${extension}',42,
        '${id === video ? "video/mp4" : "image/jpeg"}','${id === pending ? "pending" : "ready"}',
        now() + interval '${id === expired ? "-1" : "1"} hour')`);
  }
  const read = async () =>
    (await db.query(`SELECT creator_post_draft('${creator}','read',NULL,NULL) d`)).rows[0].d;
  const save = (ids, version = null) => {
    const payload = JSON.stringify({
      title: "private media",
      content: "",
      visibility: "free",
      priceCents: null,
      previewEnabled: false,
      watermarkEnabled: true,
      tagIds: [],
      uploadIds: ids,
    });
    return `SELECT creator_post_draft('${creator}','save',${version ? `'${version}'` : "NULL"},'${payload}') d`;
  };
  const remove = (version) => `SELECT creator_post_draft('${creator}','delete','${version}',NULL)`;
  const retained = (id) =>
    db
      .query(
        `SELECT draft_position,expires_at > now()+interval '1 year' retained,state FROM media_uploads WHERE id='${id}'`
      )
      .then((result) => result.rows[0]);
  const initial = (await db.query(save([video, image]))).rows[0].d;
  assert.deepEqual(await read(), initial);
  assert.deepEqual(initial.mediaFiles[0], {
    uploadId: video,
    url: `/api/media/uploads/${video}`,
    type: "video",
    fileName: "file.mp4",
    fileSize: 42,
    mimeType: "video/mp4",
  });
  assert.deepEqual(await retained(image), { draft_position: 2, retained: true, state: "ready" });
  for (const ids of [
    [other],
    [image, other],
    [expired],
    [missing],
    [pending],
    [image, image],
    Array(11).fill(video),
    ["invalid"],
    null,
  ]) {
    await assert.rejects(db.query(save(ids, initial.version)), { code: "GF422" });
  }
  await assert.rejects(db.query(save(undefined, initial.version)), { code: "GF409" });
  await assert.rejects(db.query(`UPDATE media_uploads SET state='deleting' WHERE id='${image}'`), {
    code: "GF409",
  });
  await assert.rejects(db.query(`DELETE FROM media_uploads WHERE id='${video}'`), {
    code: "GF409",
  });
  assert.deepEqual(await read(), initial);
  const reordered = (await db.query(save([image, video], initial.version))).rows[0].d;
  assert.deepEqual(
    reordered.mediaFiles.map((file) => file.uploadId),
    [image, video]
  );
  const trimmed = (await db.query(save([video], reordered.version))).rows[0].d;
  assert.deepEqual(await retained(image), {
    draft_position: null,
    retained: false,
    state: "ready",
  });
  await db.exec(remove(trimmed.version));
  assert.deepEqual(await retained(video), {
    draft_position: null,
    retained: false,
    state: "ready",
  });
  const ready = (await db.query(save([video, image]))).rows[0].d;
  const publishDraft = `SELECT create_post_once('${creator}','${missing}','{"content":"From draft","visibility":"free"}',ARRAY['${video}']::uuid[],false) AS id`;
  await db.exec("BEGIN");
  const post = (await db.query(publishDraft)).rows[0].id;
  if (nativeSql) {
    const peer = await db.connectSibling();
    try {
      await peer.exec("SET ROLE service_role");
      const stale = assert.rejects(peer.query(remove(ready.version)), { code: "GF409" });
      await db.exec("COMMIT");
      await stale;
    } finally {
      await peer.close();
    }
  } else await db.exec("COMMIT");
  const after = await read();
  assert.notEqual(after.version, ready.version);
  assert.equal(after.title, ready.title);
  assert.deepEqual(
    after.mediaFiles.map((file) => file.uploadId),
    [image]
  );
  await assert.rejects(db.query(remove(ready.version)), { code: "GF409" });
  await assert.rejects(db.query(save([video], after.version)), { code: "GF422" });
  assert.equal((await db.query(publishDraft)).rows[0].id, post);
  await db.exec(remove(after.version));
  assert.deepEqual(await retained(image), {
    draft_position: null,
    retained: false,
    state: "ready",
  });
  assert.equal(
    (
      await db.query(
        `SELECT attached_post_id FROM media_uploads WHERE id='${video}' AND state='attached' AND draft_position IS NULL`
      )
    ).rows[0].attached_post_id,
    post
  );
  assert.equal(
    (await db.query(`SELECT post_id FROM post_media WHERE upload_id='${video}'`)).rows[0].post_id,
    post
  );
  await db.exec("RESET ROLE");
}
const moderatedPost = "a1111111-1111-4111-8111-111111111111";
const deleteReport = "b1111111-1111-4111-8111-111111111111";
const banReport = "c1111111-1111-4111-8111-111111111111";
await db.exec(`
INSERT INTO posts(id,creator_id,title,content,visibility,review_status)
VALUES('${moderatedPost}','${creator}','Reported','Protected','free','approved');
INSERT INTO reports(id,reporter_id,reported_type,reported_id,reason)
VALUES('${deleteReport}','${fan}','post','${moderatedPost}','Synthetic QA'),
('${banReport}','${fan}','user','${creator}','Synthetic QA');
SET ROLE service_role;
`);
for (const [report, action] of [
  [deleteReport, "delete"],
  [banReport, "ban"],
]) {
  assert.equal(
    (
      await db.query(
        `SELECT resolve_report_atomic('${admin}','${report}','${action}','reviewed') AS outcome`
      )
    ).rows[0].outcome,
    "ok"
  );
  assert.equal(
    (
      await db.query(
        `SELECT resolve_report_atomic('${admin}','${report}','${action}','reviewed') AS outcome`
      )
    ).rows[0].outcome,
    "ok"
  );
}
assert.equal(
  (
    await db.query(
      `SELECT deleted_at IS NOT NULL AND removed_by_admin AS removed FROM posts WHERE id='${moderatedPost}'`
    )
  ).rows[0].removed,
  true
);
assert.equal(
  (await db.query(`SELECT is_banned FROM profiles WHERE id='${creator}'`)).rows[0].is_banned,
  true
);
assert.equal(
  (
    await db.query(
      `SELECT count(*)::int AS n FROM report_resolution_events WHERE report_id IN ('${deleteReport}','${banReport}')`
    )
  ).rows[0].n,
  2
);
await assert.rejects(db.exec("DELETE FROM report_resolution_events"));
await db.exec(
  `RESET ROLE; SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${fan}',false)`
);
assert.equal(
  (await db.query(`SELECT status FROM reports WHERE id='${deleteReport}'`)).rows[0].status,
  "resolved"
);
await assert.rejects(db.exec(`SELECT resolution_notes FROM reports WHERE id='${deleteReport}'`));
await assert.rejects(db.exec("SELECT * FROM report_resolution_events"));
await assert.rejects(
  db.exec(`SELECT resolve_report_atomic('${admin}','${deleteReport}','delete','reviewed')`)
);
await db.exec("RESET ROLE");
await testCreatorArchive(db, creator, fan);
await db.close();
console.log(
  `PASS full-schema bootstrap: all 69 baseline migrations/assertions plus all timestamped upgrades, role and review visibility; atomic moderation and private audit ACL. Engine=${nativeSql ? "PostgreSQL" : "PGlite"}.`
);
