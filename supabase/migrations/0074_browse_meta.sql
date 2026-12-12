-- StudySMART — Browse creator verification + popularity (Wave 43.1).
-- Apply in the Supabase SQL editor after 0073. The parent applies
-- it live; nothing in this file is applied by the agent.
--
-- ROOT CAUSE of the preview defect ("Creator verification and
-- popularity counts aren't available"): /api/browse/meta reads
-- study_guides / favorites / school_memberships with the
-- service-role client, but NO migration ever granted service_role
-- SELECT on those three tables (0014 granted study_guides +
-- favorites to anon/authenticated; 0016 granted school_memberships
-- to authenticated). Supabase stopped auto-granting new public
-- tables, and a service key bypasses RLS but still needs the table
-- GRANT — so every meta read failed 42501 and the route answered
-- 503, disabling the verified-only toggle + Most Popular sort.
--
-- Fix, two layers:
--   1. The missing service_role SELECT grants (same pattern as
--      0054), so the existing route path works.
--   2. browse_meta(p_guide_ids) — a SECURITY DEFINER function the
--      route calls through the anon client FIRST, so Browse meta
--      no longer depends on the hand-typed Vercel service key at
--      all (that key has been wrong before — Waves 12/33). The
--      function only ever reports PUBLIC guides: favorite counts
--      per public guide and {schoolVerified, teacher} booleans per
--      author of a public guide. No names, no school names, no
--      membership details, nothing about private guides.

grant select on public.study_guides to service_role;
grant select on public.favorites to service_role;
grant select on public.school_memberships to service_role;

create or replace function public.browse_meta(p_guide_ids uuid[])
returns jsonb
language sql
security definer
stable
set search_path = public
as $$
  with public_guides as (
    select id, user_id
    from public.study_guides
    where id = any (p_guide_ids) and is_public = true
  ),
  fav_counts as (
    select pg.id as guide_id, count(f.guide_id)::int as n
    from public_guides pg
    left join public.favorites f on f.guide_id = pg.id
    group by pg.id
  ),
  creators as (
    select
      pg.user_id,
      bool_or(m.status = 'approved') as school_verified,
      bool_or(m.status = 'approved' and m.role in ('teacher', 'school_admin')) as teacher
    from (select distinct user_id from public_guides) pg
    left join public.school_memberships m on m.user_id = pg.user_id
    group by pg.user_id
  )
  select jsonb_build_object(
    'favoriteCounts', coalesce(
      (select jsonb_object_agg(guide_id::text, n) from fav_counts),
      '{}'::jsonb
    ),
    'creators', coalesce(
      (
        select jsonb_object_agg(
          user_id::text,
          jsonb_build_object(
            'schoolVerified', coalesce(school_verified, false),
            'teacher', coalesce(teacher, false)
          )
        )
        from creators
      ),
      '{}'::jsonb
    )
  );
$$;

grant execute on function public.browse_meta(uuid[])
  to anon, authenticated, service_role;

notify pgrst, 'reload schema';
