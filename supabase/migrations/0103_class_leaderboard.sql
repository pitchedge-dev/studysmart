-- StudySMART Wave 82 — opt-in class leaderboard (idea 5, Dec 27 2026).
-- Apply in the Supabase SQL editor. Idempotent-ish; parent applies.
--
-- Privacy, by construction:
--  * Opt-in only: leaderboard_opt_ins defaults to NO row = not on any
--    board. Turning it off flips the row and every RPC below stops
--    returning that student immediately.
--  * Scoped: a board exists only inside a real class
--    (class_enrollments), squad (school_squad_members) or school
--    (school_memberships, approved students) the CALLER belongs to.
--    The caller must also be opted in to see anyone.
--  * Names: first name + last initial, trimmed in SQL — full display
--    names and emails never leave the database through these RPCs.
--  * Numbers: real study_activity totals for the current week
--    (Monday–Sunday, server date); resets every Monday. Nothing is
--    seeded or invented; a quiet week honestly shows zeros.
-- GRANTs included (past bug: tables without GRANTs fail with 42501).

create table if not exists public.leaderboard_opt_ins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  opted_in boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.leaderboard_opt_ins enable row level security;

drop policy if exists "Users manage only their own leaderboard opt-in"
  on public.leaderboard_opt_ins;
create policy "Users manage only their own leaderboard opt-in"
  on public.leaderboard_opt_ins for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update, delete on public.leaderboard_opt_ins to authenticated;
grant select, insert, update, delete on public.leaderboard_opt_ins to service_role;

-- Is `p_user` an approved member of the given scope?
create or replace function public.leaderboard_scope_member(
  p_scope_type text, p_scope_id uuid, p_user uuid
) returns boolean
language sql security definer stable set search_path = public as $$
  select case p_scope_type
    when 'class' then exists (
      select 1 from public.class_enrollments
      where class_code_id = p_scope_id and student_id = p_user)
    when 'squad' then exists (
      select 1 from public.school_squad_members
      where squad_id = p_scope_id and user_id = p_user)
    when 'school' then exists (
      select 1 from public.school_memberships
      where school_id = p_scope_id and user_id = p_user
        and status = 'approved' and role = 'student')
    else false
  end;
$$;
revoke all on function public.leaderboard_scope_member(text, uuid, uuid) from public, anon, authenticated;

-- First name + last initial, e.g. 'Maya Chen' -> 'Maya C.'.
create or replace function public.leaderboard_display_name(p_name text)
returns text language sql immutable set search_path = public as $$
  select case
    when p_name is null or btrim(p_name) = '' or p_name like '%@%' then 'Student'
    when position(' ' in btrim(p_name)) = 0 then btrim(p_name)
    else split_part(btrim(p_name), ' ', 1) || ' ' ||
         upper(left(split_part(btrim(p_name), ' ',
           array_length(string_to_array(btrim(p_name), ' '), 1)), 1)) || '.'
  end;
$$;
revoke all on function public.leaderboard_display_name(text) from public, anon, authenticated;

-- Caller's opt-in state + every scope they belong to, with the real
-- opted-in headcount per scope (so empty boards are honest up front).
create or replace function public.my_leaderboard_scopes()
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare v_uid uuid := auth.uid(); v_opted boolean; v_scopes jsonb;
begin
  if v_uid is null then return null; end if;
  select coalesce((select opted_in from public.leaderboard_opt_ins
                   where user_id = v_uid), false) into v_opted;
  select coalesce(jsonb_agg(s order by s->>'type', s->>'label'), '[]'::jsonb)
  into v_scopes from (
    select jsonb_build_object('type', 'class', 'id', cc.id, 'label', cc.name,
      'opted_in_count', (select count(*) from public.class_enrollments e2
        join public.leaderboard_opt_ins o on o.user_id = e2.student_id and o.opted_in
        where e2.class_code_id = cc.id)) as s
    from public.class_enrollments e
    join public.class_codes cc on cc.id = e.class_code_id
    where e.student_id = v_uid
    union all
    select jsonb_build_object('type', 'squad', 'id', sq.id, 'label', sq.name,
      'opted_in_count', (select count(*) from public.school_squad_members m2
        join public.leaderboard_opt_ins o on o.user_id = m2.user_id and o.opted_in
        where m2.squad_id = sq.id))
    from public.school_squad_members m
    join public.school_study_squads sq on sq.id = m.squad_id
    where m.user_id = v_uid
    union all
    select jsonb_build_object('type', 'school', 'id', sc.id, 'label', sc.name,
      'opted_in_count', (select count(*) from public.school_memberships sm2
        join public.leaderboard_opt_ins o on o.user_id = sm2.user_id and o.opted_in
        where sm2.school_id = sc.id and sm2.status = 'approved' and sm2.role = 'student'))
    from public.school_memberships sm
    join public.schools sc on sc.id = sm.school_id
    where sm.user_id = v_uid and sm.status = 'approved' and sm.role = 'student'
  ) scopes;
  return jsonb_build_object('opted_in', v_opted, 'scopes', v_scopes,
    'week_start', date_trunc('week', current_date)::date);
end;
$$;
grant execute on function public.my_leaderboard_scopes() to authenticated;

-- Flip the caller's opt-in. Opting out takes effect immediately:
-- class_leaderboard only ever joins opted_in rows.
create or replace function public.set_leaderboard_opt_in(p_opted_in boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then return null; end if;
  insert into public.leaderboard_opt_ins (user_id, opted_in, updated_at)
  values (v_uid, coalesce(p_opted_in, false), now())
  on conflict (user_id) do update
    set opted_in = excluded.opted_in, updated_at = now();
  return coalesce(p_opted_in, false);
end;
$$;
grant execute on function public.set_leaderboard_opt_in(boolean) to authenticated;

-- The board itself. Returns null unless the caller is opted in AND a
-- member of the scope; rows are opted-in members only, with this
-- week's real XP / questions correct / study days.
create or replace function public.class_leaderboard(
  p_scope_type text, p_scope_id uuid
) returns jsonb language plpgsql security definer stable set search_path = public as $$
declare v_uid uuid := auth.uid(); v_rows jsonb;
begin
  if v_uid is null then return null; end if;
  if not coalesce((select opted_in from public.leaderboard_opt_ins
                   where user_id = v_uid), false) then
    return null;
  end if;
  if not public.leaderboard_scope_member(p_scope_type, p_scope_id, v_uid) then
    return null;
  end if;
  with members as (
    select e.student_id as user_id from public.class_enrollments e
      where p_scope_type = 'class' and e.class_code_id = p_scope_id
    union
    select m.user_id from public.school_squad_members m
      where p_scope_type = 'squad' and m.squad_id = p_scope_id
    union
    select sm.user_id from public.school_memberships sm
      where p_scope_type = 'school' and sm.school_id = p_scope_id
        and sm.status = 'approved' and sm.role = 'student'
  ),
  opted as (
    select mem.user_id from members mem
    join public.leaderboard_opt_ins o
      on o.user_id = mem.user_id and o.opted_in
  ),
  week as (
    select user_id,
      coalesce(sum(xp), 0)::int as xp,
      coalesce(sum(questions_correct), 0)::int as questions_correct,
      count(distinct activity_date) filter (
        where questions_answered > 0 or sections_completed > 0
           or guides_generated > 0)::int as study_days
    from public.study_activity
    where activity_date >= date_trunc('week', current_date)::date
      and activity_date < date_trunc('week', current_date)::date + 7
    group by user_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', o.user_id,
      'display_name', public.leaderboard_display_name(p.display_name),
      'xp', coalesce(w.xp, 0),
      'questions_correct', coalesce(w.questions_correct, 0),
      'study_days', coalesce(w.study_days, 0),
      'is_you', o.user_id = v_uid)
    order by coalesce(w.xp, 0) desc, coalesce(w.questions_correct, 0) desc,
             coalesce(w.study_days, 0) desc), '[]'::jsonb)
  into v_rows
  from opted o
  left join public.profiles p on p.user_id = o.user_id
  left join week w on w.user_id = o.user_id;
  return jsonb_build_object('rows', v_rows,
    'week_start', date_trunc('week', current_date)::date);
end;
$$;
grant execute on function public.class_leaderboard(text, uuid) to authenticated;

notify pgrst, 'reload schema';
