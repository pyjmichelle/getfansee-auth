-- Expand before deploying archive-aware readers. No writes until discovery,
-- checkout, moderation, RLS and the owner-only transition are all coordinated.
BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE public.posts ADD COLUMN archived_at timestamptz,
  ADD CONSTRAINT posts_archive_writes_disabled CHECK (archived_at IS NULL) NOT VALID;
COMMENT ON COLUMN public.posts.archived_at IS
  'Server timestamp of ordinary creator archival. NULL means not archived. Independent of review and deletion.';
COMMIT;
