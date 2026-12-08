-- StudySMART — Pilot teacher seat cap, enforced in the database
-- (Wave 15 Job 1, Dec 7 2026). Apply in the Supabase SQL editor
-- after 0044. NOT applied live by the agent — the parent applies it.
--
-- WHY: the access security rule caps a 30-day VIP pilot at 5
-- teachers (PILOT_MAX_TEACHERS, lib/school.ts). Until now the cap
-- was only UI copy (the school-admin page shows "cap reached" and
-- hides the approve button) — a client-side insert or an approval
-- could still create a 6th teacher row. This migration enforces
-- the cap where rows are actually written, in two layers:
--
--   1. The onboarding membership RPC (migration 0044) refuses a
--      6th teacher on a pilot school by raising
--      'pilot_teacher_cap_reached'. lib/membershipForVerifiedCode.ts
--      maps that exact message to the "teacher-seat-cap" reason,
--      and the wizard shows the honest cap message instead of a
--      generic failure. A re-call for a user who already holds a
--      teacher row still returns true (idempotent retry) — the cap
--      check runs AFTER the existing-row check, so it can never
--      block a retry of a seat that already exists.
--   2. A BEFORE INSERT OR UPDATE trigger on school_memberships is
--      the backstop for every other write path (the client-side
--      joinSchool upsert, a school admin approving a pending
--      teacher via setMembershipStatus, a direct insert): any write
--      that would leave a pilot school with more than 5
--      non-rejected teacher rows raises the same message.
--
-- Both layers count approved + pending teachers; rejected requests
-- never occupy a seat. Paid schools (subscription_status 'active')
-- are never capped. Idempotent: re-running the file drops and
-- recreates the function and the trigger.
-- ---------------------------------------------------------------------------

-- 1. Harden the onboarding membership RPC (was migration 0044).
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

-- 2. Trigger backstop on every other membership write path.
create or replace function public.enforce_pilot_teacher_cap()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_school_status text;
  v_teacher_count int;
begin
  if new.role <> 'teacher' then
    return new;
  end if;
  select subscription_status into v_school_status
    from public.schools where id = new.school_id;
  if v_school_status is distinct from 'pilot' then
    return new;
  end if;
  select count(*) into v_teacher_count
    from public.school_memberships
    where school_id = new.school_id
      and role = 'teacher'
      and status <> 'rejected'
      and id is distinct from new.id;
  if v_teacher_count >= 5 then
    raise exception 'pilot_teacher_cap_reached';
  end if;
  return new;
end;
$$;

drop trigger if exists pilot_teacher_cap_trigger on public.school_memberships;

create trigger pilot_teacher_cap_trigger
  before insert or update on public.school_memberships
  for each row execute function public.enforce_pilot_teacher_cap();
