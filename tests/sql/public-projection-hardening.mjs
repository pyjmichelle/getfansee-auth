// No remote connection: synthetic PostgreSQL roles/data using the pinned engine.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { PGlite } = await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");
const db = new PGlite();
let checks = 0;
function equal(actual, expected) {
  assert.deepEqual(actual, expected);
  checks++;
}
async function denied(sql) {
  await assert.rejects(db.exec(sql), (error) => error.code === "42501");
  checks++;
}
const a = "11111111-1111-4111-8111-111111111111";
const b = "22222222-2222-4222-8222-222222222222";
const pending = "33333333-3333-4333-8333-333333333333";
const banned = "44444444-4444-4444-8444-444444444444";
const unknown = "55555555-5555-4555-8555-555555555555";
try {
  await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon,authenticated,service_role;
CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text,display_name text,avatar_url text,email text,is_banned boolean DEFAULT false);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY profiles_private ON public.profiles FOR SELECT TO authenticated USING (id=auth.uid());
GRANT SELECT ON public.profiles TO authenticated,service_role;
-- Synthetic privilege metadata only: no client deletion runs before hardening.
GRANT DELETE ON public.profiles TO PUBLIC,anon,authenticated,service_role;
CREATE POLICY profiles_delete_own ON public.profiles FOR DELETE USING (id=auth.uid());
CREATE TABLE public.creator_referral_attributions(id int PRIMARY KEY,referrer_user_id uuid,referred_user_id uuid,status text,qualified_at timestamptz,created_at timestamptz DEFAULT now(),is_fraud boolean DEFAULT false);
ALTER TABLE public.creator_referral_attributions ENABLE ROW LEVEL SECURITY;
CREATE POLICY attributions_private ON public.creator_referral_attributions FOR SELECT TO authenticated USING (referrer_user_id=auth.uid());
GRANT SELECT ON public.creator_referral_attributions TO authenticated,service_role;
CREATE TABLE public.follows(creator_id uuid);
CREATE TABLE public.posts(creator_id uuid,review_status text,deleted_at timestamptz);
CREATE VIEW public.public_creator_profiles WITH(security_barrier=true) AS SELECT id FROM public.profiles WHERE role='creator' AND NOT COALESCE(is_banned,false);
INSERT INTO profiles VALUES ('${a}','creator','Creator A','a.png','private-a@example.test',false),('${b}','creator','Creator B','b.png','private-b@example.test',false),('${pending}','fan','Private Fan','private.png','private-fan@example.test',false),('${banned}','creator','Banned Creator','banned.png','private-banned@example.test',true);
INSERT INTO creator_referral_attributions(id,referrer_user_id,referred_user_id,status,is_fraud) VALUES
 (1,'${a}','${b}','qualified',false),(2,'${b}','${a}','qualified',false),
 (3,'${a}','${pending}','registered',false),(4,'${a}','${banned}','registered',false),
 (5,'${a}','${b}','fraud',false),(6,'${a}','${b}','qualified',true);
INSERT INTO follows VALUES ('${a}'),('${a}'),('${b}'),('${pending}'),('${banned}');
INSERT INTO posts VALUES ('${a}','approved',NULL),('${a}','pending',NULL),('${a}','approved',now()),('${a}','rejected',NULL),('${b}','approved',NULL),('${pending}','approved',NULL),('${banned}','approved',NULL);
`);
  // Apply the original source view and function, then reproduce the live direct
  // grants inherited from default privileges. No historical SQL file is edited.
  const original = readFileSync("migrations/042_creator_ambassador_program.sql", "utf8");
  const start = original.indexOf("CREATE VIEW public.ambassador_referrals_safe");
  const end = original.indexOf("COMMENT ON VIEW public.ambassador_referrals_safe", start);
  assert(start >= 0 && end > start);
  await db.exec(original.slice(start, end));
  await db.exec(readFileSync("migrations/049_creator_aggregate_counts.sql", "utf8"));
  await db.exec(
    "GRANT SELECT ON ambassador_referrals_safe TO anon,authenticated; GRANT EXECUTE ON FUNCTION get_creator_directory_counts(uuid[]) TO anon,authenticated;"
  );
  await db.exec(`SET ROLE anon;`);
  equal(
    (await db.query("SELECT id FROM ambassador_referrals_safe ORDER BY id")).rows.map((r) => r.id),
    [1, 2, 3, 4]
  );
  equal(
    (await db.query(`SELECT post_count FROM get_creator_directory_counts(ARRAY['${a}']::uuid[])`))
      .rows[0].post_count,
    4
  );
  await db.exec("RESET ROLE");

  equal(
    (
      await db.query(
        "SELECT has_table_privilege('authenticated','public.profiles','DELETE') AS allowed"
      )
    ).rows[0].allowed,
    true
  );
  const patch = readFileSync(
    "migrations/20261123021538_harden_public_referral_projection.sql",
    "utf8"
  );
  await db.exec(patch);
  // Reapplying the reviewed grant/view changes is safe and does not remove data.
  await db.exec(patch);
  for (const role of ["anon", "authenticated"]) {
    equal(
      (
        await db.query(
          `SELECT has_table_privilege('${role}','public.profiles','DELETE') AS allowed`
        )
      ).rows[0].allowed,
      false
    );
  }
  equal(
    (
      await db.query(
        "SELECT has_table_privilege('service_role','public.profiles','DELETE') AS allowed"
      )
    ).rows[0].allowed,
    true
  );
  equal(
    (
      await db.query(
        "SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='profiles' AND policyname='profiles_delete_own'"
      )
    ).rows,
    []
  );
  for (const role of ["anon", "authenticated"]) {
    equal(
      (
        await db.query(
          `SELECT has_function_privilege('${role}','public.get_creator_directory_counts(uuid[])','EXECUTE') AS allowed`
        )
      ).rows[0].allowed,
      false
    );
    await db.exec(`SET ROLE ${role};`);
    await denied(`SELECT * FROM get_creator_directory_counts(ARRAY['${a}']::uuid[])`);
    if (role === "anon") await denied("SELECT * FROM ambassador_referrals_safe");
    await db.exec("RESET ROLE");
  }
  equal(
    (
      await db.query(
        "SELECT has_table_privilege('anon','public.ambassador_referrals_safe','SELECT') AS allowed"
      )
    ).rows[0].allowed,
    false
  );
  for (const role of ["authenticated", "service_role"]) {
    equal(
      (
        await db.query(
          `SELECT has_table_privilege('${role}','public.ambassador_referrals_safe','UPDATE') AS allowed`
        )
      ).rows[0].allowed,
      false
    );
  }
  equal(
    (
      await db.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='ambassador_referrals_safe' ORDER BY ordinal_position"
      )
    ).rows.map((r) => r.column_name),
    ["id", "referrer_user_id", "status", "qualified_at", "created_at", "display_name", "avatar_url"]
  );

  await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub='${a}';`);
  await denied(`DELETE FROM public.profiles WHERE id='${a}'`);
  equal(
    (await db.query("SELECT id FROM ambassador_referrals_safe ORDER BY id")).rows.map((r) => r.id),
    [1, 3, 4]
  );
  equal(
    (await db.query(`SELECT id FROM ambassador_referrals_safe WHERE referrer_user_id='${b}'`)).rows,
    []
  );
  const labels = (
    await db.query(
      "SELECT display_name,avatar_url FROM ambassador_referrals_safe WHERE id IN (3,4) ORDER BY id"
    )
  ).rows;
  equal(labels, [
    { display_name: "Pending creator", avatar_url: null },
    { display_name: "Pending creator", avatar_url: null },
  ]);
  equal((await db.query(`SELECT id FROM profiles WHERE id='${b}'`)).rows, []);
  await db.exec(`SET request.jwt.claim.sub='${b}';`);
  equal(
    (await db.query("SELECT id FROM ambassador_referrals_safe ORDER BY id")).rows.map((r) => r.id),
    [2]
  );
  await db.exec("SET request.jwt.claim.sub='';");
  equal((await db.query("SELECT id FROM ambassador_referrals_safe")).rows, []);
  await db.exec("RESET ROLE; SET ROLE service_role;");
  equal((await db.query("SELECT count(*) AS n FROM public.profiles")).rows[0].n, 4);
  equal(
    (await db.query("SELECT id FROM ambassador_referrals_safe ORDER BY id")).rows.map((r) => r.id),
    [1, 2, 3, 4]
  );
  equal(
    (
      await db.query(
        `SELECT id FROM ambassador_referrals_safe WHERE referrer_user_id='${a}' ORDER BY id`
      )
    ).rows.map((r) => r.id),
    [1, 3, 4]
  );
  equal(
    (
      await db.query(
        `SELECT * FROM get_creator_directory_counts(ARRAY['${a}','${a}','${b}','${pending}','${banned}','${unknown}',NULL]::uuid[]) ORDER BY creator_id`
      )
    ).rows,
    [
      { creator_id: a, follower_count: 2, post_count: 1 },
      { creator_id: b, follower_count: 1, post_count: 1 },
    ]
  );
  equal((await db.query("SELECT * FROM get_creator_directory_counts(NULL::uuid[])")).rows, []);
  equal((await db.query("SELECT * FROM get_creator_directory_counts(ARRAY[]::uuid[])")).rows, []);
  await db.exec("RESET ROLE");
  equal((await db.query("SELECT count(*) AS n FROM creator_referral_attributions")).rows[0].n, 6);
  equal((await db.query("SELECT count(*) AS n FROM posts")).rows[0].n, 7);
  console.log(
    `PASS ${checks} public-projection checks: reproduced legacy exposure, anon/RPC denial, two-actor isolation, service-role compatibility, private labels, client profile deletion denied, public-only counts and idempotent patch. Engine=PGlite; no remote database.`
  );
} finally {
  await db.close();
}
