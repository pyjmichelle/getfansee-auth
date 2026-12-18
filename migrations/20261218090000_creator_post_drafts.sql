BEGIN;
-- One reusable text draft per creator, outside all post, media and feed projections.
-- API validates the editor fields. Store only the private bounded JSON payload.
CREATE TABLE public.creator_post_drafts (
  owner_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  version uuid NOT NULL DEFAULT gen_random_uuid(),
  payload jsonb NOT NULL CHECK (
    jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 65536 AND
    payload - ARRAY['title','content','visibility','priceCents','previewEnabled','watermarkEnabled','tagIds'] = '{}'::jsonb
  )
);
ALTER TABLE public.creator_post_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.creator_post_drafts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.creator_post_drafts TO service_role;

CREATE FUNCTION public.creator_post_draft(p_owner uuid, p_action text, p_version uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  saved public.creator_post_drafts%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id=p_owner AND role='creator' AND is_banned IS FALSE FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'creator unavailable' USING ERRCODE='GF403'; END IF;
  IF p_action = 'read' THEN
    SELECT * INTO saved FROM public.creator_post_drafts WHERE owner_id=p_owner;
    IF NOT FOUND THEN RETURN NULL; END IF;
  ELSIF p_action = 'save' AND p_version IS NULL THEN
    INSERT INTO public.creator_post_drafts(owner_id,payload) VALUES(p_owner,p_payload)
      ON CONFLICT (owner_id) DO NOTHING RETURNING * INTO saved;
  ELSIF p_action = 'save' THEN
    UPDATE public.creator_post_drafts SET payload=p_payload, version=gen_random_uuid()
      WHERE owner_id=p_owner AND version=p_version RETURNING * INTO saved;
  ELSIF p_action = 'delete' THEN
    DELETE FROM public.creator_post_drafts WHERE owner_id=p_owner AND version=p_version;
    IF FOUND THEN RETURN 'true'::jsonb; END IF;
  ELSE
    RAISE EXCEPTION 'invalid draft operation';
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'draft changed' USING ERRCODE='GF409'; END IF;
  RETURN saved.payload || jsonb_build_object('version', saved.version);
END; $$;
REVOKE ALL ON FUNCTION public.creator_post_draft(uuid,text,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.creator_post_draft(uuid,text,uuid,jsonb) TO service_role;
COMMIT;
