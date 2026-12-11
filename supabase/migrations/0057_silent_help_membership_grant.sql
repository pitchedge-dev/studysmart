-- StudySMART — silent-help: grant the membership columns its RLS
-- policy reads (Wave 35 Job D, Dec 11 2026).
-- Apply in the Supabase SQL editor. Safe to re-run (GRANT is
-- idempotent; the policy replacements drop-if-exists first).
-- The parent applies it live; nothing in this file is applied by
-- the agent.
--
-- WHY THIS EXISTS (live defect, Vercel runtime logs Dec 10–11):
--   GET /api/silent-help kept failing with
--   "[/api/silent-help] list failed: permission denied for table
--   school_memberships" (42501) — AFTER migration 0054 granted
--   silent_help_alerts itself to anon/authenticated.
--
-- ROOT CAUSE (the 0054 lesson, one table deeper):
--   The route (app/api/silent-help/route.ts) never queries
--   school_memberships directly. It runs on the ANON client
--   (getSupabase(), no session token — the student button posts
--   signed-out, and the teacher dashboard polls the same route).
--   But the RLS policies on silent_help_alerts (migration 0017,
--   "staff read school alerts" / "staff resolve school alerts")
--   contain a subquery:
--       exists (select 1 from public.school_memberships m
--               where m.school_id = silent_help_alerts.school_id
--                 and m.user_id = auth.uid()
--                 and m.role in ('teacher', 'school_admin')
--                 and m.status = 'active')
--   Policy expressions run as the QUERYING role, and Postgres
--   checks the table GRANT before RLS: migration 0016 granted
--   school_memberships to `authenticated` ONLY, so every anon
--   list poll died with 42501 on the policy's subquery before a
--   single alert row could be evaluated. Granting the alerts
--   table (0054) was necessary but not sufficient.
--
-- WHAT IS GRANTED: exactly the four columns the policy subquery
-- reads, SELECT only, to `anon` only. Nothing more:
--   - `authenticated` already holds full grants on
--     school_memberships from migration 0016, so it needs nothing.
--   - `service_role` is not used by this route, so it gets nothing.
--   - No INSERT/UPDATE/DELETE: the route never writes memberships.
--   - Column-level, not table-level: anon cannot read any other
--     membership column (id, created_at, …) even by asking.
-- RLS on school_memberships still gates every row: its SELECT
-- policy ("Members can view their school roster", 0016) requires
-- is_school_member(school_id) or auth.uid() = user_id, both false
-- for an anonymous caller, so a direct anon query of these columns
-- returns zero rows. The grant only lets the policy subquery RUN;
-- it exposes no roster data. (For a signed-in staff caller the
-- route now forwards their session token, so auth.uid() is real
-- and the staff branch can actually match — see the route.)
--
-- ALSO FIXED HERE: the 0017 policies check m.status = 'active',
-- but school_memberships.status can only be
-- 'pending' / 'approved' / 'rejected' (0016 check constraint) —
-- 'active' never occurs, so the staff branch could NEVER match,
-- even for a signed-in teacher with every grant in place. The
-- policies are recreated below with status = 'approved', the same
-- value is_school_staff() (0016) checks. Everything else about
-- the policies is unchanged.

grant select (school_id, user_id, role, status)
  on public.school_memberships to anon;

drop policy if exists "staff read school alerts" on public.silent_help_alerts;
create policy "staff read school alerts" on public.silent_help_alerts
  for select using (
    school_id is null or exists (
      select 1 from public.school_memberships m
      where m.school_id = silent_help_alerts.school_id
        and m.user_id = auth.uid()
        and m.role in ('teacher', 'school_admin')
        and m.status = 'approved'
    )
  );

drop policy if exists "staff resolve school alerts" on public.silent_help_alerts;
create policy "staff resolve school alerts" on public.silent_help_alerts
  for update using (
    school_id is null or exists (
      select 1 from public.school_memberships m
      where m.school_id = silent_help_alerts.school_id
        and m.user_id = auth.uid()
        and m.role in ('teacher', 'school_admin')
        and m.status = 'approved'
    )
  ) with check (true);
