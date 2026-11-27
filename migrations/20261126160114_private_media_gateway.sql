-- LOCAL REVIEW DRAFT ONLY. Separate approval required before any hosted execution.
BEGIN;
CREATE TABLE public.media_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.profiles(id),
  storage_bucket text NOT NULL DEFAULT 'media' CHECK (storage_bucket = 'media'),
  object_path text NOT NULL UNIQUE,
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
  file_size bigint NOT NULL,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp','video/mp4','video/quicktime')),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','ready','attached','deleting')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  attached_post_id uuid REFERENCES public.posts(id),
  CHECK (file_size > 0 AND file_size <= CASE WHEN mime_type LIKE 'image/%' THEN 20971520 ELSE 209715200 END),
  CHECK (object_path = owner_id::text || '/pending/' || id::text || '/source.' || CASE mime_type WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' WHEN 'video/mp4' THEN 'mp4' ELSE 'mov' END),
  CHECK ((state = 'attached') = (attached_post_id IS NOT NULL))
);
ALTER TABLE public.media_uploads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.media_uploads FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.media_uploads TO service_role;
CREATE INDEX media_uploads_owner_state_idx ON public.media_uploads(owner_id, state);
ALTER TABLE public.post_media ADD COLUMN storage_bucket text CHECK (storage_bucket = 'media'),
  ADD COLUMN object_path text, ADD COLUMN mime_type text,
  ADD COLUMN upload_id uuid UNIQUE REFERENCES public.media_uploads(id);
ALTER TABLE public.post_media ADD CONSTRAINT post_media_locator_complete CHECK (
  (storage_bucket IS NULL AND object_path IS NULL AND mime_type IS NULL AND upload_id IS NULL)
  OR (storage_bucket = 'media' AND object_path IS NOT NULL AND mime_type IS NOT NULL AND upload_id IS NOT NULL AND media_url = '')
);
CREATE UNIQUE INDEX post_media_locator_idx ON public.post_media(storage_bucket, object_path) WHERE object_path IS NOT NULL;
-- Remove inherited column grants too: revoking table grants alone does not revoke them.
DO $$ DECLARE v_table text; v_columns text; BEGIN
  FOREACH v_table IN ARRAY ARRAY['posts','post_media','media_uploads'] LOOP
    SELECT string_agg(quote_ident(attname), ',') INTO v_columns FROM pg_attribute
      WHERE attrelid = ('public.' || v_table)::regclass AND attnum > 0 AND NOT attisdropped;
    EXECUTE format('REVOKE SELECT (%s), INSERT (%s), UPDATE (%s), REFERENCES (%s) ON public.%I FROM PUBLIC, anon, authenticated', v_columns,v_columns,v_columns,v_columns,v_table);
  END LOOP;
END $$;
-- Old direct clients must not read legacy URLs, insert unvalidated media, or edit approved posts.
REVOKE ALL ON public.post_media FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.post_media TO service_role;
REVOKE SELECT, INSERT, UPDATE, DELETE ON public.posts FROM PUBLIC, anon, authenticated;
GRANT SELECT (id,creator_id,title,visibility,price_cents,preview_enabled,watermark_enabled,is_locked,likes_count,created_at,deleted_at,review_status) ON public.posts TO authenticated;
GRANT ALL ON public.posts TO service_role;
-- Both legacy policy families are permissive; remove every known media rule.
DROP POLICY IF EXISTS media_insert_own_folder ON storage.objects;
DROP POLICY IF EXISTS media_select_own ON storage.objects;
DROP POLICY IF EXISTS media_select_public ON storage.objects;
DROP POLICY IF EXISTS media_delete_own ON storage.objects;
DROP POLICY IF EXISTS "Users can upload to their own folder" ON storage.objects;
DROP POLICY IF EXISTS "Users can view their own files" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own files" ON storage.objects;
DROP POLICY IF EXISTS "Users can upload media" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can view their own media" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own media" ON storage.objects;
-- Restrictive fence defeats any remaining permissive policy for media, without changing other buckets.
CREATE POLICY media_gateway_only ON storage.objects AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING (bucket_id <> 'media') WITH CHECK (bucket_id <> 'media');
-- Atomic create/edit+append. Service-only invoker: does not grant browser a definer API.
CREATE FUNCTION public.commit_media_post(p_owner uuid, p_post uuid, p_fields jsonb, p_uploads uuid[])
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE v_post public.posts%ROWTYPE; v_profile public.profiles%ROWTYPE;
  v_upload public.media_uploads%ROWTYPE; v_id uuid; v_count integer; v_seen integer := 0;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_owner FOR SHARE;
  IF NOT FOUND OR v_profile.role <> 'creator' OR v_profile.is_banned IS DISTINCT FROM false THEN RAISE EXCEPTION 'creator unavailable'; END IF;
  IF p_post IS NULL THEN
    IF p_fields->>'visibility' IS NULL OR p_fields->>'visibility' NOT IN ('free','subscribers','ppv') THEN RAISE EXCEPTION 'invalid visibility'; END IF;
    IF p_fields->>'visibility' = 'ppv' AND coalesce((p_fields->>'price_cents')::integer,0) <= 0 THEN RAISE EXCEPTION 'invalid ppv price'; END IF;
    IF p_fields->>'visibility' <> 'free' AND v_profile.age_verified IS DISTINCT FROM true THEN RAISE EXCEPTION 'kyc required'; END IF;
    INSERT INTO public.posts(creator_id,title,content,visibility,price_cents,preview_enabled,watermark_enabled,is_locked,media_url)
    VALUES(p_owner,p_fields->>'title',p_fields->>'content',p_fields->>'visibility',
      CASE WHEN p_fields->>'visibility' = 'ppv' THEN (p_fields->>'price_cents')::integer ELSE 0 END,
      coalesce((p_fields->>'preview_enabled')::boolean,false),coalesce((p_fields->>'watermark_enabled')::boolean,true),p_fields->>'visibility' <> 'free',NULL)
    RETURNING * INTO v_post;
  ELSE
    SELECT * INTO v_post FROM public.posts WHERE id = p_post AND creator_id = p_owner AND deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'post unavailable'; END IF;
    IF v_post.visibility <> 'free' AND v_profile.age_verified IS DISTINCT FROM true THEN RAISE EXCEPTION 'kyc required'; END IF;
    UPDATE public.posts SET title = CASE WHEN p_fields ? 'title' THEN p_fields->>'title' ELSE title END,
      content = CASE WHEN p_fields ? 'content' THEN p_fields->>'content' ELSE content END,
      review_status = 'pending'
      WHERE id = v_post.id;
  END IF;
  SELECT count(*) INTO v_count FROM public.post_media WHERE post_id = v_post.id;
  IF v_count + cardinality(p_uploads) > 10 THEN RAISE EXCEPTION 'too many media'; END IF;
  FOR v_upload IN SELECT * FROM public.media_uploads WHERE id = ANY(p_uploads) ORDER BY id FOR UPDATE LOOP
    IF v_upload.owner_id <> p_owner OR v_upload.state <> 'ready' OR v_upload.expires_at <= now() THEN RAISE EXCEPTION 'upload unavailable'; END IF;
    INSERT INTO public.post_media(post_id,media_url,media_type,file_name,file_size,sort_order,storage_bucket,object_path,mime_type,upload_id)
    VALUES(v_post.id,'',CASE WHEN v_upload.mime_type LIKE 'image/%' THEN 'image' ELSE 'video' END,v_upload.file_name,v_upload.file_size,
      v_count + array_position(p_uploads,v_upload.id) - 1,'media',v_upload.object_path,v_upload.mime_type,v_upload.id);
    UPDATE public.media_uploads SET state = 'attached', attached_post_id = v_post.id WHERE id = v_upload.id;
    v_seen := v_seen + 1;
  END LOOP;
  IF v_seen <> cardinality(p_uploads) THEN RAISE EXCEPTION 'missing or duplicate upload'; END IF;
  RETURN v_post.id;
END $$;
REVOKE ALL ON FUNCTION public.commit_media_post(uuid,uuid,jsonb,uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_media_post(uuid,uuid,jsonb,uuid[]) TO service_role;
-- Conservative technical anti-abuse defaults, not a paid plan or billing allowance.
-- No upload FK: cancelling/deleting a ticket must not refund a still-live provider capability.
CREATE TABLE public.media_upload_issuances (
  owner_id uuid NOT NULL REFERENCES public.profiles(id),
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  file_size bigint NOT NULL CHECK (file_size > 0 AND file_size <= 209715200)
);
CREATE INDEX media_upload_issuances_owner_time_idx ON public.media_upload_issuances(owner_id, issued_at);
CREATE INDEX media_upload_issuances_time_idx ON public.media_upload_issuances(issued_at);
ALTER TABLE public.media_upload_issuances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.media_upload_issuances FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.media_upload_issuances TO service_role;
-- Lock a stable owner row before reading or reserving budgets: shared across all instances.
CREATE FUNCTION public.reserve_media_upload_issuance(p_owner uuid, p_size bigint)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE v_now timestamptz; v_count bigint; v_bytes bigint; v_latest timestamptz;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id = p_owner AND role = 'creator' AND is_banned IS FALSE FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'creator unavailable'; END IF;
  IF p_size IS NULL OR p_size <= 0 OR p_size > 209715200 THEN RAISE EXCEPTION 'invalid media size'; END IF;
  v_now := clock_timestamp();
  -- Only expired technical counters; never uploads, attachments, or Storage objects.
  DELETE FROM public.media_upload_issuances WHERE owner_id = p_owner AND issued_at <= v_now - interval '1 hour';
  SELECT count(*), coalesce(sum(file_size),0), max(issued_at) INTO v_count,v_bytes,v_latest
    FROM public.media_upload_issuances WHERE owner_id = p_owner;
  IF v_count >= 20 OR v_bytes + p_size > 2147483648 THEN
    RETURN greatest(1,ceil(extract(epoch FROM v_latest + interval '1 hour' - v_now))::integer);
  END IF;
  INSERT INTO public.media_upload_issuances(owner_id,issued_at,file_size) VALUES(p_owner,v_now,p_size);
  RETURN 0;
END $$;
REVOKE ALL ON FUNCTION public.reserve_media_upload_issuance(uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_media_upload_issuance(uuid,bigint) TO service_role;
-- Explicit, bounded service-only housekeeping. It removes no media or customer content.
CREATE FUNCTION public.prune_media_upload_issuances()
RETURNS bigint LANGUAGE sql SECURITY INVOKER SET search_path = public, pg_temp AS $$
  WITH expired AS (
    SELECT ctid FROM public.media_upload_issuances WHERE issued_at <= clock_timestamp() - interval '1 hour'
      ORDER BY issued_at LIMIT 10000 FOR UPDATE SKIP LOCKED
  ), removed AS (
    DELETE FROM public.media_upload_issuances WHERE ctid IN (SELECT ctid FROM expired) RETURNING 1
  ) SELECT count(*) FROM removed
$$;
REVOKE ALL ON FUNCTION public.prune_media_upload_issuances() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_media_upload_issuances() TO service_role;
COMMIT;
