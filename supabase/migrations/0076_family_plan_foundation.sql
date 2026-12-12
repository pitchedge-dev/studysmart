-- StudySMART — Wave 45 Parts 1–2: Family plan foundation
-- (Dec 12 2026). FILE ONLY: the parent applies this live, after
-- 0075. Nothing here is applied by the agent.
--
-- Adapts the Wave 45 spec tables (users / user_usage /
-- family_groups / child_permissions) to the existing schema:
-- accounts already live in auth.users + public.profiles, so the
-- spec's `users` columns land on profiles (plan / role /
-- family_group_id / stripe_customer_id, all IF NOT EXISTS —
-- checked: profiles currently has user_id, username,
-- display_name, style, age_tier, avatar_choice, avatar_url,
-- site_version, onboarding_*, email_forward_messages; none of the
-- four new columns exist yet).
--
-- Default-to-free: profiles.plan defaults to 'free'; nothing in
-- this migration grants premium. A family seat binds ONLY through
-- redeem_family_code() with a real issued FAM-PAR-/FAM-KID- code
-- (single-use: a bound seat never rebinds to another account;
-- 2 parent + 2 child seats enforced by the slot columns).
--
-- usage_events (0027) kind check is widened for the Wave 45
-- lifetime previews ('video' / 'music', Free = 1 each).
-- user_usage is the per-user counter snapshot the header pill /
-- pricing card read; usage_events remains the enforcement ledger
-- (lib/planServer.ts). week_reset_timestamp = next Monday 00:00
-- UTC. Homework enforcement stays 4/DAY (lib/pricing.ts
-- TIER_LIMITS is the source of truth); homework_count here is a
-- display counter reset with the week.
--
-- GRANTs on every table/function (0054/42501 lesson: new public
-- tables get no auto-grants). RLS on everything; family members
-- read their own group only. share_code_requests + family_quests
-- are created now so Part 5 (parent portal) builds on them.
-- Idempotent: IF NOT EXISTS + DROP POLICY IF EXISTS. Re-runnable.

-- ---------------------------------------------------------------------------
-- family_groups first (profiles.family_group_id references it).
-- ---------------------------------------------------------------------------
create table if not exists public.family_groups (
  id uuid primary key default gen_random_uuid(),
  stripe_subscription_id text unique,
  stripe_customer_id text,
  owner_user_id uuid references auth.users (id) on delete set null,
  status text not null default 'active'
    check (status in ('active', 'trialing', 'past_due', 'cancelled')),
  parent_code_1 text unique,
  parent_user_id_1 uuid references auth.users (id) on delete set null,
  parent_code_2 text unique,
  parent_user_id_2 uuid references auth.users (id) on delete set null,
  child_code_1 text unique,
  child_user_id_1 uuid references auth.users (id) on delete set null,
  child_code_2 text unique,
  child_user_id_2 uuid references auth.users (id) on delete set null,
  referral_code text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- profiles: plan / role / family link / Stripe customer.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists plan text not null default 'free'
    check (plan in ('free', 'scholar', 'family', 'school')),
  add column if not exists role text
    check (role is null or role in (
      'student', 'teacher', 'administration', 'tech_department',
      'parent', 'child'
    )),
  add column if not exists family_group_id uuid
    references public.family_groups (id) on delete set null,
  add column if not exists stripe_customer_id text;

-- ---------------------------------------------------------------------------
-- user_usage: one counter row per user.
-- ---------------------------------------------------------------------------
create table if not exists public.user_usage (
  user_id uuid primary key references auth.users (id) on delete cascade,
  guides_count int not null default 0 check (guides_count >= 0),
  homework_count int not null default 0 check (homework_count >= 0),
  arena_count int not null default 0 check (arena_count >= 0),
  video_preview_used boolean not null default false,
  music_preview_used boolean not null default false,
  week_reset_timestamp timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- child_permissions: one row per family child.
-- ---------------------------------------------------------------------------
create table if not exists public.child_permissions (
  child_user_id uuid primary key references auth.users (id) on delete cascade,
  family_group_id uuid not null references public.family_groups (id) on delete cascade,
  allow_battle_arena boolean not null default true,
  allow_friends_and_pacts boolean not null default true,
  allow_video_studio boolean not null default true,
  allow_music_studio boolean not null default true,
  strict_hint_only boolean not null default true,
  locked_age_tier text
    check (locked_age_tier is null or locked_age_tier in (
      'k2', 'elementary', 'middle', 'high', 'college'
    )),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- share_code_requests (Part 5): a child asks a parent to approve
-- sharing one of the family's spare codes.
-- ---------------------------------------------------------------------------
create table if not exists public.share_code_requests (
  id uuid primary key default gen_random_uuid(),
  family_group_id uuid not null references public.family_groups (id) on delete cascade,
  child_user_id uuid not null references auth.users (id) on delete cascade,
  code text not null,
  recipient_name text,
  recipient_email text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'declined')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users (id) on delete set null
);
create index if not exists share_code_requests_group_idx
  on public.share_code_requests (family_group_id, status, created_at desc);

-- ---------------------------------------------------------------------------
-- family_quests (Part 5): weekly quest progress per family.
-- ---------------------------------------------------------------------------
create table if not exists public.family_quests (
  id uuid primary key default gen_random_uuid(),
  family_group_id uuid not null references public.family_groups (id) on delete cascade,
  quest_key text not null,
  week_key text not null,
  progress int not null default 0 check (progress >= 0),
  target int not null default 1 check (target > 0),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (family_group_id, quest_key, week_key)
);

-- ---------------------------------------------------------------------------
-- usage_events: widen kind for lifetime video/music previews.
-- ---------------------------------------------------------------------------
alter table public.usage_events drop constraint if exists usage_events_kind_check;
alter table public.usage_events
  add constraint usage_events_kind_check
  check (kind in ('guide', 'homework', 'arena', 'video', 'music'));

-- ---------------------------------------------------------------------------
-- Helper: is auth.uid() a member (any seat / owner) of this group?
-- SECURITY DEFINER so policies can consult family_groups without
-- recursive RLS. Direct-column shortcuts in the family_groups
-- SELECT policy keep INSERT ... RETURNING working (0075 lesson).
-- ---------------------------------------------------------------------------
create or replace function public.is_family_member(p_group_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.family_groups g
    where g.id = p_group_id
      and auth.uid() in (
        g.owner_user_id, g.parent_user_id_1, g.parent_user_id_2,
        g.child_user_id_1, g.child_user_id_2
      )
  );
$$;

create or replace function public.is_family_parent(p_group_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.family_groups g
    where g.id = p_group_id
      and auth.uid() in (g.owner_user_id, g.parent_user_id_1, g.parent_user_id_2)
  );
$$;

-- ---------------------------------------------------------------------------
-- redeem_family_code: single-use seat binding. The ONLY way a
-- FAM-PAR-/FAM-KID- code binds. Returns jsonb
-- {ok, reason, role, family_group_id}. A code already bound to
-- the caller is an idempotent ok; bound to anyone else is refused
-- (never stolen, never double-counted). Also stamps
-- profiles.plan='family', role, family_group_id.
-- ---------------------------------------------------------------------------
create or replace function public.redeem_family_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(trim(coalesce(p_code, '')));
  g public.family_groups%rowtype;
  v_slot text;
  v_role text;
  v_bound uuid;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not-signed-in');
  end if;
  select * into g from public.family_groups
  where v_code in (parent_code_1, parent_code_2, child_code_1, child_code_2)
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-recognised');
  end if;
  if g.status not in ('active', 'trialing') then
    return jsonb_build_object('ok', false, 'reason', 'subscription-inactive');
  end if;
  if v_code = g.parent_code_1 then v_slot := 'parent_1'; v_role := 'parent'; v_bound := g.parent_user_id_1;
  elsif v_code = g.parent_code_2 then v_slot := 'parent_2'; v_role := 'parent'; v_bound := g.parent_user_id_2;
  elsif v_code = g.child_code_1 then v_slot := 'child_1'; v_role := 'child'; v_bound := g.child_user_id_1;
  else v_slot := 'child_2'; v_role := 'child'; v_bound := g.child_user_id_2;
  end if;
  if v_bound is not null and v_bound <> v_uid then
    return jsonb_build_object('ok', false, 'reason', 'code-already-used');
  end if;
  if v_bound is null then
    update public.family_groups set
      parent_user_id_1 = case when v_slot = 'parent_1' then v_uid else parent_user_id_1 end,
      parent_user_id_2 = case when v_slot = 'parent_2' then v_uid else parent_user_id_2 end,
      child_user_id_1  = case when v_slot = 'child_1'  then v_uid else child_user_id_1 end,
      child_user_id_2  = case when v_slot = 'child_2'  then v_uid else child_user_id_2 end,
      updated_at = now()
    where id = g.id;
  end if;
  update public.profiles
    set plan = 'family', role = v_role, family_group_id = g.id
  where user_id = v_uid;
  if v_role = 'child' then
    insert into public.child_permissions (child_user_id, family_group_id)
    values (v_uid, g.id)
    on conflict (child_user_id) do nothing;
  end if;
  return jsonb_build_object(
    'ok', true, 'role', v_role, 'family_group_id', g.id,
    'already_bound', v_bound is not null
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS + policies.
-- ---------------------------------------------------------------------------
alter table public.family_groups enable row level security;
alter table public.user_usage enable row level security;
alter table public.child_permissions enable row level security;
alter table public.share_code_requests enable row level security;
alter table public.family_quests enable row level security;

-- family_groups: members read their own group (direct columns so
-- RETURNING works); writes only via redeem_family_code / service
-- role (checkout worker creates groups) — no client insert/update.
drop policy if exists "Family members can view their group" on public.family_groups;
create policy "Family members can view their group"
  on public.family_groups for select to authenticated
  using (
    auth.uid() in (owner_user_id, parent_user_id_1, parent_user_id_2,
                   child_user_id_1, child_user_id_2)
  );

drop policy if exists "Users manage their own usage" on public.user_usage;
create policy "Users manage their own usage"
  on public.user_usage for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Child reads own permissions" on public.child_permissions;
create policy "Child reads own permissions"
  on public.child_permissions for select to authenticated
  using (auth.uid() = child_user_id or public.is_family_parent(family_group_id));
drop policy if exists "Parents manage child permissions" on public.child_permissions;
create policy "Parents manage child permissions"
  on public.child_permissions for insert to authenticated
  with check (public.is_family_parent(family_group_id));
drop policy if exists "Parents update child permissions" on public.child_permissions;
create policy "Parents update child permissions"
  on public.child_permissions for update to authenticated
  using (public.is_family_parent(family_group_id))
  with check (public.is_family_parent(family_group_id));

drop policy if exists "Family reads share requests" on public.share_code_requests;
create policy "Family reads share requests"
  on public.share_code_requests for select to authenticated
  using (auth.uid() = child_user_id or public.is_family_parent(family_group_id));
drop policy if exists "Child creates share requests" on public.share_code_requests;
create policy "Child creates share requests"
  on public.share_code_requests for insert to authenticated
  with check (auth.uid() = child_user_id and public.is_family_member(family_group_id));
drop policy if exists "Parents decide share requests" on public.share_code_requests;
create policy "Parents decide share requests"
  on public.share_code_requests for update to authenticated
  using (public.is_family_parent(family_group_id))
  with check (public.is_family_parent(family_group_id));

drop policy if exists "Family reads quests" on public.family_quests;
create policy "Family reads quests"
  on public.family_quests for select to authenticated
  using (public.is_family_member(family_group_id));
drop policy if exists "Family updates quest progress" on public.family_quests;
create policy "Family updates quest progress"
  on public.family_quests for insert to authenticated
  with check (public.is_family_member(family_group_id));
drop policy if exists "Family updates quests" on public.family_quests;
create policy "Family updates quests"
  on public.family_quests for update to authenticated
  using (public.is_family_member(family_group_id))
  with check (public.is_family_member(family_group_id));

-- ---------------------------------------------------------------------------
-- Grants (42501 lesson — explicit, every table + function).
-- ---------------------------------------------------------------------------
grant select on public.family_groups to authenticated;
grant select, insert, update, delete
  on public.family_groups, public.user_usage, public.child_permissions,
     public.share_code_requests, public.family_quests
  to service_role;
grant select, insert, update on public.user_usage to authenticated;
grant select, insert, update on public.child_permissions to authenticated;
grant select, insert, update on public.share_code_requests to authenticated;
grant select, insert, update on public.family_quests to authenticated;
grant execute on function public.is_family_member(uuid) to authenticated;
grant execute on function public.is_family_parent(uuid) to authenticated;
grant execute on function public.redeem_family_code(text) to authenticated;

notify pgrst, 'reload schema';
