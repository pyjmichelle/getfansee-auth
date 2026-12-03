// Real local PostgreSQL semantics; PGlite does not establish native concurrent-session behavior.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTestDatabase } from "./sql-runtime.mjs";
const db = await createTestDatabase();
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = id(1),
  target = id(2),
  post = id(3),
  comment = id(4);
let checks = 0;
const eq = (a, b) => {
  assert.deepEqual(a, b);
  checks++;
};
const query = async (sql) => (await db.query(sql)).rows;
const reject = async (sql) => {
  await assert.rejects(db.exec(sql));
  checks++;
};
const resolve = async (r, action = "delete", notes = "NULL", who = actor) =>
  (
    await query(`SELECT resolve_report_atomic('${who}','${id(r)}','${action}',${notes}) AS result`)
  )[0].result;
const add = async (r, type = "post", targetId = post, status = "pending") =>
  db.exec(
    `INSERT INTO reports(id,reporter_id,reported_type,reported_id,reason,status) VALUES('${id(r)}','${actor}','${type}','${targetId}','spam','${status}')`
  );
try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
 CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
 CREATE TABLE profiles(id uuid PRIMARY KEY,role text,is_banned boolean DEFAULT false,ban_until timestamptz);
 CREATE TABLE posts(id uuid PRIMARY KEY,deleted_at timestamptz,removed_by_admin boolean DEFAULT false);
 CREATE TABLE post_comments(id uuid PRIMARY KEY);
 CREATE TABLE reports(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),reporter_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,reported_type text,reported_id uuid,reason text,description text,status text DEFAULT 'pending',created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
 ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
 CREATE POLICY reports_select_own ON reports FOR SELECT TO authenticated USING(auth.uid()=reporter_id);
 CREATE POLICY legacy_all ON reports FOR ALL TO authenticated USING(true) WITH CHECK(true);
 GRANT ALL ON ALL TABLES IN SCHEMA public TO anon,authenticated,service_role;
 `);
  await db.exec(
    `INSERT INTO auth.users VALUES('${actor}'),('${target}');INSERT INTO profiles(id,role) VALUES('${actor}','admin'),('${target}','fan');INSERT INTO posts(id) VALUES('${post}');INSERT INTO post_comments VALUES('${comment}');`
  );
  await db.exec(readFileSync("migrations/20261203082544_report_resolution_atomic.sql", "utf8"));
  // A pre-existing permissive FOR ALL policy must not expose another reporter's text.
  await db.exec(`INSERT INTO reports(id,reporter_id,reported_type,reported_id,reason,description)
    VALUES('${id(40)}','${target}','post','${post}','peer reason','peer private description')`);
  // Exercise ACLs as actual callers, including pre-existing permissive RLS policy.
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`SET ROLE ${role};SELECT set_config('request.jwt.claim.sub','${actor}',false)`);
    await reject(`SELECT resolve_report_atomic('${actor}','${id(10)}','delete',NULL)`);
    await reject("SELECT * FROM report_resolution_events");
    await reject(
      `INSERT INTO reports(reporter_id,reason,status) VALUES('${actor}','forged','resolved')`
    );
    await reject(
      `INSERT INTO reports(reporter_id,reason,resolved_by) VALUES('${actor}','forged','${actor}')`
    );
    await reject("SELECT resolution_notes FROM reports");
    await reject("UPDATE reports SET status='resolved'");
    await reject("DELETE FROM reports");
    if (role === "authenticated") {
      await db.exec(
        `INSERT INTO reports(reporter_id,reported_type,reported_id,reason,status) VALUES('${actor}','post','${post}','valid','pending')`
      );
      eq((await query("SELECT reason FROM reports"))[0].reason, "valid");
      eq((await query(`SELECT count(*)::int AS n FROM reports WHERE id='${id(40)}'`))[0].n, 0);
      eq((await query("SELECT reason,description,status FROM reports")).length, 1);
    }
    await db.exec("RESET ROLE");
  }
  await db.exec("SET ROLE service_role");
  eq((await query(`SELECT reason,description,status FROM reports WHERE id='${id(40)}'`))[0], {
    reason: "peer reason",
    description: "peer private description",
    status: "pending",
  });
  await add(10);
  eq(await resolve(10), "ok");
  const first = (
    await query(
      `SELECT resolved_at,resolved_by,resolution_action FROM reports WHERE id='${id(10)}'`
    )
  )[0];
  eq(first.resolution_action, "delete");
  eq(first.resolved_by, actor);
  eq(await resolve(10), "ok");
  eq(await resolve(10, "delete", "'  '"), "ok");
  eq(await resolve(10, "ban"), "conflict");
  eq(await resolve(10, "delete", "'changed'"), "conflict");
  eq(
    (
      await query(
        `SELECT resolved_at,resolved_by,resolution_action FROM reports WHERE id='${id(10)}'`
      )
    )[0],
    first
  );
  eq(
    (
      await query(
        `SELECT count(*)::int AS n FROM report_resolution_events WHERE report_id='${id(10)}'`
      )
    )[0].n,
    1
  );
  await db.exec(`UPDATE profiles SET role='admin',is_banned=false WHERE id='${target}'`);
  eq(await resolve(10, "delete", "NULL", target), "conflict");
  const event = (
    await query(
      `SELECT target_before,target_after FROM report_resolution_events WHERE report_id='${id(10)}'`
    )
  )[0];
  eq(event.target_before, { deleted_at: null, removed_by_admin: false });
  eq(event.target_after.removed_by_admin, true);
  await reject("DELETE FROM report_resolution_events");
  await reject("UPDATE report_resolution_events SET notes='changed'");
  await add(11, "user", target);
  eq(await resolve(11, "ban"), "ok");
  eq((await query(`SELECT is_banned FROM profiles WHERE id='${target}'`))[0].is_banned, true);
  await add(19, "user", target);
  eq(await resolve(19, "delete"), "invalid");
  eq(await resolve(19, "no_violation"), "ok");
  await add(20);
  eq(await resolve(20, "ban"), "invalid");
  eq(await resolve(20, "no_violation"), "ok");
  await add(12, "comment", comment);
  eq(await resolve(12), "invalid");
  eq(await resolve(12, "ban"), "invalid");
  eq(await resolve(12, "no_violation"), "ok");
  for (const [r, type] of [
    [13, "post"],
    [14, "user"],
  ]) {
    await add(r, type, id(999));
    eq(await resolve(r, type === "user" ? "ban" : "delete"), "not_found");
    eq((await query(`SELECT status FROM reports WHERE id='${id(r)}'`))[0].status, "pending");
  }
  await add(18, "post", id(999));
  eq(await resolve(18, "no_violation"), "ok");
  eq(await resolve(999), "not_found");
  await add(16, "post", post, "dismissed");
  eq(await resolve(16, "no_violation"), "conflict");
  // Legacy terminal rows without matching transaction audit require manual review.
  await add(21, "post", post, "resolved");
  await db.exec(
    `UPDATE reports SET resolved_by='${actor}',resolved_at=now(),resolution_action='delete' WHERE id='${id(21)}'`
  );
  eq(await resolve(21), "conflict");
  await db.exec(`INSERT INTO report_resolution_events(report_id,actor_id,action,notes,report_status_before,report_status_after,target_before,target_after)
    VALUES('${id(21)}','${target}','delete',NULL,'pending','resolved','{}','{}')`);
  eq(await resolve(21), "conflict");
  // Existing auth-user deletion still cascades to reports without audit FK blockage.
  await db.exec(`RESET ROLE;INSERT INTO auth.users VALUES('${id(30)}');SET ROLE service_role;
    INSERT INTO reports(id,reporter_id,reported_type,reported_id,reason) VALUES('${id(31)}','${id(30)}','post','${post}','spam')`);
  eq(await resolve(31, "no_violation"), "ok");
  await db.exec(`RESET ROLE;DELETE FROM auth.users WHERE id='${id(30)}';SET ROLE service_role;`);
  eq((await query(`SELECT count(*)::int AS n FROM reports WHERE id='${id(31)}'`))[0].n, 0);
  eq(
    (
      await query(
        `SELECT count(*)::int AS n FROM report_resolution_events WHERE report_id='${id(31)}'`
      )
    )[0].n,
    1
  );
  await add(17);
  await db.exec(`UPDATE profiles SET is_banned=true WHERE id='${actor}'`);
  eq(await resolve(17), "forbidden");
  await db.exec(
    `UPDATE profiles SET is_banned=false,ban_until=now()+interval '1 hour' WHERE id='${actor}'`
  );
  eq(await resolve(17), "forbidden");
  await db.exec(`UPDATE profiles SET ban_until=NULL,role='fan' WHERE id='${actor}'`);
  eq(await resolve(17), "forbidden");
  await db.exec(`UPDATE profiles SET role='admin' WHERE id='${actor}'`);
  eq(await resolve(17, "delete", "repeat('a',2001)"), "invalid");
  // A target write failure rolls back the pending report.
  await db.exec(
    `RESET ROLE;CREATE FUNCTION fail_write() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'fixture failure'; END$$;CREATE TRIGGER fail_target BEFORE UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION fail_write();SET ROLE service_role;`
  );
  await reject(`SELECT resolve_report_atomic('${actor}','${id(17)}','delete',NULL)`);
  eq((await query(`SELECT status FROM reports WHERE id='${id(17)}'`))[0].status, "pending");
  await db.exec(
    `RESET ROLE;DROP TRIGGER fail_target ON posts;CREATE TRIGGER fail_report BEFORE UPDATE ON reports FOR EACH ROW EXECUTE FUNCTION fail_write();SET ROLE service_role;`
  );
  await reject(`SELECT resolve_report_atomic('${actor}','${id(17)}','delete',NULL)`);
  eq((await query(`SELECT status FROM reports WHERE id='${id(17)}'`))[0].status, "pending");
  await db.exec("RESET ROLE;DROP TRIGGER fail_report ON reports;SET ROLE service_role;");
  // An audit write failure also rolls back both target and report writes.
  await db.exec(
    `UPDATE posts SET deleted_at=NULL,removed_by_admin=false WHERE id='${post}';RESET ROLE;CREATE TRIGGER fail_event BEFORE INSERT ON report_resolution_events FOR EACH ROW EXECUTE FUNCTION fail_write();SET ROLE service_role;`
  );
  await reject(`SELECT resolve_report_atomic('${actor}','${id(17)}','delete',NULL)`);
  eq((await query(`SELECT status FROM reports WHERE id='${id(17)}'`))[0].status, "pending");
  eq((await query(`SELECT deleted_at,removed_by_admin FROM posts WHERE id='${post}'`))[0], {
    deleted_at: null,
    removed_by_admin: false,
  });
  console.log(
    `PASS report resolution SQL (${checks} checks; local SQL, native concurrency NOT RUN)`
  );
} finally {
  await db.close();
}
