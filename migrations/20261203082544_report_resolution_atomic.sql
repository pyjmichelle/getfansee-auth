BEGIN;

-- Local draft only. Service API owns moderation; browser roles cannot forge audit state.
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS resolved_at timestamptz;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS resolution_action text;
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS resolution_notes text;

REVOKE INSERT, UPDATE, DELETE ON public.reports FROM PUBLIC, anon, authenticated;
-- Also remove column-level grants, which survive a table-level REVOKE.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT attname FROM pg_attribute WHERE attrelid='public.reports'::regclass AND attnum>0 AND NOT attisdropped LOOP
    EXECUTE format('REVOKE INSERT (%I), UPDATE (%I) ON public.reports FROM PUBLIC, anon, authenticated', c.attname,c.attname);
  END LOOP;
END $$;
GRANT INSERT (reporter_id,reported_type,reported_id,reason,description,status) ON public.reports TO authenticated;
DROP POLICY IF EXISTS reports_insert_own ON public.reports;
CREATE POLICY reports_insert_own ON public.reports FOR INSERT TO authenticated
WITH CHECK ((SELECT auth.uid())=reporter_id AND status='pending' AND resolved_by IS NULL
  AND resolved_at IS NULL AND resolution_action IS NULL AND resolution_notes IS NULL);
-- Restrictive guard also constrains any previously installed permissive INSERT/ALL policy.
DROP POLICY IF EXISTS reports_pending_insert_guard ON public.reports;
CREATE POLICY reports_pending_insert_guard ON public.reports AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK ((SELECT auth.uid())=reporter_id AND status='pending' AND resolved_by IS NULL
  AND resolved_at IS NULL AND resolution_action IS NULL AND resolution_notes IS NULL);

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS reports_own_select_guard ON public.reports;
CREATE POLICY reports_own_select_guard ON public.reports AS RESTRICTIVE FOR SELECT TO authenticated
USING ((SELECT auth.uid())=reporter_id);

-- Reporter reads expose only the report they submitted, never internal moderation notes.
REVOKE SELECT ON public.reports FROM PUBLIC,anon,authenticated;
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT attname FROM pg_attribute WHERE attrelid='public.reports'::regclass AND attnum>0 AND NOT attisdropped LOOP
    EXECUTE format('REVOKE SELECT (%I) ON public.reports FROM PUBLIC,anon,authenticated',c.attname);
  END LOOP;
END $$;
GRANT SELECT(id,reporter_id,reported_type,reported_id,reason,description,status,created_at,updated_at) ON public.reports TO authenticated;

CREATE TABLE public.report_resolution_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Historical identifier intentionally has no FK: existing account/report deletion must work.
  report_id uuid NOT NULL UNIQUE,
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK(action IN ('delete','ban','no_violation')),
  -- Free text may contain personal data. Retention and notes cleanup remain launch decisions.
  notes text CHECK(char_length(notes)<=2000),
  report_status_before text NOT NULL,
  report_status_after text NOT NULL,
  target_before jsonb NOT NULL,
  target_after jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.report_resolution_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.report_resolution_events FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.report_resolution_events TO service_role;

CREATE OR REPLACE FUNCTION public.resolve_report_atomic(p_actor_id uuid,p_report_id uuid,p_action text,p_notes text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE r public.reports%ROWTYPE; actor public.profiles%ROWTYPE; before_flags jsonb; after_flags jsonb;
BEGIN
  IF p_actor_id IS NULL OR p_report_id IS NULL OR p_action IS NULL OR p_action NOT IN ('delete','ban','no_violation')
     OR char_length(p_notes)>2000 THEN RETURN 'invalid'; END IF;
  p_notes := nullif(btrim(p_notes),'');
  SELECT * INTO r FROM public.reports WHERE id=p_report_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  -- Lock and recheck current database role/ban; never trust a stale HTTP role claim.
  SELECT * INTO actor FROM public.profiles WHERE id=p_actor_id FOR UPDATE;
  IF NOT FOUND OR actor.role IS DISTINCT FROM 'admin' OR actor.is_banned IS DISTINCT FROM false
     OR actor.ban_until > now() THEN RETURN 'forbidden'; END IF;
  IF r.status <> 'pending' THEN
    IF r.status='resolved' AND r.resolution_action=p_action AND r.resolution_notes IS NOT DISTINCT FROM p_notes
       AND r.resolved_by=p_actor_id AND r.resolved_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.report_resolution_events e WHERE e.report_id=p_report_id
         AND e.actor_id=p_actor_id AND e.action=p_action AND e.notes IS NOT DISTINCT FROM p_notes
         AND e.report_status_before='pending' AND e.report_status_after='resolved')
       THEN RETURN 'ok'; END IF;
    RETURN 'conflict';
  END IF;
  IF (p_action='delete' AND r.reported_type<>'post') OR (p_action='ban' AND r.reported_type<>'user')
     THEN RETURN 'invalid'; END IF;
  -- no_violation resolves only the report, including reports whose targets no longer exist.
  IF r.reported_type NOT IN ('post','user','comment') THEN RETURN 'invalid'; END IF;
  IF p_action <> 'no_violation' THEN
  IF r.reported_type='post' THEN
    PERFORM 1 FROM public.posts WHERE id=r.reported_id FOR UPDATE;
  ELSIF r.reported_type='user' THEN
    PERFORM 1 FROM public.profiles WHERE id=r.reported_id FOR UPDATE;
  ELSIF r.reported_type='comment' THEN
    PERFORM 1 FROM public.post_comments WHERE id=r.reported_id FOR UPDATE;
  ELSE RETURN 'invalid';
  END IF;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  END IF;
  before_flags := '{}'::jsonb;
  IF p_action='delete' THEN
    SELECT jsonb_build_object('deleted_at',deleted_at,'removed_by_admin',removed_by_admin) INTO before_flags FROM public.posts WHERE id=r.reported_id;
  ELSIF p_action='ban' THEN
    SELECT jsonb_build_object('is_banned',is_banned) INTO before_flags FROM public.profiles WHERE id=r.reported_id;
  END IF;
  IF p_action='delete' THEN
    UPDATE public.posts SET deleted_at=coalesce(deleted_at,now()),removed_by_admin=true WHERE id=r.reported_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Report target update failed'; END IF;
  ELSIF p_action='ban' THEN
    UPDATE public.profiles SET is_banned=true WHERE id=r.reported_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Report target update failed'; END IF;
  END IF;
  UPDATE public.reports SET status='resolved',resolved_by=p_actor_id,resolved_at=now(),
    resolution_action=p_action,resolution_notes=p_notes WHERE id=p_report_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report resolution update failed'; END IF;
  after_flags := '{}'::jsonb;
  IF p_action='delete' THEN
    SELECT jsonb_build_object('deleted_at',deleted_at,'removed_by_admin',removed_by_admin) INTO after_flags FROM public.posts WHERE id=r.reported_id;
  ELSIF p_action='ban' THEN
    SELECT jsonb_build_object('is_banned',is_banned) INTO after_flags FROM public.profiles WHERE id=r.reported_id;
  END IF;
  INSERT INTO public.report_resolution_events(report_id,actor_id,action,notes,report_status_before,report_status_after,target_before,target_after)
  VALUES(p_report_id,p_actor_id,p_action,p_notes,r.status,'resolved',before_flags,after_flags);
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.resolve_report_atomic(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_report_atomic(uuid,uuid,text,text) TO service_role;

COMMIT;
