-- StudySMART — School membership creation RPC (Wave 12, Dec 7 2026).
-- Apply in the Supabase SQL editor after 0042. NOT applied live by the
-- agent — the parent applies it.
--
-- ---------------------------------------------------------------------------
-- create_school_membership_for_onboarding(p_school_id, p_role) -> boolean.
-- Coordinator follow-up (Wave 12, Dec 7 2026): administration and
-- tech_department users who verify a school code get NO membership
-- row from the wizard — RLS 0016 only lets a user insert their own
-- student/approved or teacher/pending row, so admin/tech cannot
-- self-insert, and /api/onboarding/complete deliberately wrote
-- none. Without a row the new admin/tech never appears in the
-- school roster and the class-codes panel disagrees with the pill.
--
-- SECURITY MODEL: SECURITY DEFINER (bypasses RLS) but SAFE to call
-- only from /api/onboarding/complete, which re-verifies the typed
-- code via verify_school_role_code() in the SAME request before
-- calling this — the function itself never takes a code and must
-- never be exposed to a client that has not just proved one. The
-- caller must be signed in (auth.uid() is the row's user_id; anon
-- gets false). The role allowlist is exactly the four membership
-- roles; teacher rows are pending (an admin approves them, same as
-- the client-side join), every other role is approved. Idempotent:
-- on conflict (school_id, user_id) do nothing, so a retry or a
-- double call can never duplicate the row.
-- ---------------------------------------------------------------------------
create or replace function public.create_school_membership_for_onboarding(p_school_id uuid, p_role text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_status text;
begin
  if v_uid is null then
    return false;
  end if;
  if p_role not in ('school_admin', 'teacher', 'student', 'tech_department') then
    return false;
  end if;
  v_status := case when p_role = 'teacher' then 'pending' else 'approved' end;
  insert into public.school_memberships (school_id, user_id, role, status)
  values (p_school_id, v_uid, p_role, v_status)
  on conflict (school_id, user_id) do nothing;
  return true;
end;
$$;

grant execute on function public.create_school_membership_for_onboarding(uuid, text) to authenticated;
