BEGIN;

-- One draft per creator. The upload itself holds its place in that draft, so
-- direct deletion and publication cannot race a separately stored ID list.
ALTER TABLE public.media_uploads ADD COLUMN draft_position smallint;
ALTER TABLE public.media_uploads ADD CONSTRAINT media_draft_ready_only CHECK (
  draft_position IS NULL OR (
    draft_position BETWEEN 1 AND 10 AND state='ready'
    AND expires_at = timestamptz '9999-12-31 00:00:00+00'
  )
);
CREATE UNIQUE INDEX media_draft_position ON public.media_uploads(owner_id, draft_position)
  WHERE draft_position IS NOT NULL;

-- Both the cancel endpoint and any cleanup job must leave saved uploads alone.
-- Publishing moves ownership of the retained object to the post atomically.
CREATE FUNCTION public.guard_draft_upload() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'saved draft media' USING ERRCODE='GF409';
  END IF;
  IF NEW.state = 'attached' THEN
    -- Concurrent publishers can lock disjoint batches under FOR SHARE. Never
    -- wait for the draft while holding one upload and potentially needing more.
    BEGIN
      PERFORM 1 FROM public.creator_post_drafts WHERE owner_id=OLD.owner_id FOR UPDATE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RAISE EXCEPTION 'draft busy' USING ERRCODE='GF409';
    END;
    UPDATE public.creator_post_drafts SET version=gen_random_uuid() WHERE owner_id=OLD.owner_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'missing draft' USING ERRCODE='GF409'; END IF;
    NEW.draft_position := NULL;
  ELSIF NEW.state <> 'ready' THEN
    RAISE EXCEPTION 'saved draft media' USING ERRCODE='GF409';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.guard_draft_upload() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_draft_upload() TO service_role;
CREATE TRIGGER guard_saved_upload BEFORE DELETE OR UPDATE OF state ON public.media_uploads
FOR EACH ROW WHEN (OLD.draft_position IS NOT NULL) EXECUTE FUNCTION public.guard_draft_upload();

CREATE OR REPLACE FUNCTION public.creator_post_draft(p_owner uuid, p_action text, p_version uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  saved public.creator_post_drafts%ROWTYPE;
  requested uuid[] := '{}';
  media jsonb;
  pinned int;
BEGIN
  -- commit_media_post and create_post_once take FOR SHARE here before uploads.
  -- Serialize this owner's draft against both operations before touching rows.
  PERFORM 1 FROM public.profiles WHERE id=p_owner AND role='creator' AND is_banned IS FALSE
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'creator unavailable' USING ERRCODE='GF403'; END IF;

  SELECT * INTO saved FROM public.creator_post_drafts WHERE owner_id=p_owner;
  IF p_action = 'read' THEN
    IF NOT FOUND THEN RETURN NULL; END IF;
  ELSIF p_action IN ('delete','save') THEN
    IF saved.version IS DISTINCT FROM p_version OR (p_action='delete' AND p_version IS NULL) THEN
      RAISE EXCEPTION 'draft changed' USING ERRCODE='GF409';
    END IF;
    IF p_action='save' THEN
      IF coalesce(btrim(p_payload->>'title'),'')='' AND coalesce(btrim(p_payload->>'content'),'')='' THEN
        RAISE EXCEPTION 'draft text required' USING ERRCODE='GF422';
      END IF;
      IF p_payload ? 'uploadIds' THEN
        IF jsonb_typeof(p_payload->'uploadIds') <> 'array' OR jsonb_array_length(p_payload->'uploadIds') > 10 THEN
          RAISE EXCEPTION 'invalid media selection' USING ERRCODE='GF422';
        END IF;
        BEGIN
          requested := ARRAY(SELECT jsonb_array_elements_text(p_payload->'uploadIds')::uuid);
        EXCEPTION WHEN invalid_text_representation THEN
          RAISE EXCEPTION 'invalid media selection' USING ERRCODE='GF422';
        END;
      ELSIF EXISTS (SELECT FROM public.media_uploads WHERE owner_id=p_owner AND draft_position IS NOT NULL) THEN
        RAISE EXCEPTION 'media selection required' USING ERRCODE='GF409';
      END IF;
    END IF;

    -- Release first to support reordering under the unique index. A failed
    -- selection rolls back this change as well as any new reservations.
    UPDATE public.media_uploads SET draft_position=NULL, expires_at=clock_timestamp()+interval '24 hours'
      WHERE owner_id=p_owner AND draft_position IS NOT NULL;
    IF p_action='delete' THEN
      DELETE FROM public.creator_post_drafts WHERE owner_id=p_owner AND version=p_version;
      IF NOT FOUND THEN RAISE EXCEPTION 'draft changed' USING ERRCODE='GF409'; END IF;
      RETURN 'true'::jsonb;
    END IF;

    UPDATE public.media_uploads SET draft_position=array_position(requested,id),
      expires_at=timestamptz '9999-12-31 00:00:00+00'
      WHERE id=ANY(requested) AND owner_id=p_owner AND state='ready' AND expires_at>clock_timestamp();
    GET DIAGNOSTICS pinned = ROW_COUNT;
    -- Duplicate, missing, foreign, expired and incomplete IDs fail identically.
    IF pinned<>cardinality(requested) THEN
      RAISE EXCEPTION 'upload unavailable' USING ERRCODE='GF422';
    END IF;
    IF p_version IS NULL THEN
      INSERT INTO public.creator_post_drafts(owner_id,payload) VALUES(p_owner,p_payload-'uploadIds')
        ON CONFLICT (owner_id) DO NOTHING RETURNING * INTO saved;
    ELSE
      UPDATE public.creator_post_drafts SET payload=p_payload-'uploadIds', version=gen_random_uuid()
        WHERE owner_id=p_owner AND version=p_version RETURNING * INTO saved;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'draft changed' USING ERRCODE='GF409'; END IF;
  ELSE
    RAISE EXCEPTION 'invalid draft operation';
  END IF;

  -- No storage path, signed URL or client-supplied metadata in this projection.
  SELECT jsonb_agg(jsonb_build_object(
      'uploadId',id,'url','/api/media/uploads/' || id::text,
      'type',CASE WHEN mime_type LIKE 'image/%' THEN 'image' ELSE 'video' END,
      'fileName',file_name,'fileSize',file_size,'mimeType',mime_type
    ) ORDER BY draft_position)
    INTO media FROM public.media_uploads WHERE owner_id=p_owner AND draft_position IS NOT NULL;
  RETURN saved.payload || jsonb_build_object('version',saved.version) ||
    CASE WHEN media IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('mediaFiles',media) END;
END; $$;
REVOKE ALL ON FUNCTION public.creator_post_draft(uuid,text,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.creator_post_draft(uuid,text,uuid,jsonb) TO service_role;
COMMIT;
