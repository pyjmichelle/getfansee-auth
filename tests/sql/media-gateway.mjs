// Synthetic local PostgreSQL model only; never contacts Storage or a hosted database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTestDatabase } from "./sql-runtime.mjs";
const db = await createTestDatabase();
const a = "11111111-1111-4111-8111-111111111111";
const b = "22222222-2222-4222-8222-222222222222";
const upload = "33333333-3333-4333-8333-333333333333";
const upload2 = "44444444-4444-4444-8444-444444444444";
let checks = 0;
const equal = (actual, expected) => { assert.deepEqual(actual, expected); checks++; };
async function rejects(sql) { await assert.rejects(db.exec(sql)); checks++; }
try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth; CREATE SCHEMA storage;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array($1,'/') $$;
GRANT USAGE ON SCHEMA public,auth,storage TO anon,authenticated,service_role;
CREATE TABLE profiles(id uuid PRIMARY KEY, role text, is_banned boolean DEFAULT false, age_verified boolean DEFAULT false);
CREATE TABLE posts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),creator_id uuid REFERENCES profiles(id),title text,content text NOT NULL,media_url text,visibility text,price_cents integer,preview_enabled boolean DEFAULT false,watermark_enabled boolean DEFAULT true,is_locked boolean DEFAULT false,likes_count integer DEFAULT 0,created_at timestamptz DEFAULT now(),deleted_at timestamptz,review_status text DEFAULT 'pending');
CREATE TABLE post_media(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),post_id uuid REFERENCES posts(id) ON DELETE CASCADE,media_url text NOT NULL,media_type text,file_name text,file_size bigint,sort_order integer,created_at timestamptz DEFAULT now());
ALTER TABLE posts ENABLE ROW LEVEL SECURITY; ALTER TABLE post_media ENABLE ROW LEVEL SECURITY;
CREATE POLICY legacy_posts ON posts FOR ALL TO authenticated USING(true) WITH CHECK(true);
CREATE POLICY legacy_media ON post_media FOR ALL TO authenticated USING(true) WITH CHECK(true);
CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT ALL ON ALL TABLES IN SCHEMA public,storage TO authenticated,service_role;
GRANT SELECT(content), UPDATE(title) ON posts TO authenticated;
INSERT INTO profiles VALUES('${a}','creator',false,true),('${b}','creator',false,true);
`);
  await db.exec(readFileSync("migrations/009_phase3_storage.sql", "utf8"));
  await db.exec(readFileSync("migrations/029_create_storage_buckets.sql", "utf8"));
  await db.exec("CREATE POLICY extra_permissive_media ON storage.objects FOR ALL TO authenticated USING(true) WITH CHECK(true)");
  await db.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${a}',false);
INSERT INTO storage.objects(bucket_id,name) VALUES('media','${a}/old.jpg');`);
  equal((await db.query("SELECT count(*)::int AS n FROM storage.objects")).rows[0].n, 1);
  await db.exec("RESET ROLE");
  await db.exec(readFileSync("migrations/20261126160114_private_media_gateway.sql", "utf8"));
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`SET ROLE ${role}`);
    await rejects("SELECT content,media_url FROM posts");
    await rejects("SELECT * FROM post_media");
    await rejects("SELECT * FROM media_uploads");
    await rejects("SELECT * FROM media_upload_issuances");
    await rejects("DELETE FROM media_upload_issuances");
    await rejects(`INSERT INTO media_upload_issuances(owner_id,file_size) VALUES('${a}',1)`);
    await rejects(`SELECT reserve_media_upload_issuance('${a}',1)`);
    await rejects("SELECT prune_media_upload_issuances()");
    await rejects("INSERT INTO posts(creator_id,content,visibility) VALUES('"+a+"','bypass','free')");
    await rejects("UPDATE posts SET content='unreviewed'");
    await rejects("DELETE FROM posts");
    await rejects(`SELECT commit_media_post('${a}',NULL,'{}',ARRAY[]::uuid[])`);
    if (role === "authenticated") {
      equal((await db.query("SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id='media'")).rows[0].n, 0);
      await rejects(`INSERT INTO storage.objects(bucket_id,name) VALUES('media','${a}/new.jpg')`);
      await db.exec("DELETE FROM storage.objects WHERE bucket_id='media'");
      await db.exec(`INSERT INTO storage.objects(bucket_id,name) VALUES('avatars','${a}/avatar.jpg')`);
      equal((await db.query("SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id='avatars'")).rows[0].n,1);
    }
    await db.exec("RESET ROLE");
  }
  equal((await db.query("SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id='media'")).rows[0].n,1);
  await db.exec(`SET ROLE service_role;
INSERT INTO media_uploads(id,owner_id,object_path,file_name,file_size,mime_type,state) VALUES('${upload}','${a}','${a}/pending/${upload}/source.jpg','a.jpg',20971520,'image/jpeg','ready');`);
  await rejects(`INSERT INTO media_uploads(id,owner_id,object_path,file_name,file_size,mime_type) VALUES('${upload2}','${a}','${a}/pending/${upload2}/source.mp4','huge.mp4',209715201,'video/mp4')`);
  await rejects(`SELECT commit_media_post('${b}',NULL,'{"content":"cross-owner","visibility":"free"}',ARRAY['${upload}']::uuid[])`);
  await rejects(`INSERT INTO media_uploads(id,owner_id,object_path,file_name,file_size,mime_type) VALUES('${upload2}','${a}','${a}/pending/${upload2}/source.jpg','huge.jpg',20971521,'image/jpeg')`);
  await rejects(`SELECT commit_media_post('${a}',NULL,'{"content":"too many","visibility":"free"}',array_fill('${upload2}'::uuid,ARRAY[11]))`);
  equal((await db.query("SELECT count(*)::int AS n FROM posts")).rows[0].n,0);
  const post = (await db.query(`SELECT commit_media_post('${a}',NULL,'{"content":"real","visibility":"free"}',ARRAY['${upload}']::uuid[]) AS id`)).rows[0].id;
  equal((await db.query(`SELECT state FROM media_uploads WHERE id='${upload}'`)).rows[0].state,"attached");
  equal((await db.query(`SELECT media_url,storage_bucket,sort_order FROM post_media WHERE post_id='${post}'`)).rows[0],{media_url:"",storage_bucket:"media",sort_order:0});
  await rejects(`SELECT commit_media_post('${a}',NULL,'{"content":"reuse","visibility":"free"}',ARRAY['${upload}']::uuid[])`);
  await db.exec(`UPDATE posts SET review_status='approved' WHERE id='${post}'; SELECT commit_media_post('${a}','${post}','{"content":"edited"}',ARRAY[]::uuid[])`);
  equal((await db.query(`SELECT content,review_status FROM posts WHERE id='${post}'`)).rows[0],{content:"edited",review_status:"pending"});
  equal((await db.query(`SELECT count(*)::int AS n FROM post_media WHERE post_id='${post}'`)).rows[0].n,1);
  await db.exec(`INSERT INTO media_uploads(id,owner_id,object_path,file_name,file_size,mime_type,state) VALUES('${upload2}','${a}','${a}/pending/${upload2}/source.mp4','limit.mp4',209715200,'video/mp4','ready');
SELECT commit_media_post('${a}','${post}','{}',ARRAY['${upload2}']::uuid[])`);
  equal((await db.query(`SELECT sort_order FROM post_media WHERE post_id='${post}' ORDER BY sort_order`)).rows.map(r=>r.sort_order),[0,1]);
  await rejects(`SELECT commit_media_post('${a}','${post}','{"content":"must rollback"}',ARRAY['55555555-5555-4555-8555-555555555555']::uuid[])`);
  equal((await db.query(`SELECT content FROM posts WHERE id='${post}'`)).rows[0].content,"edited");
  await db.exec(`UPDATE profiles SET age_verified=false WHERE id='${a}'`);
  await rejects(`SELECT commit_media_post('${a}',NULL,'{"content":"unverified paid","visibility":"ppv","price_cents":100}',ARRAY[]::uuid[])`);
  equal((await db.query(`SELECT count(*)::int AS n FROM posts`)).rows[0].n,1);
  await db.exec(`UPDATE profiles SET is_banned=true WHERE id='${a}'`);
  await rejects(`SELECT commit_media_post('${a}','${post}','{"content":"banned"}',ARRAY[]::uuid[])`);
  equal((await db.query(`SELECT content FROM posts WHERE id='${post}'`)).rows[0].content,"edited");
  await db.exec(`UPDATE profiles SET is_banned=false,age_verified=true WHERE id='${a}'`);
  for (let n=0; n<20; n++) equal((await db.query(`SELECT reserve_media_upload_issuance('${a}',1) AS retry`)).rows[0].retry,0);
  const limited = (await db.query(`SELECT reserve_media_upload_issuance('${a}',1) AS retry`)).rows[0].retry;
  equal(limited > 0 && limited <= 3600,true);
  // Abandonment deletes the ticket but never its independent issuance budget.
  await db.exec(`INSERT INTO media_uploads(id,owner_id,object_path,file_name,file_size,mime_type) VALUES('55555555-5555-4555-8555-555555555555','${a}','${a}/pending/55555555-5555-4555-8555-555555555555/source.jpg','cancel.jpg',1,'image/jpeg');
DELETE FROM media_uploads WHERE id='55555555-5555-4555-8555-555555555555'`);
  equal((await db.query(`SELECT reserve_media_upload_issuance('${a}',1) AS retry`)).rows[0].retry > 0,true);
  equal((await db.query(`SELECT reserve_media_upload_issuance('${b}',1) AS retry`)).rows[0].retry,0);
  await rejects(`SELECT reserve_media_upload_issuance('${b}',0)`);
  // An expired window releases only private technical counters.
  await db.exec(`UPDATE media_upload_issuances SET issued_at=clock_timestamp()-interval '61 minutes' WHERE owner_id='${a}'`);
  equal((await db.query(`SELECT reserve_media_upload_issuance('${a}',209715200) AS retry`)).rows[0].retry,0);
  for (let n=1; n<10; n++) equal((await db.query(`SELECT reserve_media_upload_issuance('${a}',209715200) AS retry`)).rows[0].retry,0);
  equal((await db.query(`SELECT reserve_media_upload_issuance('${a}',50331648) AS retry`)).rows[0].retry,0);
  equal((await db.query(`SELECT sum(file_size)::bigint AS n FROM media_upload_issuances WHERE owner_id='${a}'`)).rows[0].n,2147483648);
  equal((await db.query(`SELECT reserve_media_upload_issuance('${a}',1) AS retry`)).rows[0].retry > 0,true);
  // Pruning is explicit, bounded and touches no ticket/object/content rows.
  await db.exec(`UPDATE media_upload_issuances SET issued_at=clock_timestamp()-interval '61 minutes' WHERE owner_id='${a}'`);
  equal(Number((await db.query("SELECT prune_media_upload_issuances() AS n")).rows[0].n),11);
  equal(Number((await db.query("SELECT prune_media_upload_issuances() AS n")).rows[0].n),0);
  for (let n=0; n<18; n++) await db.exec(`SELECT reserve_media_upload_issuance('${a}',1)`);
  // Native mode uses separate connections; PGlite queues calls and cannot prove lock scheduling.
  const peers = db.connectSibling ? await Promise.all(Array.from({length:8},()=>db.connectSibling())) : Array(8).fill(db);
  try {
    if (db.connectSibling) await Promise.all(peers.map(peer=>peer.exec("SET ROLE service_role")));
    const raced = await Promise.all(peers.map(peer=>peer.query(`SELECT reserve_media_upload_issuance('${a}',1) AS retry`)));
    equal(raced.filter(result=>result.rows[0].retry===0).length,2);
    equal((await db.query(`SELECT count(*)::int AS n FROM media_upload_issuances WHERE owner_id='${a}'`)).rows[0].n,20);
  } finally { if (db.connectSibling) await Promise.all(peers.map(peer=>peer.close())); }
  console.log(db.connectSibling ? "issuance race: 8 independent local DB connections" : "issuance race: 8 queued PGlite calls; native concurrency not established");
  await db.exec(`RESET ROLE; SET ROLE authenticated; SELECT id,title,visibility,price_cents FROM posts;`);
  checks++;
  console.log(`media gateway SQL: ${checks} assertions passed (synthetic local DB; not hosted Storage acceptance)`);
} finally { await db.close(); }
