-- StudySMART Wave 100 — Music Teacher role (Dec 27 2026).
-- Aarav: schools already get 4 role codes; add a 5th — Music
-- Teacher (MUS-[SCHOOL]-XXXX) — for band/orchestra/choir directors
-- using Music Studio to assign practice and run ensembles.
--
-- 1. access_codes gains type 'mus' (shares the pilot set's set_id,
--    status and 30-day clock; ensurePilotSet/reveal backfill it for
--    sets issued before this wave).
-- 2. Membership/onboarding/school_role_codes role checks widen to
--    'music_teacher'. A music teacher is NOT a school admin.
-- 3. redeem_access_code: 'mus' -> role 'music_teacher', counts as a
--    pilot code for first-activation + school linking.
-- 4. Ensembles, ensemble members, music assignments and real
--    completions, RLS-scoped: a teacher owns their ensembles and
--    assignments; a student sees assignments for ensembles they are
--    in (or school-wide from their school's music teacher) and can
--    record only their own completion.
-- Parent applies in Supabase SQL editor. Re-running is safe.

alter table public.access_codes
  drop constraint if exists access_codes_type_check;
alter table public.access_codes
  add constraint access_codes_type_check check (type in
    ('stu','tch','mus','adm','tech','sch','fam-par','fam-kid','school'));

drop index if exists public.access_codes_pilot_unique;
create unique index if not exists access_codes_pilot_unique
  on public.access_codes (lower(school_name), type)
  where type in ('stu','tch','mus','adm','tech','school')
    and status in ('active','paid');

alter table public.school_memberships
  drop constraint if exists school_memberships_role_check;
alter table public.school_memberships
  add constraint school_memberships_role_check
  check (role in ('school_admin','teacher','music_teacher','student','tech_department'));

alter table public.school_role_codes
  drop constraint if exists school_role_codes_role_check;
alter table public.school_role_codes
  add constraint school_role_codes_role_check
  check (role in ('student','teacher','music_teacher','administration','tech_department'));

alter table public.profiles
  drop constraint if exists profiles_onboarding_school_role_check;
alter table public.profiles
  add constraint profiles_onboarding_school_role_check
  check (onboarding_school_role is null or onboarding_school_role in
    ('student','teacher','music_teacher','administration','tech_department'));

-- redeem_access_code: identical to migration 0099 plus 'mus'.
create or replace function public.redeem_access_code(p_code text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(btrim(coalesce(p_code, '')));
  c public.access_codes%rowtype;
  v_role text;
  v_count int;
  v_already boolean;
  v_school_id uuid;
  v_domain text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not-signed-in');
  end if;
  select * into c from public.access_codes where code = v_code for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-recognised');
  end if;
  if c.status = 'revoked' then
    return jsonb_build_object('ok', false, 'reason', 'revoked');
  end if;
  if c.type = 'school' then
    return jsonb_build_object('ok', false, 'reason', 'school-code',
      'school_name', c.school_name);
  end if;
  if c.status <> 'paid' and c.expires_at is not null and now() >= c.expires_at then
    update public.access_codes set status = 'expired', updated_at = now()
      where set_id is not distinct from c.set_id
        and (c.set_id is not null or id = c.id) and status = 'active';
    return jsonb_build_object('ok', false, 'reason', 'pilot-expired',
      'school_name', c.school_name, 'expires_at', c.expires_at);
  end if;
  if c.status = 'expired' then
    return jsonb_build_object('ok', false, 'reason', 'pilot-expired',
      'school_name', c.school_name, 'expires_at', c.expires_at);
  end if;

  v_role := case c.type
    when 'stu' then 'student' when 'tch' then 'teacher'
    when 'mus' then 'music_teacher'
    when 'adm' then 'administration' when 'tech' then 'tech_department'
    when 'sch' then 'student' when 'fam-par' then 'parent'
    else 'child' end;

  select exists(select 1 from public.code_redemptions
    where code_id = c.id and user_id = v_uid) into v_already;

  if not v_already and c.max_redemptions is not null
     and not (c.type = 'tch' and c.status = 'paid') then
    select count(*) into v_count from public.code_redemptions
      where code_id = c.id;
    if v_count >= c.max_redemptions then
      return jsonb_build_object('ok', false,
        'reason', case when c.type = 'sch' then 'code-already-used'
                       else 'seat-cap-reached' end,
        'school_name', c.school_name);
    end if;
  end if;

  if c.type in ('stu','tch','mus','adm','tech') and c.activated_at is null
     and c.status = 'active' then
    update public.access_codes
      set activated_at = now(),
          expires_at = now() + interval '30 days',
          updated_at = now()
      where set_id = c.set_id and status = 'active';
    select * into c from public.access_codes where id = c.id;
  end if;

  v_school_id := c.school_id;
  if v_school_id is null and c.type in ('stu','tch','mus','adm','tech') then
    v_domain := lower(nullif(btrim(coalesce(c.metadata->>'domain','')), ''));
    if v_domain is not null and c.school_name is not null then
      insert into public.schools (name, domain, subscription_status,
        pilot_redeemed_at)
      values (c.school_name, v_domain, 'pilot', now())
      on conflict (domain) do update
        set pilot_redeemed_at = coalesce(public.schools.pilot_redeemed_at, now())
      returning id into v_school_id;
      update public.access_codes set school_id = v_school_id,
        updated_at = now() where set_id = c.set_id;
    end if;
  end if;

  insert into public.code_redemptions (code_id, user_id, role)
  values (c.id, v_uid, v_role)
  on conflict (code_id, user_id) do nothing;

  return jsonb_build_object('ok', true, 'type', c.type, 'role', v_role,
    'school_id', v_school_id, 'school_name', c.school_name,
    'expires_at', c.expires_at, 'already_linked', v_already);
end;
$$;
grant execute on function public.redeem_access_code(text) to authenticated;

-- Ensembles ------------------------------------------------------------
create table if not exists public.music_ensembles (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users (id) on delete cascade,
  school_id uuid references public.schools (id) on delete set null,
  name text not null check (char_length(name) between 1 and 120),
  kind text not null default 'Band',
  sections jsonb not null default '[]'::jsonb,
  repertoire text not null default '',
  created_at timestamptz not null default now()
);
create table if not exists public.music_ensemble_members (
  ensemble_id uuid not null references public.music_ensembles (id) on delete cascade,
  student_id uuid not null references auth.users (id) on delete cascade,
  section text not null default '',
  created_at timestamptz not null default now(),
  primary key (ensemble_id, student_id)
);
create table if not exists public.music_assignments (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users (id) on delete cascade,
  ensemble_id uuid references public.music_ensembles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 140),
  tool_key text not null,
  piece text not null default '',
  instructions text not null default '',
  minutes int not null default 20 check (minutes between 1 and 240),
  due_date date not null,
  created_at timestamptz not null default now()
);
create table if not exists public.music_assignment_completions (
  assignment_id uuid not null references public.music_assignments (id) on delete cascade,
  student_id uuid not null references auth.users (id) on delete cascade,
  completed_at timestamptz not null default now(),
  primary key (assignment_id, student_id)
);

alter table public.music_ensembles enable row level security;
alter table public.music_ensemble_members enable row level security;
alter table public.music_assignments enable row level security;
alter table public.music_assignment_completions enable row level security;

drop policy if exists music_ensembles_teacher on public.music_ensembles;
create policy music_ensembles_teacher on public.music_ensembles
  for all using (auth.uid() = teacher_id)
  with check (auth.uid() = teacher_id);
drop policy if exists music_ensembles_member_read on public.music_ensembles;
create policy music_ensembles_member_read on public.music_ensembles
  for select using (exists (
    select 1 from public.music_ensemble_members m
    where m.ensemble_id = id and m.student_id = auth.uid()));

drop policy if exists music_members_teacher on public.music_ensemble_members;
create policy music_members_teacher on public.music_ensemble_members
  for all using (exists (
    select 1 from public.music_ensembles e
    where e.id = ensemble_id and e.teacher_id = auth.uid()))
  with check (exists (
    select 1 from public.music_ensembles e
    where e.id = ensemble_id and e.teacher_id = auth.uid()));
drop policy if exists music_members_self_read on public.music_ensemble_members;
create policy music_members_self_read on public.music_ensemble_members
  for select using (student_id = auth.uid());

drop policy if exists music_assignments_teacher on public.music_assignments;
create policy music_assignments_teacher on public.music_assignments
  for all using (auth.uid() = teacher_id)
  with check (auth.uid() = teacher_id);
drop policy if exists music_assignments_student_read on public.music_assignments;
create policy music_assignments_student_read on public.music_assignments
  for select using (
    ensemble_id is not null and exists (
      select 1 from public.music_ensemble_members m
      where m.ensemble_id = music_assignments.ensemble_id
        and m.student_id = auth.uid()));

drop policy if exists music_completions_teacher_read
  on public.music_assignment_completions;
create policy music_completions_teacher_read
  on public.music_assignment_completions
  for select using (exists (
    select 1 from public.music_assignments a
    where a.id = assignment_id and a.teacher_id = auth.uid()));
drop policy if exists music_completions_student_own
  on public.music_assignment_completions;
create policy music_completions_student_own
  on public.music_assignment_completions
  for all using (student_id = auth.uid())
  with check (student_id = auth.uid());

grant select, insert, update, delete on public.music_ensembles to authenticated;
grant select, insert, update, delete on public.music_ensemble_members to authenticated;
grant select, insert, update, delete on public.music_assignments to authenticated;
grant select, insert, update, delete on public.music_assignment_completions to authenticated;

notify pgrst, 'reload schema';
