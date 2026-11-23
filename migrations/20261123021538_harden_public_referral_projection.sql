-- Projection hardening after inspection of inherited view/default privileges.
-- This file is not a deployment command. Apply only after target review.
BEGIN;

-- Profile retention/privacy actions belong to controlled server workflows.
-- Client DELETE is not an application feature and bypasses INSERT/UPDATE-only
-- field guards. Preserve existing service-role grants without granting new ones.
REVOKE DELETE ON public.profiles FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS profiles_delete_own ON public.profiles;

-- Keep an owner-backed, column-limited projection so private profiles remain
-- private under 069. Scope attribution rows inside the view, not only in APIs.
-- current_user is the invoking database role for a view expression; it is not
-- the view owner used by PostgreSQL to check underlying table privileges.
CREATE OR REPLACE VIEW public.ambassador_referrals_safe
  WITH (security_barrier = true, security_invoker = false) AS
SELECT
  a.id,
  a.referrer_user_id,
  a.status,
  a.qualified_at,
  a.created_at,
  COALESCE(
    CASE WHEN p.role = 'creator' AND NOT COALESCE(p.is_banned, false)
         THEN p.display_name END,
    'Pending creator'
  ) AS display_name,
  CASE WHEN p.role = 'creator' AND NOT COALESCE(p.is_banned, false)
       THEN p.avatar_url END AS avatar_url
FROM public.creator_referral_attributions a
LEFT JOIN public.profiles p ON p.id = a.referred_user_id
WHERE a.is_fraud = false
  AND a.status <> 'fraud'
  AND (a.referrer_user_id = (SELECT auth.uid()) OR CURRENT_USER = 'service_role');

REVOKE ALL ON public.ambassador_referrals_safe FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.ambassador_referrals_safe TO authenticated, service_role;
COMMENT ON VIEW public.ambassador_referrals_safe IS
  'Referrer-scoped public labels only. Authenticated callers see their own attribution rows; service-role APIs retain filtered administrative reads. No email, KYC, earnings or risk fields.';

-- Direct anon/authenticated EXECUTE grants survive REVOKE FROM PUBLIC.
-- Restore the original service-only contract and count publicly discoverable
-- creators and approved, non-deleted posts. Duplicate IDs cannot duplicate rows.
CREATE OR REPLACE FUNCTION public.get_creator_directory_counts(p_creator_ids uuid[])
RETURNS TABLE (creator_id uuid, follower_count bigint, post_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH public_ids AS MATERIALIZED (
    SELECT p.id
    FROM public.public_creator_profiles p
    WHERE p.id = ANY(p_creator_ids)
  )
  SELECT ids.id AS creator_id, COALESCE(f.cnt, 0), COALESCE(p.cnt, 0)
  FROM public_ids ids
  LEFT JOIN (
    SELECT f.creator_id, count(*) AS cnt
    FROM public.follows f
    JOIN public_ids ids ON ids.id = f.creator_id
    GROUP BY f.creator_id
  ) f ON f.creator_id = ids.id
  LEFT JOIN (
    SELECT p.creator_id, count(*) AS cnt
    FROM public.posts p
    JOIN public_ids ids ON ids.id = p.creator_id
    WHERE p.review_status = 'approved' AND p.deleted_at IS NULL
    GROUP BY p.creator_id
  ) p ON p.creator_id = ids.id;
$$;
REVOKE ALL ON FUNCTION public.get_creator_directory_counts(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_creator_directory_counts(uuid[]) TO service_role;
COMMENT ON FUNCTION public.get_creator_directory_counts(uuid[]) IS
  'Service-role-only counts for public creators; post count includes only approved, non-deleted posts.';

COMMIT;
