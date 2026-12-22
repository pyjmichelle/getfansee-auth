-- Enable only alongside archive-aware API readers and the private media gateway.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $$
BEGIN
  IF to_regprocedure('public.commit_media_post(uuid,uuid,jsonb,uuid[])') IS NULL
    OR has_column_privilege('authenticated','public.posts','content','SELECT')
    OR has_column_privilege('anon','public.posts','content','SELECT')
    OR has_any_column_privilege('authenticated','public.posts','UPDATE,INSERT')
    OR has_any_column_privilege('anon','public.posts','UPDATE,INSERT')
  THEN RAISE EXCEPTION 'Private media gateway required'; END IF;
END $$;

ALTER TABLE public.posts ADD COLUMN archive_version uuid NOT NULL DEFAULT gen_random_uuid();

CREATE TABLE public.post_archive_events (
  version uuid PRIMARY KEY,
  post_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('archive','restore')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.post_archive_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.post_archive_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.post_archive_events TO service_role;

-- No client may restore, replace or edit an archived post directly. Moderation
-- can still reject or take down an archived item independently of this state.
CREATE FUNCTION public.guard_post_archive() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot insert archived posts' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.archived_at IS DISTINCT FROM OLD.archived_at OR NEW.archive_version IS DISTINCT FROM OLD.archive_version THEN
    IF current_user <> pg_get_userbyid((SELECT proowner FROM pg_proc WHERE oid=
        'public.set_post_archive(uuid,uuid,text,uuid)'::regprocedure)) THEN
      RAISE EXCEPTION 'Archive transition required' USING ERRCODE='42501';
    END IF;
  END IF;
  IF OLD.archived_at IS NOT NULL AND (
    (NEW.title,NEW.content,NEW.media_url,NEW.visibility,NEW.price_cents,NEW.creator_id)
      IS DISTINCT FROM (OLD.title,OLD.content,OLD.media_url,OLD.visibility,OLD.price_cents,OLD.creator_id)
    OR (NEW.deleted_at IS DISTINCT FROM OLD.deleted_at AND NEW.removed_by_admin IS NOT TRUE
        AND NOT (OLD.removed_by_admin IS TRUE AND NEW.removed_by_admin IS FALSE
                 AND NEW.deleted_at IS NULL AND NEW.review_status IN ('approved','rejected')
                 AND NEW.reviewed_by IS NOT NULL AND NEW.reviewed_at IS NOT NULL))
  ) THEN RAISE EXCEPTION 'Post archived' USING ERRCODE='GF409'; END IF;
  IF (NEW.title,NEW.content,NEW.visibility,NEW.price_cents,NEW.review_status,NEW.deleted_at,NEW.removed_by_admin)
     IS DISTINCT FROM (OLD.title,OLD.content,OLD.visibility,OLD.price_cents,OLD.review_status,OLD.deleted_at,OLD.removed_by_admin)
  THEN NEW.archive_version := gen_random_uuid(); END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_post_archive() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_post_archive BEFORE INSERT OR UPDATE ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.guard_post_archive();

CREATE FUNCTION public.set_post_archive(p_owner uuid,p_post uuid,p_action text,p_version uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  verified boolean;
  item public.posts%ROWTYPE;
BEGIN
  SELECT age_verified INTO verified FROM public.profiles
    WHERE id=p_owner AND role='creator' AND is_banned IS FALSE FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='GF404'; END IF;
  SELECT * INTO item FROM public.posts WHERE id=p_post AND creator_id=p_owner
    AND deleted_at IS NULL AND removed_by_admin IS FALSE FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='GF404'; END IF;
  IF item.archive_version IS DISTINCT FROM p_version
    OR item.review_status IS DISTINCT FROM 'approved'
    OR item.visibility IS NULL OR item.visibility NOT IN ('free','ppv')
    OR (item.visibility='ppv' AND verified IS NOT TRUE)
    OR p_action IS NULL OR p_action NOT IN ('archive','restore')
    OR (p_action='archive') IS DISTINCT FROM (item.archived_at IS NULL)
  THEN RAISE EXCEPTION 'Transition unavailable' USING ERRCODE='GF409'; END IF;
  UPDATE public.posts SET archived_at=CASE WHEN p_action='archive' THEN clock_timestamp() END,
    archive_version=gen_random_uuid() WHERE id=p_post RETURNING * INTO item;
  INSERT INTO public.post_archive_events(version,post_id,owner_id,action)
    VALUES(item.archive_version,p_post,p_owner,p_action);
  RETURN jsonb_build_object('archive_version',item.archive_version,'archived_at',item.archived_at);
END $$;
REVOKE ALL ON FUNCTION public.set_post_archive(uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_post_archive(uuid,uuid,text,uuid) TO service_role;

-- Even the title projection is withheld from non-owners without a purchase.
CREATE POLICY archive_limit ON public.posts AS RESTRICTIVE FOR SELECT
  USING (archived_at IS NULL OR creator_id=auth.uid() OR
    (visibility='ppv' AND review_status='approved' AND deleted_at IS NULL AND NOT removed_by_admin
      AND EXISTS(SELECT 1 FROM public.purchases p WHERE p.post_id=posts.id AND p.fan_id=auth.uid())));
-- A tag preview does not confer paid access. Preserve discoverable locked
-- previews without granting the caller access to private post columns.
CREATE FUNCTION public.post_allows_discovery(p_post uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM public.posts p WHERE p.id=p_post
    AND p.archived_at IS NULL AND p.deleted_at IS NULL AND NOT p.removed_by_admin
    AND (p.review_status='approved' OR p.creator_id=auth.uid()))
$$;
REVOKE ALL ON FUNCTION public.post_allows_discovery(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.post_allows_discovery(uuid) TO authenticated,service_role;
CREATE POLICY archive_limit ON public.post_tags AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.post_allows_discovery(post_id));
CREATE POLICY archive_limit ON public.post_likes AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.post_allows_discovery(post_id));
CREATE POLICY archive_delete_limit ON public.post_tags AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.post_allows_discovery(post_id));
REVOKE SELECT ON public.post_tags,public.post_likes,public.post_comments FROM PUBLIC,anon;

-- An entitlement must be issued by the server. A legacy direct INSERT policy
-- would let a browser manufacture an entitlement immediately before archival.
DROP POLICY IF EXISTS purchases_insert_own ON public.purchases;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.purchases FROM PUBLIC,anon,authenticated;
CREATE POLICY archive_purchase_insert ON public.purchases AS RESTRICTIVE FOR INSERT TO anon,authenticated
  WITH CHECK(false);
CREATE POLICY archive_purchase_update ON public.purchases AS RESTRICTIVE FOR UPDATE TO anon,authenticated
  USING(false) WITH CHECK(false);
CREATE POLICY archive_purchase_delete ON public.purchases AS RESTRICTIVE FOR DELETE TO anon,authenticated
  USING(false);

-- Preserve original RPC signatures, ownership, privileges, amounts and retry
-- rules. Apply narrowly scoped changes only against the reviewed lock sites.
DO $changes$
DECLARE
  def text;
  needle text;
BEGIN
  def:=pg_get_functiondef('public.spend_wallet_on_ppv(uuid,uuid,uuid,bigint,integer,text,text,text,timestamptz)'::regprocedure);
  needle:='v_spend := public.spend_wallet(';
  IF strpos(def,'money-account-writes:v1')=0
    OR strpos(def,'AND posts.deleted_at IS NULL' || chr(10) || '  FOR SHARE;')=0
    OR strpos(def,'FROM public.purchases')=0
    OR strpos(def,needle)<=strpos(def,'FROM public.purchases')
  THEN RAISE EXCEPTION 'Expected 065 PPV purchase lock'; END IF;
  -- Existing buyers still get an idempotent receipt. The original FOR SHARE
  -- protects the second check through commit, before any wallet debit.
  EXECUTE replace(def,needle,$patch$IF EXISTS (SELECT 1 FROM public.posts WHERE id=p_post_id AND archived_at IS NOT NULL) THEN
    RETURN json_build_object('success', false, 'error', 'Post is not available for PPV');
  END IF;
  v_spend := public.spend_wallet($patch$);

  def:=pg_get_functiondef('public.spend_wallet_on_tip(uuid,uuid,uuid,bigint,text,integer,text,text,text,timestamptz)'::regprocedure);
  needle:='AND deleted_at IS NULL FOR SHARE;';
  IF strpos(def,needle)=0 OR strpos(def,'money-account-writes:v1')=0
    THEN RAISE EXCEPTION 'Expected 065 tip lock'; END IF;
  EXECUTE replace(def,needle,'AND deleted_at IS NULL AND archived_at IS NULL FOR SHARE;');

  def:=pg_get_functiondef('public.commit_media_post(uuid,uuid,jsonb,uuid[])'::regprocedure);
  needle:='IF v_post.visibility <> ''free''';
  IF strpos(def,needle)=0 OR strpos(def,'deleted_at IS NULL FOR UPDATE;')=0 THEN
    RAISE EXCEPTION 'Expected private media edit lock';
  END IF;
  EXECUTE replace(def,needle,$patch$IF v_post.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Post archived' USING ERRCODE='GF409';
    END IF;
    $patch$ || needle);

  def:=pg_get_functiondef('public.get_creator_directory_counts(uuid[])'::regprocedure);
  needle:='AND p.deleted_at IS NULL';
  IF strpos(def,needle)=0 THEN RAISE EXCEPTION 'Expected hardened public creator counts'; END IF;
  EXECUTE replace(def,needle,needle || ' AND p.archived_at IS NULL');
END $changes$;

-- Backstop any alternate purchase path. Refunds DELETE and remain unaffected.
CREATE FUNCTION public.guard_archive_reference() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE marked timestamptz;
BEGIN
  IF TG_OP IN ('DELETE','UPDATE') AND TG_TABLE_NAME='post_tags' THEN
    SELECT archived_at INTO marked FROM public.posts WHERE id=OLD.post_id FOR SHARE;
    IF marked IS NOT NULL THEN RAISE EXCEPTION 'Post archived' USING ERRCODE='GF409'; END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  END IF;
  IF NEW.post_id IS NOT NULL THEN
    PERFORM 1 FROM public.posts WHERE id=NEW.post_id AND archived_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Post unavailable' USING ERRCODE='GF409'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_archive_reference() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_archive_purchase BEFORE INSERT OR UPDATE OF post_id,fan_id ON public.purchases
  FOR EACH ROW EXECUTE FUNCTION public.guard_archive_reference();
CREATE TRIGGER guard_archive_comment BEFORE INSERT OR UPDATE OF post_id ON public.post_comments
  FOR EACH ROW EXECUTE FUNCTION public.guard_archive_reference();
CREATE TRIGGER guard_archive_like BEFORE INSERT OR UPDATE OF post_id ON public.post_likes
  FOR EACH ROW EXECUTE FUNCTION public.guard_archive_reference();
CREATE TRIGGER guard_archive_tag BEFORE INSERT OR UPDATE OR DELETE ON public.post_tags
  FOR EACH ROW EXECUTE FUNCTION public.guard_archive_reference();

ALTER TABLE public.posts DROP CONSTRAINT posts_archive_writes_disabled;
COMMIT;
