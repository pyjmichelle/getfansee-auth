-- Identity facts only: no age, Creator, founding or referral qualification.
BEGIN;
CREATE TABLE IF NOT EXISTS public.kyc_identity_fact_receipts (
  fact_key text PRIMARY KEY CHECK (fact_key ~ '^[0-9a-f]{64}$'),
  external_session_id text NOT NULL,
  external_status text NOT NULL,
  webhook_type text NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  outcome text NOT NULL CHECK (outcome IN ('applied', 'skipped')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (external_session_id, external_status, webhook_type)
);
ALTER TABLE public.kyc_identity_fact_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.kyc_identity_fact_receipts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.kyc_identity_fact_receipts TO service_role;

CREATE OR REPLACE FUNCTION public.apply_didit_identity_fact_v1(
  p_session_id text, p_external_status text, p_webhook_type text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_session public.kyc_sessions%ROWTYPE;
  v_current public.creator_verifications%ROWTYPE;
  v_key text;
  v_before text;
  v_after text;
  v_reason text;
  v_count integer;
  v_core jsonb;
BEGIN
  IF p_session_id IS NULL OR btrim(p_session_id) = ''
    OR p_external_status IS NULL OR btrim(p_external_status) = ''
    OR p_webhook_type IS NULL OR btrim(p_webhook_type) = '' THEN
    RAISE EXCEPTION 'Invalid identity fact' USING ERRCODE = '22023';
  END IF;
  v_key := encode(sha256(convert_to('didit-identity-fact:v1:' ||
    octet_length(convert_to(p_session_id, 'UTF8'))::text || ':' || p_session_id ||
    octet_length(convert_to(p_external_status, 'UTF8'))::text || ':' || p_external_status ||
    octet_length(convert_to(p_webhook_type, 'UTF8'))::text || ':' || p_webhook_type, 'UTF8')), 'hex');
  -- Lock session first, then its owner's current verification, including stale facts.
  SELECT * INTO v_session FROM public.kyc_sessions
    WHERE external_session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR v_session.provider IS DISTINCT FROM 'didit' THEN
    RAISE EXCEPTION 'Identity session unavailable';
  END IF;
  IF EXISTS (SELECT 1 FROM public.age_assurance_checks
    WHERE provider = 'didit' AND provider_session_id = p_session_id) THEN
    RAISE EXCEPTION 'Ambiguous identity session';
  END IF;
  SELECT * INTO v_current FROM public.creator_verifications
    WHERE user_id = v_session.user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Current identity verification unavailable'; END IF;
  IF v_current.kyc_provider IS DISTINCT FROM 'didit' THEN
    RAISE EXCEPTION 'Current identity provider unavailable';
  END IF;
  IF EXISTS (SELECT 1 FROM public.kyc_identity_fact_receipts WHERE fact_key = v_key) THEN
    RETURN jsonb_build_object('outcome', 'duplicate', 'fact_key', v_key);
  END IF;
  v_before := CASE v_current.status WHEN 'pending' THEN 'submitted'
    WHEN 'rejected' THEN 'declined' ELSE v_current.status END;
  v_after := CASE p_external_status
    WHEN 'Not Started' THEN 'initiated' WHEN 'In Progress' THEN 'in_progress'
    WHEN 'In Review' THEN 'submitted' WHEN 'Approved' THEN 'approved'
    WHEN 'Declined' THEN 'declined' WHEN 'Abandoned' THEN 'expired'
    WHEN 'Expired' THEN 'expired' ELSE NULL END;
  IF v_current.kyc_session_id IS DISTINCT FROM p_session_id THEN
    v_reason := 'superseded_session';
  ELSIF p_webhook_type <> 'status.updated' THEN
    v_reason := 'unsupported_event';
  ELSIF v_after IS NULL THEN
    v_reason := 'unknown_status';
  ELSIF NOT COALESCE(
    (v_before = 'initiated' AND v_after IN ('in_progress','submitted','approved','declined','expired')) OR
    (v_before = 'in_progress' AND v_after IN ('submitted','approved','declined','expired')) OR
    (v_before = 'submitted' AND v_after IN ('approved','declined','expired')), false) THEN
    v_reason := 'invalid_transition';
  END IF;
  v_core := jsonb_build_object('session_id',p_session_id,'status',p_external_status,
    'webhook_type',p_webhook_type);
  INSERT INTO public.kyc_identity_fact_receipts
    (fact_key,external_session_id,external_status,webhook_type,user_id,outcome,reason)
    VALUES (v_key,p_session_id,p_external_status,p_webhook_type,v_session.user_id,
      CASE WHEN v_reason IS NULL THEN 'applied' ELSE 'skipped' END,v_reason);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Identity receipt insert failed'; END IF;
  IF v_reason IS NULL THEN
    UPDATE public.creator_verifications SET status = v_after,
      kyc_external_status = p_external_status, kyc_raw_payload = v_core,
      kyc_submitted_at = CASE WHEN v_after = 'submitted' THEN now() ELSE kyc_submitted_at END,
      kyc_decided_at = CASE WHEN v_after IN ('approved','declined') THEN now() ELSE kyc_decided_at END
      WHERE id = v_current.id AND user_id = v_session.user_id AND kyc_session_id = p_session_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> 1 THEN RAISE EXCEPTION 'Identity verification update failed'; END IF;
    UPDATE public.kyc_sessions SET status = v_after
      WHERE id = v_session.id AND user_id = v_session.user_id AND external_session_id = p_session_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> 1 THEN RAISE EXCEPTION 'Identity session update failed'; END IF;
  END IF;
  INSERT INTO public.kyc_events (user_id,event_type,external_session_id,
    internal_status_before,internal_status_after,payload_json,error_message)
    VALUES (v_session.user_id,p_webhook_type,p_session_id,v_before,
      CASE WHEN v_reason IS NULL THEN v_after ELSE v_before END,v_core,v_reason);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Identity audit insert failed'; END IF;
  RETURN jsonb_build_object('outcome',CASE WHEN v_reason IS NULL THEN 'applied' ELSE 'skipped' END,
    'fact_key',v_key,'reason',v_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.apply_didit_identity_fact_v1(text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_didit_identity_fact_v1(text,text,text) TO service_role;
-- Explicit invoker dependencies; do not rely on installation default grants.
GRANT SELECT, UPDATE ON public.kyc_sessions, public.creator_verifications TO service_role;
GRANT INSERT ON public.kyc_events TO service_role;
GRANT SELECT ON public.age_assurance_checks TO service_role;
COMMIT;
