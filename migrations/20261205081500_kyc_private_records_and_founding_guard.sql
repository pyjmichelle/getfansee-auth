-- Private KYC records are served only through server-side, column-limited DTOs.
-- This patch grants no identity, age, Creator or reward eligibility.
BEGIN;

REVOKE ALL ON public.kyc_sessions, public.kyc_events FROM PUBLIC, anon, authenticated;
-- Column grants survive table-level REVOKE, including inherited installations.
DO $$
DECLARE
  v_table text;
  v_columns text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['kyc_sessions', 'kyc_events'] LOOP
    SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum)
      INTO v_columns
      FROM pg_attribute
      WHERE attrelid = format('public.%I', v_table)::regclass
        AND attnum > 0 AND NOT attisdropped;
    EXECUTE format(
      'REVOKE SELECT (%s), INSERT (%s), UPDATE (%s), REFERENCES (%s) ON public.%I FROM PUBLIC, anon, authenticated',
      v_columns, v_columns, v_columns, v_columns, v_table
    );
  END LOOP;
END;
$$;

-- Keep 069's existing profile guard intact. Founding status is a separate
-- privileged field; ordinary registration and profile edits remain available.
CREATE OR REPLACE FUNCTION public.protect_profile_founding_status()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin') THEN
    IF TG_OP = 'INSERT' THEN
      IF COALESCE(NEW.is_founding_creator, false) THEN
        RAISE EXCEPTION 'Founding Creator status requires the server'
          USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.is_founding_creator IS DISTINCT FROM OLD.is_founding_creator THEN
      RAISE EXCEPTION 'Founding Creator status requires the server'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_profile_founding_status ON public.profiles;
CREATE TRIGGER protect_profile_founding_status
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_profile_founding_status();
REVOKE ALL ON FUNCTION public.protect_profile_founding_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.protect_profile_founding_status() TO service_role;

COMMIT;
