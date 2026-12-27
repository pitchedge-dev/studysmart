-- Wave 101 — hide test accounts from real users (Dec 27 2026).
-- profiles.is_test_account: test accounts stay usable for testing,
-- but real <-> test interaction is blocked (friend search is app-side;
-- friendships, follows, public profile and leaderboard enforced here).
-- Backfill expected: 104 of 111 accounts (Dec 27 accounts report);
-- the 7 real accounts are allowlisted and never flagged by pattern.
-- Apply in Supabase SQL editor. Idempotent-ish.

alter table public.profiles
  add column if not exists is_test_account boolean not null default false;

create or replace function public.is_test_username(p_username text)
returns boolean language sql immutable set search_path = public as $$
  select case
    when p_username is null or btrim(p_username) = '' then false
    when lower(btrim(p_username)) in
      ('samtourious','mochi','gus','admin_boss','olise','quantum',
       'djcriversredwing') then false
    when lower(btrim(p_username)) in
      ('groupfriend','w4546_12121705','w51fix1213') then true
    else lower(btrim(p_username)) ~ '^test'
      or lower(btrim(p_username)) ~ 'grouptest'
      or lower(btrim(p_username)) ~ '^signup[0-9]'
      or lower(btrim(p_username)) ~ '^edustudent'
      or lower(btrim(p_username)) ~ '^edutest'
      or lower(btrim(p_username)) ~ '[0-9]tester$'
      or lower(btrim(p_username)) ~ '[0-9]test($|[0-9]|_)'
  end;
$$;

-- Backfill existing accounts by pattern (allowlist protected above).
update public.profiles
   set is_test_account = true
 where is_test_account = false
   and public.is_test_username(username);

-- New signups matching a pattern are flagged automatically; a
-- username change re-evaluates. Manual admin toggles (below) stick
-- because the trigger only fires on insert / username change.
create or replace function public.flag_test_account()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.is_test_account := coalesce(new.is_test_account, false)
      or public.is_test_username(new.username);
  elsif new.username is distinct from old.username then
    new.is_test_account := public.is_test_username(new.username);
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_flag_test_account on public.profiles;
create trigger profiles_flag_test_account
  before insert or update of username on public.profiles
  for each row execute function public.flag_test_account();

-- Friend requests / follows across the boundary are refused at the DB.
create or replace function public.block_cross_test_friendship()
returns trigger language plpgsql security definer set search_path = public as $$
declare a boolean; b boolean;
begin
  select coalesce(is_test_account,false) into a from public.profiles where user_id = new.requester_id;
  select coalesce(is_test_account,false) into b from public.profiles where user_id = new.addressee_id;
  if coalesce(a,false) <> coalesce(b,false) then
    raise exception 'test_boundary: real and test accounts cannot interact';
  end if;
  return new;
end;
$$;
drop trigger if exists friendships_test_boundary on public.friendships;
create trigger friendships_test_boundary
  before insert on public.friendships
  for each row execute function public.block_cross_test_friendship();

create or replace function public.block_cross_test_follow()
returns trigger language plpgsql security definer set search_path = public as $$
declare a boolean; b boolean;
begin
  select coalesce(is_test_account,false) into a from public.profiles where user_id = new.follower_id;
  select coalesce(is_test_account,false) into b from public.profiles where user_id = new.following_id;
  if coalesce(a,false) <> coalesce(b,false) then
    raise exception 'test_boundary: real and test accounts cannot interact';
  end if;
  return new;
end;
$$;
drop trigger if exists profile_follows_test_boundary on public.profile_follows;
create trigger profile_follows_test_boundary
  before insert on public.profile_follows
  for each row execute function public.block_cross_test_follow();

-- Admin (founder) toggle.
create or replace function public.set_test_account(p_user_id uuid, p_flag boolean)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles
                  where user_id = auth.uid() and username = 'admin_boss') then
    return false;
  end if;
  update public.profiles set is_test_account = coalesce(p_flag,false)
   where user_id = p_user_id;
  return found;
end;
$$;
grant execute on function public.set_test_account(uuid, boolean) to authenticated;

-- Public profile: invisible across the boundary (replaces 0107 body
-- with the Wave 101 early return).
create or replace function public.public_profile(p_username text)
returns jsonb language plpgsql security definer set search_path = public stable as $$
declare
  v_viewer uuid := auth.uid();
  p public.profiles%rowtype;
  v_is_self boolean; v_is_friend boolean; v_blocked boolean;
  v_can_view boolean;
begin
  select * into p from public.profiles
   where lower(username) = lower(btrim(coalesce(p_username,'')));
  if not found then return null; end if;
  -- Wave 101: test profiles are invisible across the boundary.
  if coalesce(p.is_test_account,false) <>
     coalesce((select is_test_account from public.profiles
                where user_id = v_viewer), false)
     and not (v_viewer is not null and v_viewer = p.user_id) then
    return null;
  end if;
  v_is_self := v_viewer is not null and v_viewer = p.user_id;
  v_is_friend := v_viewer is not null and exists (
    select 1 from public.friendships f where f.status = 'accepted'
      and ((f.requester_id = v_viewer and f.addressee_id = p.user_id)
        or (f.addressee_id = v_viewer and f.requester_id = p.user_id)));
  v_blocked := v_viewer is not null and exists (
    select 1 from public.profile_blocks b
     where (b.blocker_id = v_viewer and b.blocked_id = p.user_id)
        or (b.blocker_id = p.user_id and b.blocked_id = v_viewer));
  v_can_view := v_is_self or (not v_blocked and (
    coalesce(p.profile_visibility,'public') = 'public'
    or (p.profile_visibility = 'friends' and v_is_friend)));
  if not v_can_view then
    return jsonb_build_object(
      'user_id', p.user_id, 'username', p.username,
      'display_name', split_part(coalesce(p.display_name, p.username), ' ', 1),
      'avatar_choice', p.avatar_choice,
      'visibility', coalesce(p.profile_visibility,'public'),
      'blocked', v_blocked, 'is_self', false, 'is_friend', v_is_friend,
      'followers', (select count(*) from public.profile_follows where following_id = p.user_id),
      'following', (select count(*) from public.profile_follows where follower_id = p.user_id),
      'viewer_follows', v_viewer is not null and exists (
        select 1 from public.profile_follows
         where follower_id = v_viewer and following_id = p.user_id),
      'restricted', true);
  end if;
  return jsonb_build_object(
    'user_id', p.user_id, 'username', p.username,
    'display_name', case when v_is_self then p.display_name
      else split_part(coalesce(p.display_name, p.username), ' ', 1) end,
    'avatar_choice', p.avatar_choice,
    'headline', p.headline, 'bio', p.bio,
    'grade_label', case when v_is_self or p.show_grade then p.grade_label end,
    'school_label', case when v_is_self or p.show_school then p.school_label end,
    'cover_style', coalesce(p.cover_style,'aurora'),
    'visibility', coalesce(p.profile_visibility,'public'),
    'show_grade', coalesce(p.show_grade,false),
    'show_school', coalesce(p.show_school,false),
    'joined_at', p.created_at,
    'is_self', v_is_self, 'is_friend', v_is_friend, 'blocked', false,
    'followers', (select count(*) from public.profile_follows where following_id = p.user_id),
    'following', (select count(*) from public.profile_follows where follower_id = p.user_id),
    'viewer_follows', v_viewer is not null and exists (
      select 1 from public.profile_follows
       where follower_id = v_viewer and following_id = p.user_id),
    'stats', (
      select jsonb_build_object(
        'xp', coalesce(sum(xp),0),
        'questions_correct', coalesce(sum(questions_correct),0),
        'questions_answered', coalesce(sum(questions_answered),0),
        'concepts_mastered', coalesce(sum(concepts_mastered),0),
        'guides_created', coalesce(sum(guides_generated),0),
        'arena_games', coalesce(sum(arena_games),0),
        'goal_days', count(*) filter (where questions_answered >= 5),
        'study_days', count(*) filter (where questions_answered > 0 or guides_generated > 0 or sections_completed > 0),
        'streak', coalesce((
          with days as (
            select distinct activity_date d from public.study_activity
             where user_id = p.user_id
               and (questions_answered > 0 or guides_generated > 0 or sections_completed > 0)
          ), ranked as (
            select d, d - (row_number() over (order by d))::int as grp from days
          )
          select count(*) from ranked
           where grp = (select grp from ranked order by d desc limit 1)
             and (select max(d) from days) >= current_date - 1
        ),0)
      ) from public.study_activity where user_id = p.user_id
    ),
    'weekly', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', to_char(day,'YYYY-MM-DD'),
        'xp', coalesce(a.xp,0), 'questions', coalesce(a.questions_answered,0))
        order by day)
      from generate_series(current_date - 6, current_date, interval '1 day') day
      left join public.study_activity a
        on a.user_id = p.user_id and a.activity_date = day::date
    ), '[]'::jsonb),
    'subjects', coalesce((
      select jsonb_agg(jsonb_build_object('subject', subject_tag, 'count', n) order by n desc)
      from (select subject_tag, count(*) n from public.study_guides
             where user_id = p.user_id and subject_tag is not null and subject_tag <> ''
             group by subject_tag order by n desc limit 8) t
    ), '[]'::jsonb),
    'featured', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'topic', topic, 'kind', kind, 'subject', subject_tag,
        'cover', cover_image_url, 'published_at', published_at)
        order by published_at desc nulls last)
      from (select * from public.study_guides
             where user_id = p.user_id and is_public = true
             order by published_at desc nulls last limit 6) g
    ), '[]'::jsonb),
    'quests_completed', (
      select count(*) from public.study_activity
       where user_id = p.user_id and questions_answered >= 5)
  );
end;
$$;

grant execute on function public.public_profile(text) to anon, authenticated;

-- Leaderboard: same-world rows only (replaces 0104 body).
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
    -- Wave 101: only same-world (real/real or test/test) rows.
    join public.profiles tp on tp.user_id = mem.user_id
      and coalesce(tp.is_test_account,false) =
          coalesce((select is_test_account from public.profiles
                     where user_id = v_uid), false)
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
