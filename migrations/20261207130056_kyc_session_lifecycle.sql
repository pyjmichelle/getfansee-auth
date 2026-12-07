-- Local candidate only. No provider retry/reconciliation contract is assumed.
BEGIN;
CREATE TABLE IF NOT EXISTS public.kyc_session_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('reserved','response_ready','completed')),
  expected_status text,
  expected_session_id text,
  provider_response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state = 'reserved' AND provider_response IS NULL) OR
    (state IN ('response_ready','completed') AND provider_response IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS kyc_session_attempts_one_open
  ON public.kyc_session_attempts(user_id) WHERE state <> 'completed';
ALTER TABLE public.kyc_session_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.kyc_session_attempts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.kyc_session_attempts TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_kyc_session_v1(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_attempt public.kyc_session_attempts%ROWTYPE;
  v_current public.creator_verifications%ROWTYPE;
  v_session public.kyc_sessions%ROWTYPE;
  v_seen text;
  v_status text;
  v_count integer;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'Invalid session owner'; END IF;
  -- Serializes creators even before a verification row exists. Never held over HTTP.
  PERFORM pg_advisory_xact_lock(hashtextextended('kyc-session:' || p_user_id::text, 0));
  SELECT * INTO v_attempt FROM public.kyc_session_attempts
    WHERE user_id = p_user_id AND state <> 'completed' FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object('outcome', CASE WHEN v_attempt.state = 'response_ready'
      THEN 'recover' ELSE 'uncertain' END, 'attempt_id', v_attempt.id);
  END IF;
  SELECT kyc_session_id INTO v_seen FROM public.creator_verifications WHERE user_id = p_user_id;
  -- Same session -> current lock order as the identity fact RPC.
  SELECT * INTO v_session FROM public.kyc_sessions
    WHERE external_session_id = v_seen AND user_id = p_user_id FOR UPDATE;
  SELECT * INTO v_current FROM public.creator_verifications WHERE user_id = p_user_id FOR UPDATE;
  IF v_current.kyc_session_id IS DISTINCT FROM v_seen THEN
    RAISE EXCEPTION 'Current session changed; retry reservation';
  END IF;
  v_status := CASE v_current.status WHEN 'pending' THEN 'submitted'
    WHEN 'rejected' THEN 'declined' ELSE COALESCE(v_current.status, 'not_started') END;
  IF v_status IN ('initiated','in_progress') THEN
    IF v_session.id IS NULL OR v_session.provider IS DISTINCT FROM 'didit' OR
      v_current.kyc_provider IS DISTINCT FROM 'didit' OR NULLIF(v_session.verification_url,'') IS NULL THEN
      RAISE EXCEPTION 'Bound session unavailable';
    END IF;
    -- Repair the old non-atomic writer's audit gap before returning continuation.
    IF NOT EXISTS (SELECT 1 FROM public.kyc_events WHERE user_id = p_user_id
      AND provider = 'didit' AND external_session_id = v_seen AND event_type = 'session.created') THEN
      INSERT INTO public.kyc_events(user_id,event_type,external_session_id,
        internal_status_before,internal_status_after,payload_json)
        VALUES(p_user_id,'session.created',v_seen,NULL,'initiated','{"recovered":true}'::jsonb);
      GET DIAGNOSTICS v_count = ROW_COUNT;
      IF v_count <> 1 THEN RAISE EXCEPTION 'Session audit repair failed'; END IF;
    END IF;
    RETURN jsonb_build_object('outcome','existing','session_id',v_seen,
      'verification_url',v_session.verification_url,'session_token',COALESCE(v_session.session_token,''));
  END IF;
  IF v_status NOT IN ('not_started','declined','expired','resubmission_required','error') THEN
    RETURN jsonb_build_object('outcome','unavailable','status',v_status);
  END IF;
  IF v_current.id IS NOT NULL AND (v_current.kyc_provider IS DISTINCT FROM 'didit' OR
    v_current.status NOT IN ('not_started','declined','rejected','expired','resubmission_required','error')) THEN
    RETURN jsonb_build_object('outcome','unavailable','status',v_status);
  END IF;
  -- Old partial INSERTs cannot safely be assigned by timestamp or vendor metadata.
  IF EXISTS (SELECT 1 FROM public.kyc_sessions s WHERE s.user_id = p_user_id
    AND s.external_session_id IS DISTINCT FROM v_seen AND NOT EXISTS (
      SELECT 1 FROM public.kyc_events e WHERE e.user_id = p_user_id
        AND e.external_session_id = s.external_session_id AND e.event_type = 'session.created')) THEN
    RETURN jsonb_build_object('outcome','legacy_orphan');
  END IF;
  INSERT INTO public.kyc_session_attempts(user_id,state,expected_status,expected_session_id)
    VALUES(p_user_id,'reserved',v_current.status,v_seen) RETURNING * INTO v_attempt;
  IF v_attempt.id IS NULL THEN RAISE EXCEPTION 'Session reservation failed'; END IF;
  RETURN jsonb_build_object('outcome','reserved','attempt_id',v_attempt.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_kyc_session_v1(p_user_id uuid,p_attempt_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_attempt public.kyc_session_attempts%ROWTYPE;
  v_current public.creator_verifications%ROWTYPE;
  v_response jsonb;
  v_session_id text;
  v_count integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('kyc-session:' || p_user_id::text, 0));
  SELECT * INTO v_attempt FROM public.kyc_session_attempts
    WHERE id = p_attempt_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_attempt.state NOT IN ('response_ready','completed') THEN
    RAISE EXCEPTION 'Session response unavailable';
  END IF;
  v_response := v_attempt.provider_response;
  v_session_id := v_response->>'session_id';
  IF NULLIF(btrim(v_session_id),'') IS NULL OR
    NULLIF(btrim(v_response->>'verification_url'),'') IS NULL THEN
    RAISE EXCEPTION 'Invalid session response';
  END IF;
  IF v_attempt.state = 'completed' THEN
    -- Lock in the webhook order and reject stale continuation without reserving again.
    PERFORM 1 FROM public.kyc_sessions WHERE user_id = p_user_id
      AND external_session_id = v_session_id AND provider = 'didit' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Completed session unavailable'; END IF;
    SELECT * INTO v_current FROM public.creator_verifications WHERE user_id = p_user_id FOR UPDATE;
    IF v_current.kyc_provider IS DISTINCT FROM 'didit' OR
      v_current.kyc_session_id IS DISTINCT FROM v_session_id OR
      v_current.status NOT IN ('initiated','in_progress') THEN
      RETURN jsonb_build_object('outcome','unavailable');
    END IF;
    RETURN jsonb_build_object('outcome','existing','session_id',v_session_id,
      'verification_url',v_response->>'verification_url','session_token',COALESCE(v_response->>'session_token',''));
  END IF;
  -- The new session is not visible to webhook transactions until this commits.
  INSERT INTO public.kyc_sessions(user_id,external_session_id,workflow_id,verification_url,
    session_token,status,vendor_data) VALUES(p_user_id,v_session_id,v_response->>'workflow_id',
    v_response->>'verification_url',v_response->>'session_token','initiated',p_user_id::text);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Session insert failed'; END IF;
  SELECT * INTO v_current FROM public.creator_verifications WHERE user_id = p_user_id FOR UPDATE;
  IF v_current.status IS DISTINCT FROM v_attempt.expected_status OR
    v_current.kyc_session_id IS DISTINCT FROM v_attempt.expected_session_id THEN
    RAISE EXCEPTION 'Verification changed during session creation';
  END IF;
  IF v_current.id IS NULL THEN
    INSERT INTO public.creator_verifications(user_id,status,kyc_provider,kyc_session_id,
      kyc_verification_url,kyc_external_status,kyc_started_at,kyc_last_error)
      VALUES(p_user_id,'initiated','didit',v_session_id,v_response->>'verification_url',
        v_response->>'status',now(),NULL);
  ELSE
    IF v_current.kyc_provider IS DISTINCT FROM 'didit' THEN RAISE EXCEPTION 'Provider changed'; END IF;
    UPDATE public.creator_verifications SET status = 'initiated',kyc_provider = 'didit',
      kyc_session_id = v_session_id,kyc_verification_url = v_response->>'verification_url',
      kyc_external_status = v_response->>'status',kyc_started_at = now(),kyc_last_error = NULL
      WHERE id = v_current.id AND user_id = p_user_id;
  END IF;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Verification initialization failed'; END IF;
  INSERT INTO public.kyc_events(user_id,event_type,external_session_id,
    internal_status_before,internal_status_after) VALUES(p_user_id,'session.created',
      v_session_id,CASE v_attempt.expected_status WHEN 'rejected' THEN 'declined'
        ELSE COALESCE(v_attempt.expected_status,'not_started') END,'initiated');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Session audit failed'; END IF;
  UPDATE public.kyc_session_attempts SET state = 'completed',updated_at = now()
    WHERE id = p_attempt_id AND user_id = p_user_id AND state = 'response_ready';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Session completion failed'; END IF;
  RETURN jsonb_build_object('outcome','created','session_id',v_session_id,
    'verification_url',v_response->>'verification_url','session_token',COALESCE(v_response->>'session_token',''));
END;
$$;
-- Explicit invoker dependencies, independent of installation default grants.
GRANT SELECT, INSERT, UPDATE ON public.kyc_sessions, public.creator_verifications TO service_role;
GRANT SELECT, INSERT ON public.kyc_events TO service_role;
REVOKE ALL ON FUNCTION public.reserve_kyc_session_v1(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finalize_kyc_session_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_kyc_session_v1(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_kyc_session_v1(uuid,uuid) TO service_role;
COMMIT;
