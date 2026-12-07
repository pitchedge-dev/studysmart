-- StudySMART — Let teachers/admins create class codes without the
-- service key (Wave 13 Fix 2, Dec 7 2026). Apply in the Supabase
-- SQL editor after 0044. NOT applied live by the agent — the parent
-- applies it.
--
-- WHY THIS EXISTS: the Dec 7 follow-up preview re-test showed the
-- /school-admin "Class codes" panel saying "You don't belong to a
-- school yet" for A and B while the pill showed Test School and the
-- roster listed students. Wave 12 Fix 8 gated the panel's mount on
-- the portal membership — that gate was correct — but the panel's
-- DATA still came from /api/classes/list + /api/classes/create,
-- and both routes resolve the caller ONLY through the service-role
-- client and collapse ANY lookup failure into "You don't belong to
-- a school yet". The service key in Preview is known-unreliable
-- (hand-typed Dec 5, may be mistyped or Production-only — it was
-- already the root cause of the Wave 11 code-check failures), so a
-- failed service-role membership read made real members look like
-- non-members. The routes now resolve the caller through the
-- signed-in user's own client first (RLS already lets a user read
-- their own membership row) with the service role only as a
-- fallback, and a lookup ERROR is reported as one — never as "no
-- membership".
--
-- This migration removes the last service-key dependency for
-- CREATING a code: the insert runs through the service role when
-- it is available, and through the signed-in user's own client
-- otherwise. That needs an INSERT policy + grant for authenticated
-- users — migration 0038 deliberately left writes service-role-only.
--
-- SAFETY: the policy allows exactly what the server route already
-- allows — an approved teacher or school_admin creating a code for
-- their own school, with teacher_id = themselves. A teacher cannot
-- create a code under another teacher's id (the check requires
-- teacher_id = auth.uid()), a student cannot create one at all
-- (is_school_staff requires an approved teacher/school_admin row),
-- and codes are join keys, not secrets (migration 0038 header).
-- No update/delete policy is added: codes are never edited or
-- deleted by clients. The unique (school_id, code) index still
-- prevents duplicates; the route's collision loop is unchanged.
-- ---------------------------------------------------------------------------
drop policy if exists "Teachers and admins create class codes" on public.class_codes;
create policy "Teachers and admins create class codes"
  on public.class_codes for insert
  with check (
    auth.uid() = teacher_id
    and public.is_school_staff(school_id)
  );

grant select, insert on public.class_codes to authenticated;
