import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function testCreatorArchive(db, creator, fan) {
  const paid = randomUUID(),
    free = randomUUID(),
    others = randomUUID();
  const scalar = async (sql) => Object.values((await db.query(sql)).rows[0])[0];
  const version = (id) => scalar(`SELECT archive_version FROM public.posts WHERE id='${id}'`);
  const change = (id, action, v, owner = creator) =>
    scalar(`SELECT public.set_post_archive('${owner}','${id}','${action}','${v}')`);
  const fails = async (fn, code = "GF409") => {
    await db.exec("SAVEPOINT denial");
    await assert.rejects(fn, (err) => err.code === code);
    await db.exec("ROLLBACK TO denial; RELEASE denial");
  };
  const buy = (buyer) =>
    scalar(
      `SELECT public.spend_wallet_on_ppv('${buyer}','${paid}','${creator}',100,2000,'${randomUUID()}',NULL,NULL,NULL)`
    );
  const count = () =>
    scalar(
      `SELECT post_count::int FROM public.get_creator_directory_counts(ARRAY['${creator}'::uuid])`
    );
  await db.exec("BEGIN");
  try {
    await db.exec(`RESET ROLE;
     UPDATE profiles SET is_banned=false,age_verified=true WHERE id='${creator}';
     INSERT INTO posts(id,creator_id,visibility,review_status,price_cents,content)
       VALUES ('${paid}','${creator}','ppv','approved',100,'secret'),
         ('${free}','${creator}','free','approved',0,'open'),
         ('${others}','${creator}','subscribers','approved',0,'members');
     SET LOCAL ROLE service_role;`);
    const tag = randomUUID();
    await db.exec(`INSERT INTO tags(id,name,slug,category) VALUES('${tag}','${tag}','${tag}','content');
      INSERT INTO post_tags(post_id,tag_id) VALUES('${paid}','${tag}');
      SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${fan}',true)`);
    const tags = () => scalar(`SELECT count(*)::int FROM post_tags WHERE post_id='${paid}'`);
    assert.equal(await tags(), 1);
    await fails(
      () =>
        db.exec(`INSERT INTO purchases(fan_id,post_id,paid_amount_cents,idempotency_key)
      VALUES('${fan}','${paid}',100,'${randomUUID()}')`),
      "42501"
    );
    await db.exec("SET LOCAL ROLE service_role");
    const initial = await version(paid),
      before = await count();
    await fails(() => change(paid, "archive", initial, fan), "GF404");
    await fails(async () => change(others, "archive", await version(others)));
    await fails(() => db.exec(`UPDATE posts SET archived_at=now() WHERE id='${paid}'`), "42501");
    await fails(
      () => db.exec(`UPDATE posts SET archive_version=gen_random_uuid() WHERE id='${paid}'`),
      "42501"
    );
    await db.exec(`UPDATE profiles SET age_verified=false WHERE id='${creator}'`);
    await fails(() => change(paid, "archive", initial));
    await db.exec(`UPDATE profiles SET age_verified=true WHERE id='${creator}';
      INSERT INTO purchases(fan_id,post_id,paid_amount_cents,idempotency_key)
      VALUES('${fan}','${paid}',100,'${randomUUID()}')`);
    const receipt = await change(paid, "archive", initial);
    assert(receipt.archived_at);
    await fails(() => db.exec(`DELETE FROM post_tags WHERE post_id='${paid}'`));
    await db.exec("SET LOCAL ROLE authenticated");
    assert.equal(await tags(), 0);
    await db.exec("SET LOCAL ROLE service_role");
    assert.notEqual(receipt.archive_version, initial);
    await fails(() => change(paid, "restore", initial));
    await fails(() => change(paid, "archive", receipt.archive_version));
    await fails(() =>
      db.exec(`SELECT commit_media_post('${creator}','${paid}','{}',ARRAY[]::uuid[])`)
    );
    await fails(() =>
      db.exec(`INSERT INTO purchases(fan_id,post_id,paid_amount_cents,idempotency_key)
       VALUES('${creator}','${paid}',100,'${randomUUID()}')`)
    );
    await fails(() =>
      db.exec(
        `INSERT INTO post_comments(post_id,user_id,content) VALUES('${paid}','${fan}','hidden')`
      )
    );
    assert.equal((await buy(fan)).idempotent, true);
    const oldFree = await version(free);
    await db.exec(`UPDATE posts SET title='Edited' WHERE id='${free}'`);
    await fails(() => change(free, "archive", oldFree));
    const freeReceipt = await change(free, "archive", await version(free));
    assert.equal(await count(), before - 2);
    await fails(() => db.exec(`UPDATE posts SET deleted_at=now() WHERE id='${free}'`));
    await db.exec(
      `UPDATE posts SET review_status='rejected',removed_by_admin=true,deleted_at=now(),reviewed_by='${fan}',reviewed_at=now() WHERE id='${free}'`
    );
    await fails(() => change(free, "restore", freeReceipt.archive_version), "GF404");
    await db.exec(
      `UPDATE posts SET review_status='approved',removed_by_admin=false,deleted_at=NULL,reviewed_by='${fan}',reviewed_at=clock_timestamp() WHERE id='${free}'`
    );
    assert.equal(
      await scalar(`SELECT archived_at IS NOT NULL FROM posts WHERE id='${free}'`),
      true
    );
    await fails(() => change(free, "restore", freeReceipt.archive_version));
    assert.equal(await count(), before - 2);
    await db.exec(
      `SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${fan}',true)`
    );
    await fails(() => change(free, "restore", freeReceipt.archive_version), "42501");
    await fails(() => db.exec("SELECT * FROM post_archive_events"), "42501");
    await fails(() => db.exec("SELECT archive_version FROM posts"), "42501");
    const visible = (id) => scalar(`SELECT count(id)::int FROM posts WHERE id='${id}'`);
    assert.equal(await visible(paid), 1);
    assert.equal(await visible(free), 0);
    await db.exec(`SET LOCAL ROLE service_role; DELETE FROM purchases WHERE post_id='${paid}'`);
    const orders = await scalar("SELECT count(*) FROM consumption_orders");
    assert.equal((await buy(fan)).error, "Post is not available for PPV");
    assert.equal(await scalar("SELECT count(*) FROM consumption_orders"), orders);
    await db.exec("SET LOCAL ROLE authenticated");
    assert.equal(await visible(paid), 0);
    await db.exec("SET LOCAL ROLE service_role");
    const restored = await change(paid, "restore", receipt.archive_version);
    assert.equal(restored.archived_at, null);
    await fails(() => change(paid, "archive", initial));
    await db.exec(`UPDATE posts SET review_status='rejected' WHERE id='${free}'`);
    await fails(async () => change(free, "restore", await version(free)));
    await db.exec(`UPDATE profiles SET is_banned=true WHERE id='${creator}'`);
    await fails(() => change(paid, "archive", restored.archive_version), "GF404");
    assert.equal(
      await scalar(
        `SELECT count(*)::int FROM post_archive_events WHERE post_id IN ('${paid}','${free}')`
      ),
      3
    );
    await fails(() => db.exec("DELETE FROM post_archive_events"), "42501");
  } finally {
    await db.exec("ROLLBACK");
  }

  // Isolated PostgreSQL only. A second transaction must not pass a pending
  // archive and reach wallet spending. No account balances are seeded here.
  if (db.connectSibling) {
    const peer = await db.connectSibling();
    const id = randomUUID();
    const previous = (
      await db.query(`SELECT is_banned,age_verified FROM profiles WHERE id='${creator}'`)
    ).rows[0];
    try {
      await db.exec(`UPDATE profiles SET is_banned=false,age_verified=true WHERE id='${creator}';
        INSERT INTO posts(id,creator_id,visibility,review_status,price_cents,content)
          VALUES('${id}','${creator}','ppv','approved',100,'race')`);
      const token = await version(id);
      await db.exec("BEGIN; SET LOCAL ROLE service_role");
      await change(id, "archive", token);
      await peer.exec("SET ROLE service_role; SET lock_timeout='200ms'");
      await assert.rejects(
        peer.query(
          `SELECT spend_wallet_on_ppv('${fan}','${id}','${creator}',100,2000,'${randomUUID()}',NULL,NULL,NULL)`
        ),
        { code: "55P03" }
      );
      await assert.rejects(
        peer.query(`SELECT set_post_archive('${creator}','${id}','archive','${token}')`),
        { code: "55P03" }
      );
    } finally {
      await peer.close();
      await db.exec(`ROLLBACK; DELETE FROM posts WHERE id='${id}';
        UPDATE profiles SET is_banned=${previous.is_banned},age_verified=${previous.age_verified} WHERE id='${creator}'`);
    }
  }
}
