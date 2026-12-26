-- StudySMART — referral invites (Wave 62, Dec 26 2026).
-- Aarav approved idea #2: "Invite a friend, you both get a week
-- of Scholar free." Parent applies in the Supabase SQL editor;
-- nothing here is applied by the agent. Code is graceful before
-- this runs (API returns available:false, UI hides itself).
--
-- Mechanics (mirror of lib/referrals.ts — keep in sync):
--   - referral_codes: one personal REF-XXXXXX code per account.
--   - referrals: one row per invited account (invitee UNIQUE —
--     one reward per invited account, ever). status joined →
--     rewarded. invitee_first_name is a privacy-safe snapshot
--     (first name only, never an email).
--   - Reward fires ONLY after the invited account's first real
--     action (a usage_events or study_guides row — proof read
--     here, server-side, never trusted from the client).
--   - Both sides get 7 days Scholar via the EXISTING
--     subscriptions row (plan scholar, status trialing,
--     ends_at stacked +7d). Paid Stripe / School / Family rows
--     are never overwritten ("already covered").
--   - Anti-abuse: no self-referral; inviter capped at 4
--     rewarded invites per rolling 30 days (invitee still gets
--     their week past the cap).
--   - Plan resolution stops honouring the week at ends_at
--     (lib/planServer.ts resolvePlanFromRows).
--
-- Writes go ONLY through the SECURITY DEFINER functions below.
-- Reads: inviter reads own referrals; invitee reads own row.
-- GRANTs on every object (past 42501 bug, migrations 0012/0013).

create table if not exists public.referral_codes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  code text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  inviter_id uuid not null references auth.users (id) on delete cascade,
  invitee_id uuid not null unique references auth.users (id) on delete cascade,
  code text not null,
  status text not null default 'joined' check (status in ('joined', 'rewarded')),
  invitee_first_name text,
  inviter_rewarded boolean not null default false,
  invitee_rewarded boolean not null default false,
  joined_at timestamptz not null default now(),
  rewarded_at timestamptz,
  check (inviter_id <> invitee_id)
);

create index if not exists referrals_inviter_idx
  on public.referrals (inviter_id, joined_at desc);
create index if not exists referrals_inviter_rewarded_idx
  on public.referrals (inviter_id, rewarded_at)
  where rewarded_at is not null;

alter table public.referral_codes enable row level security;
alter table public.referrals enable row level security;

drop policy if exists "Users read their own referral code" on public.referral_codes;
create policy "Users read their own referral code"
  on public.referral_codes for select
  using (auth.uid() = user_id);

drop policy if exists "Inviter or invitee reads referral" on public.referrals;
create policy "Inviter or invitee reads referral"
  on public.referrals for select
  using (auth.uid() = inviter_id or auth.uid() = invitee_id);
-- Deliberately NO insert/update/delete policies: writes only via
-- the SECURITY DEFINER functions below.

grant select on public.referral_codes to authenticated;
grant select on public.referrals to authenticated;

-- ---------------------------------------------------------------------------
-- get_or_create_referral_code — the caller's personal invite code,
-- created on first ask, stable forever after. Unambiguous alphabet
-- (no 0/O, no 1/I), collision-retried.
-- ---------------------------------------------------------------------------
create or replace function public.get_or_create_referral_code()
returns text language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_code text;
  v_attempts int := 0;
begin
  if v_uid is null then return null; end if;
  select code into v_code from public.referral_codes where user_id = v_uid;
  if v_code is not null then return v_code; end if;
  loop
    v_attempts := v_attempts + 1;
    if v_attempts > 10 then return null; end if;
    select 'REF-' || string_agg(
      substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '')
    into v_code from generate_series(1, 6);
    begin
      insert into public.referral_codes (user_id, code) values (v_uid, v_code);
      return v_code;
    exception when unique_violation then
      -- Either our code collided (retry) or a concurrent call made
      -- our row first (return theirs).
      select code into v_code from public.referral_codes where user_id = v_uid;
      if v_code is not null then return v_code; end if;
      continue;
    end;
  end loop;
end;
$$;

grant execute on function public.get_or_create_referral_code() to authenticated;

-- ---------------------------------------------------------------------------
-- claim_referral(p_code) — the INVITEE calls this after signup.
-- Records joined; rewards nobody yet. Returns {ok, reason}:
--   unknown-code / self-referral / already-referred / claim-failed
-- ---------------------------------------------------------------------------
create or replace function public.claim_referral(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_inviter uuid;
  v_first text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'claim-failed');
  end if;
  select user_id into v_inviter from public.referral_codes
    where code = upper(trim(coalesce(p_code, '')));
  if v_inviter is null then
    return jsonb_build_object('ok', false, 'reason', 'unknown-code');
  end if;
  if v_inviter = v_uid then
    return jsonb_build_object('ok', false, 'reason', 'self-referral');
  end if;
  if exists (select 1 from public.referrals where invitee_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'already-referred');
  end if;
  select split_part(coalesce(display_name, ''), ' ', 1) into v_first
    from public.profiles where user_id = v_uid;
  if v_first is null or v_first = '' or v_first like '%@%' then
    v_first := null;
  end if;
  insert into public.referrals (inviter_id, invitee_id, code, invitee_first_name)
  values (v_inviter, v_uid, upper(trim(p_code)), v_first)
  on conflict (invitee_id) do nothing;
  return jsonb_build_object('ok', true, 'status', 'joined');
end;
$$;

grant execute on function public.claim_referral(text) to authenticated;

-- ---------------------------------------------------------------------------
-- grant_referral_week(p_user) — internal. 7 days Scholar on the
-- existing subscriptions row, stacking on an unexpired trial
-- week. Returns true when granted, false when already covered
-- (paid Stripe / School / Family — never overwritten).
-- ---------------------------------------------------------------------------
create or replace function public.grant_referral_week(p_user uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_sub public.subscriptions%ROWTYPE;
  v_profile_plan text;
  v_base timestamptz;
begin
  select plan into v_profile_plan from public.profiles where user_id = p_user;
  if v_profile_plan = 'family' then return false; end if;
  select * into v_sub from public.subscriptions where user_id = p_user for update;
  if found and v_sub.status in ('active', 'trialing') then
    if v_sub.plan in ('school', 'family') then return false; end if;
    if v_sub.plan = 'scholar' and v_sub.stripe_subscription_id is not null then
      return false;
    end if;
  end if;
  v_base := now();
  if found and v_sub.plan = 'scholar' and v_sub.ends_at is not null
     and v_sub.ends_at > now() then
    v_base := v_sub.ends_at;
  end if;
  insert into public.subscriptions (user_id, plan, status, started_at, ends_at)
  values (p_user, 'scholar', 'trialing', now(), v_base + interval '7 days')
  on conflict (user_id) do update set
    plan = 'scholar',
    status = 'trialing',
    ends_at = v_base + interval '7 days',
    updated_at = now();
  return true;
end;
$$;

revoke execute on function public.grant_referral_week(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- complete_referral_reward() — the INVITEE calls this after their
-- first real action; the proof is read here, not trusted. Fires
-- both weeks once. Inviter cap: 4 rewarded per rolling 30 days
-- (invitee still rewarded past the cap). Returns {ok, reason,
-- inviter_rewarded, invitee_rewarded}.
-- ---------------------------------------------------------------------------
create or replace function public.complete_referral_reward()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_ref public.referrals%ROWTYPE;
  v_has_action boolean;
  v_inviter_count int;
  v_invitee_granted boolean;
  v_inviter_granted boolean := false;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'claim-failed');
  end if;
  select * into v_ref from public.referrals
    where invitee_id = v_uid for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-referred');
  end if;
  if v_ref.status = 'rewarded' then
    return jsonb_build_object('ok', true, 'reason', 'already-rewarded',
      'inviter_rewarded', v_ref.inviter_rewarded,
      'invitee_rewarded', v_ref.invitee_rewarded);
  end if;
  v_has_action :=
    exists (select 1 from public.usage_events where user_id = v_uid)
    or exists (select 1 from public.study_guides where user_id = v_uid);
  if not v_has_action then
    return jsonb_build_object('ok', false, 'reason', 'no-real-action');
  end if;
  select count(*) into v_inviter_count from public.referrals
    where inviter_id = v_ref.inviter_id
      and rewarded_at is not null
      and rewarded_at > now() - interval '30 days';
  v_invitee_granted := public.grant_referral_week(v_uid);
  if v_inviter_count < 4 then
    v_inviter_granted := public.grant_referral_week(v_ref.inviter_id);
  end if;
  update public.referrals set
    status = 'rewarded',
    rewarded_at = now(),
    invitee_rewarded = v_invitee_granted,
    inviter_rewarded = v_inviter_granted
  where id = v_ref.id;
  return jsonb_build_object('ok', true,
    'reason', case when v_inviter_count >= 4
      then 'inviter-cap-reached' else 'rewarded' end,
    'inviter_rewarded', v_inviter_granted,
    'invitee_rewarded', v_invitee_granted);
end;
$$;

grant execute on function public.complete_referral_reward() to authenticated;
