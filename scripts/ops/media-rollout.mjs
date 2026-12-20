// Generates SQL only. Do not replay the original gateway or media-draft files
// on a database that already received the expansion.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

function body(file, expected) {
  const sql = readFileSync(new URL("../../migrations/" + file, import.meta.url), "utf8");
  if (createHash("sha256").update(sql).digest("hex") !== expected)
    throw Error("Re-review media rollout before changing " + file);
  return sql.slice(sql.indexOf("BEGIN;") + 6, sql.lastIndexOf("COMMIT;")).trim();
}

const gateway = body(
  "20261126160114_private_media_gateway.sql",
  "8cec90baa3eab3f7b07629714fb6ecb890f8b9c024e2ccadedb820687fe32933"
);
const draft = body(
  "20261220010000_creator_draft_media.sql",
  "6eb5ea30de6669f8d037009089869a5c9abc22f96e119fa8f2f7728dae3ba709"
);
const boundary = gateway.indexOf("ALTER TABLE public.post_media ADD COLUMN");
if (boundary < 0) throw Error("Unknown gateway boundary");

// Run within a single migration transaction, after the text draft RPC exists.
// No changes to the privileges or schema of legacy posts and storage objects.
export const expansion = [
  "SET LOCAL lock_timeout = '2s';",
  `DO $$ BEGIN
  IF to_regprocedure('public.creator_post_draft(uuid,text,uuid,jsonb)') IS NULL
    OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.creator_post_drafts'::regclass AND relrowsecurity)
    OR to_regclass('public.media_uploads') IS NOT NULL THEN
    RAISE EXCEPTION 'Expected private text drafts without the media gateway';
  END IF;
  END $$;`,
  gateway.slice(0, boundary).trim(),
  draft,
  `DO $$ DECLARE client text;
  BEGIN
    FOREACH client IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_table_privilege(client,'public.media_uploads','SELECT,INSERT,UPDATE,DELETE')
        OR has_table_privilege(client,'public.creator_post_drafts','SELECT,INSERT,UPDATE,DELETE')
        OR has_function_privilege(client,'public.creator_post_draft(uuid,text,uuid,jsonb)','EXECUTE')
        OR has_function_privilege(client,'public.guard_draft_upload()','EXECUTE')
      THEN RAISE EXCEPTION 'Unexpected draft privileges'; END IF;
    END LOOP;
  END $$;`,
].join("\n");

// Separate coordinated cutover only after legacy URL migration and client upgrade.
// Includes destructive grant/policy changes. Never emitted by the CLI.
export const gatewayRemainder = gateway.slice(boundary);
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(expansion + "\n");
