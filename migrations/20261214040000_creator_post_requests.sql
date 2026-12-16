BEGIN;
-- One record per saved post. No raw post body or media metadata in this table.
CREATE TABLE public.creator_post_requests (
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  payload_hash bytea NOT NULL CHECK (octet_length(payload_hash) = 32),
  post_id uuid NOT NULL UNIQUE REFERENCES public.posts(id) ON DELETE CASCADE,
  PRIMARY KEY (owner_id, request_id)
);
ALTER TABLE public.creator_post_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.creator_post_requests FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.creator_post_requests TO service_role;

CREATE FUNCTION public.create_post_once(p_owner uuid, p_request uuid, p_fields jsonb,
  p_uploads uuid[], p_lookup_only boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  prior public.creator_post_requests%ROWTYPE;
  fingerprint bytea;
  saved uuid;
BEGIN
  IF p_owner IS NULL OR p_request IS NULL OR p_fields IS NULL OR p_uploads IS NULL
     OR p_lookup_only IS NULL THEN RAISE EXCEPTION 'invalid request'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_owner::text || '/' || p_request::text, 0));
  PERFORM 1 FROM public.profiles WHERE id=p_owner AND role='creator' AND is_banned IS FALSE FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'creator unavailable'; END IF;
  fingerprint := sha256(convert_to(jsonb_build_array(p_fields,p_uploads)::text,'UTF8'));
  SELECT * INTO prior FROM public.creator_post_requests
    WHERE owner_id=p_owner AND request_id=p_request;
  IF FOUND THEN
    IF prior.payload_hash <> fingerprint OR NOT EXISTS (
      SELECT 1 FROM public.posts WHERE id=prior.post_id AND creator_id=p_owner AND deleted_at IS NULL
    ) THEN RAISE EXCEPTION 'post request conflict' USING ERRCODE='GF409'; END IF;
    RETURN prior.post_id;
  END IF;
  IF p_lookup_only THEN RETURN NULL; END IF;
  saved := public.commit_media_post(p_owner,NULL,p_fields,p_uploads);
  INSERT INTO public.creator_post_requests(owner_id,request_id,payload_hash,post_id)
    VALUES(p_owner,p_request,fingerprint,saved);
  RETURN saved;
END; $$;
REVOKE ALL ON FUNCTION public.create_post_once(uuid,uuid,jsonb,uuid[],boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_post_once(uuid,uuid,jsonb,uuid[],boolean) TO service_role;
COMMIT;
