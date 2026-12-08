-- StudySMART — Role upgrade in the onboarding membership RPC
-- (Wave 16 Job A, Dec 8 2026). NOT applied live by the agent —
-- the parent applies it in the Supabase SQL editor, in order.
--
-- WHY: the Dec 8 re-test showed B (grouptest-b1129) verifying
-- TEST-TEACHER-1002 and still showing as a Student everywhere
-- (roster Teachers 0, class codes 403 "Only your school's
-- teachers or admin can view class codes"). B holds a stale
-- student/approved row at Test School from the @mailinator.com
-- domain auto-join era, and school_memberships is unique on
-- (school_id, user_id), so that one row is the only row B can
-- ever have. The old RPC returned true for ANY existing row
-- without writing anything, and the wizard skipped its
-- client-side join because the RPC said "created" — so the role
-- upgrade never landed anywhere.
--
-- The fix: the existing-row branch is now role-aware. A re-verify
-- with the same role stays idempotent (return true, nothing
-- written). A re-verify with a DIFFERENT role UPDATEs the row in
-- place (role = p_role, status as below) instead of returning
-- true unchanged.
--
-- Status on upgrade: an already-approved member keeps
-- 'approved' — their school membership was already vetted, and
-- the role code proves the new role — otherwise the role's
-- normal status (teachers 'pending' until an admin approves).
-- So B becomes teacher/approved and sees class codes, while a
-- brand-new teacher signup is still teacher/pending by design.
--
-- The pilot teacher seat cap still holds: fresh teacher rows go
-- through the explicit cap check below (unchanged), and upgrades
-- go through the enforce_pilot_teacher_cap trigger backstop
-- (migration 0048), which raises 'pilot_teacher_cap_reached'
-- when an upgrade would make a 6th teacher on a pilot school.
-- Idempotent: re-running the file drops and recreates the
-- function with the same signature.
-- ---------------------------------------------------------------------------

drop function if exists public.create_school_membership_for_onboarding(uuid, text, uuid);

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
  v_school_status text;
  v_teacher_count int;
  v_existing_role text;
  v_existing_status text;
  v_new_status text;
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
  -- Already a member: a re-verify with the same role is idempotent
  -- (return true, nothing to write). A re-verify with a DIFFERENT
  -- role upgrades the row in place — the old code returned true
  -- here without writing, which stranded users on a stale role
  -- (Wave 16 Job A: B's student row survived a teacher-code
  -- verification). An already-approved member keeps 'approved';
  -- otherwise the role's normal status applies.
  select role, status into v_existing_role, v_existing_status
    from public.school_memberships
    where school_id = p_school_id and user_id = v_uid;
  if found then
    if v_existing_role = p_role and v_existing_status = v_status then
      return true;
    end if;
    v_new_status := case
      when v_existing_status = 'approved' or v_status = 'approved'
        then 'approved'
      else v_status
    end;
    update public.school_memberships
      set role = p_role, status = v_new_status
      where school_id = p_school_id and user_id = v_uid;
    return true;
  end if;
  -- Wave 15 Job 1: pilot teacher seat cap. A 30-day pilot holds at
  -- most 5 teachers (approved + pending; rejected requests do not
  -- count). The 6th teacher is refused with a named exception the
  -- app maps to its cap message — never a silent false.
  if p_role = 'teacher' then
    select subscription_status into v_school_status
      from public.schools where id = p_school_id;
    if v_school_status = 'pilot' then
      select count(*) into v_teacher_count
        from public.school_memberships
        where school_id = p_school_id
          and role = 'teacher'
          and status <> 'rejected';
      if v_teacher_count >= 5 then
        raise exception 'pilot_teacher_cap_reached';
      end if;
    end if;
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
