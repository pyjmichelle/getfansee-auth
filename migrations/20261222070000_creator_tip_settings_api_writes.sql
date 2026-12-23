-- Only the authenticated Creator API writes these settings via service_role.
-- Preserve existing SELECT policies for the support panel and owner reads.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
ON TABLE public.creator_tip_settings FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_table_privilege(client_role, 'public.creator_tip_settings', 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       OR has_any_column_privilege(client_role, 'public.creator_tip_settings', 'INSERT, UPDATE, REFERENCES') THEN
      RAISE EXCEPTION 'Unexpected direct tip settings writes for %', client_role;
    END IF;
  END LOOP;
  IF NOT (has_table_privilege('service_role', 'public.creator_tip_settings', 'SELECT')
    AND has_table_privilege('service_role', 'public.creator_tip_settings', 'INSERT')
    AND has_table_privilege('service_role', 'public.creator_tip_settings', 'UPDATE')) THEN
    RAISE EXCEPTION 'Missing Creator API privileges';
  END IF;
END $$;
