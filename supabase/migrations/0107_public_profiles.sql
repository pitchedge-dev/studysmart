-- Wave 90 — public profile pages (LinkedIn x Duolingo, school-safe).
-- Real follow system, privacy enforced in the RPC (client never
-- receives hidden fields), no email/address ever exposed.
-- Apply in Supabase SQL editor; page degrades to a basic public
-- card (safe profile columns + published guides) until then.

alter table public.profiles add column if not exists headline text;
alter table public.profiles add column if not exists bio text;
alter table public.profiles add column if not exists grade_label text;
alter table public.profiles add column if not exists school_label text;
alter table public.profiles add column if not exists cover_style text not null default 'aurora';
alter table public.profiles add column if not exists profile_visibility text not null default 'public'
  check (profile_visibility in ('public','friends','private'));
alter table public.profiles add column if not exists show_grade boolean not null default false;
alter table public.profiles add column if not exists show_school boolean not null default false;

create table if not exists public.profile_follows (
  follower_id uuid not null references auth.users (id) on delete cascade,
  following_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  check (follower_id <> following_id)
);
create index if not exists profile_follows_following_idx
  on public.profile_follows (following_id);

create table if not exists public.profile_blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create table if not exists public.profile_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reported_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (char_length(reason) between 3 and 500),
  created_at timestamptz not null default now()
);

alter table public.profile_follows enable row level security;
alter table public.profile_blocks enable row level security;
alter table public.profile_reports enable row level security;

drop policy if exists profile_follows_read on public.profile_follows;
create policy profile_follows_read on public.profile_follows
  for select using (true);
drop policy if exists profile_follows_insert on public.profile_follows;
create policy profile_follows_insert on public.profile_follows
  for insert with check (
    auth.uid() = follower_id
    and not exists (select 1 from public.profile_blocks b
      where (b.blocker_id = following_id and b.blocked_id = follower_id)
         or (b.blocker_id = follower_id and b.blocked_id = following_id))
  );
drop policy if exists profile_follows_delete on public.profile_follows;
create policy profile_follows_delete on public.profile_follows
  for delete using (auth.uid() = follower_id);
grant select, insert, delete on public.profile_follows to authenticated;
grant select on public.profile_follows to anon;

drop policy if exists profile_blocks_own on public.profile_blocks;
create policy profile_blocks_own on public.profile_blocks
  for all using (auth.uid() = blocker_id)
  with check (auth.uid() = blocker_id);
grant select, insert, delete on public.profile_blocks to authenticated;

drop policy if exists profile_reports_insert on public.profile_reports;
create policy profile_reports_insert on public.profile_reports
  for insert with check (auth.uid() = reporter_id);
grant insert on public.profile_reports to authenticated;

-- One call returns everything the profile page shows, privacy-gated.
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

notify pgrst, 'reload schema';

-- profiles is world-readable (friend search), so the new personal
-- columns are NOT directly selectable: reads go through
-- public_profile() above, writes through update_my_profile().
revoke select (headline, bio, grade_label, school_label, cover_style,
  profile_visibility, show_grade, show_school)
  on public.profiles from anon, authenticated;
revoke update (headline, bio, grade_label, school_label, cover_style,
  profile_visibility, show_grade, show_school)
  on public.profiles from anon, authenticated;

create or replace function public.update_my_profile(
  p_headline text, p_bio text, p_grade_label text, p_school_label text,
  p_cover_style text, p_visibility text, p_show_grade boolean, p_show_school boolean)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return false; end if;
  if p_visibility not in ('public','friends','private') then return false; end if;
  if p_cover_style not in ('aurora','sunset','forest','midnight','berry') then return false; end if;
  update public.profiles set
    headline = nullif(btrim(left(coalesce(p_headline,''), 120)), ''),
    bio = nullif(btrim(left(coalesce(p_bio,''), 500)), ''),
    grade_label = nullif(btrim(left(coalesce(p_grade_label,''), 40)), ''),
    school_label = nullif(btrim(left(coalesce(p_school_label,''), 80)), ''),
    cover_style = p_cover_style,
    profile_visibility = p_visibility,
    show_grade = coalesce(p_show_grade,false),
    show_school = coalesce(p_show_school,false)
  where user_id = auth.uid();
  return found;
end;
$$;
grant execute on function public.update_my_profile(text,text,text,text,text,text,boolean,boolean)
  to authenticated;
