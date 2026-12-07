-- StudySMART — Harden the onboarding membership RPC (Wave 13 Fix 1, Dec 7 2026).
-- Apply in the Supabase SQL editor after 0043. NOT applied live by the
-- agent — the parent applies it.
--
-- WHY THIS EXISTS: the Dec 7 follow-up preview re-test showed a fresh
-- admin (TEST-ADMIN-1003, verified first try) getting NO membership
-- row — the wizard reported "We couldn't add you to your school's
-- roster just yet" and /school-admin/executive said "You don't have a
-- membership at this school yet". The student path worked only
-- because the wizard's client-side joinSchool covered it; admin/tech
-- have no client-side join (RLS forbids self-insert), so the server
-- RPC is their ONLY path — and /api/onboarding/complete swallowed
-- every failure mode of that one call into a bare
-- membershipCreated: false, with no fallback and no reason.
--
-- The client side was verified correct (the signed-in user's JWT is
-- sent on every PostgREST call, the re-verification matches, the
-- response shape parses), so the failure is on the live-DB side of
-- that single RPC — one of: the function not visible to PostgREST
-- (0043 not applied / stale schema cache / signature mismatch),
-- permission denied on the grant, the function raising, or
-- auth.uid() null. This migration hardens the function against the
-- failure modes that can be fixed in SQL, and the route (lib/
-- membershipForVerifiedCode.ts) now retries via the service role and
-- reports the exact reason instead of a bare false.
--
-- CHANGES vs 0043:
--   1. The function takes an optional p_user_id (default null).
--      It is honoured ONLY when the caller is the service role
--      (JWT role claim = 'service_role') — an ordinary authenticated
--      caller can NEVER create a row for another user: their row is
--      always auth.uid(), and p_user_id is ignored for them. This
--      lets /complete retry the call with the service-role client
--      (passing the user id it already validated from the token)
--      when the authenticated-client call fails for any reason.
--   2. The ON CONFLICT clause is gone: the function checks for an
--      existing row first and inserts plainly, catching
--      unique_violation (a race with another call). The old form
--      needed the (school_id, user_id) unique index to exist; the
--      new form creates the row correctly with or without it.
--   3. Granted to authenticated AND service_role (explicit).
--
-- The old two-argument function is DROPPED first: create or
-- replace cannot change a function's argument list, so without the
-- drop the old (uuid, text) overload would survive alongside the
-- new one and PostgREST would refuse the call as ambiguous.
-- Idempotent: re-running the file drops and recreates the same
-- function. The membership semantics are unchanged (teacher rows
-- are pending, every other role approved; re-calling it for a user
-- who already has a row returns true and writes nothing).
-- ---------------------------------------------------------------------------
drop function if exists public.create_school_membership_for_onboarding(uuid, text);

create or replace function public.create_school_membership_for_onboarding(
  p_school_id uuid,
  p_role text,
  p_user_id uuid default null
)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_status text;
begin
  -- Service-role callers (the /complete fallback) have no auth.uid()
  -- — their JWT carries no sub — so they name the user explicitly.
  -- That is honoured ONLY for the service role: an authenticated
  -- caller always gets their own uid, and a p_user_id they pass is
  -- ignored, so nobody can ever create a row for someone else.
  if v_uid is null
    and (auth.jwt() ->> 'role') = 'service_role'
    and p_user_id is not null
  then
    v_uid := p_user_id;
  end if;
  if v_uid is null then
    return false;
  end if;
  if p_role not in ('school_admin', 'teacher', 'student', 'tech_department') then
    return false;
  end if;
  v_status := case when p_role = 'teacher' then 'pending' else 'approved' end;
  -- Already a member: nothing to write, and the call still counts
  -- as created (a retry, or a row the wizard's client-side join
  -- already made for a student/teacher, must never fail).
  if exists (
    select 1 from public.school_memberships
    where school_id = p_school_id and user_id = v_uid
  ) then
    return true;
  end if;
  begin
    insert into public.school_memberships (school_id, user_id, role, status)
    values (p_school_id, v_uid, p_role, v_status);
  exception when unique_violation then
    -- Raced with another call that inserted the row first: the
    -- membership exists now, so the call still counts as created.
    return true;
  end;
  return true;
end;
$$;

grant execute on function public.create_school_membership_for_onboarding(uuid, text, uuid) to authenticated, service_role;
