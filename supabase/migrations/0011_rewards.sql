-- StudySMART — achievement rewards: real codes/vouchers donated by
-- local businesses, claimable when a student earns an achievement.
-- Apply in the Supabase SQL editor after 0010.
--
-- SECURITY (read this before changing anything): the repo is PUBLIC, so
-- codes must NEVER live in the repo or the client bundle. Codes live
-- ONLY in public.reward_codes, and that table has NO grants and NO
-- policies for anon/authenticated — no client query can ever read it.
-- The only way a code leaves the database is the SECURITY DEFINER
-- function claim_reward() below, which hands ONE code to ONE signed-in
-- user who earned the achievement, records the claim, and copies the
-- code into public.reward_claims — where RLS lets ONLY that user read
-- their own copy back (so they can find the code again later).
-- public.rewards holds only public metadata (brand, category, title,
-- terms) — never a code.
--
-- ORDER MATTERS (lesson from 0010): tables first, then the function,
-- then the policies. Every policy is preceded by DROP POLICY IF EXISTS
-- so re-running this migration is safe.
--
-- NOT APPLIED LIVE YET (2026-11-29): the Supabase dashboard login is
-- blocked, so this file is prepared only. Until it is applied, the app
-- degrades honestly ("Rewards aren't ready yet") and no reward can be
-- claimed.

-- ---------------------------------------------------------------------------
-- rewards: one row per donated offer. quantity_total is how many codes
-- the business gave us; quantity_claimed is maintained by claim_reward()
-- from the real claimed-code count, so the display never invents stock.
-- A reward is never deleted (only deactivated) so past claims keep
-- their brand/title/terms copies in reward_claims.
-- ---------------------------------------------------------------------------
create table if not exists public.rewards (
  id uuid primary key default gen_random_uuid(),
  brand text not null check (char_length(trim(brand)) between 1 and 100),
  category text not null check (category in ('food', 'experience', 'games', 'other')),
  title text not null check (char_length(trim(title)) between 1 and 200),
  terms text not null default '' check (char_length(terms) <= 1000),
  quantity_total integer not null default 0 check (quantity_total >= 0),
  quantity_claimed integer not null default 0 check (quantity_claimed >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.rewards enable row level security;

-- ---------------------------------------------------------------------------
-- reward_codes: the actual codes. One row per code, each claimable once.
-- NO grants and NO policies: only the claim_reward() function (which
-- runs as the table owner) can read or write this table. If a client
-- query ever touches it, Postgres denies it.
-- ---------------------------------------------------------------------------
create table if not exists public.reward_codes (
  id uuid primary key default gen_random_uuid(),
  reward_id uuid not null references public.rewards (id) on delete cascade,
  code text not null check (char_length(trim(code)) between 1 and 200),
  claimed_by uuid references auth.users (id) on delete set null,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (reward_id, code),
  check ((claimed_by is null) = (claimed_at is null))
);

alter table public.reward_codes enable row level security;
revoke all on public.reward_codes from anon, authenticated;

-- ---------------------------------------------------------------------------
-- reward_claims: one row per reward a student claimed. One reward per
-- achievement (unique user_id + achievement_id). The code is copied
-- here at claim time so the claimer can view it again later; RLS lets
-- ONLY that user read their own claims. Clients can never insert,
-- update, or delete claims directly — only claim_reward() writes here.
-- ---------------------------------------------------------------------------
create table if not exists public.reward_claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  achievement_id text not null,
  reward_id uuid not null references public.rewards (id) on delete restrict,
  code_id uuid not null references public.reward_codes (id) on delete restrict,
  brand text not null,
  category text not null check (category in ('food', 'experience', 'games', 'other')),
  title text not null,
  terms text not null default '',
  code text not null,
  claimed_at timestamptz not null default now(),
  unique (user_id, achievement_id),
  unique (code_id)
);

alter table public.reward_claims enable row level security;

-- ---------------------------------------------------------------------------
-- claim_reward: the ONLY way a code leaves the database.
-- SECURITY DEFINER so it can read reward_codes and write the claim
-- while the caller cannot. Runs in the caller's transaction, so the
-- pick-one-code + mark-claimed + record-claim steps are atomic: a
-- code can never be handed to two students, and a student can never
-- claim two rewards for one achievement.
--
-- Checks, in order:
--   1. caller is signed in
--   2. caller really earned this achievement (row in achievements)
--   3. caller has not already claimed a reward for this achievement
--   4. the reward exists and is active
--   5. an unclaimed code exists (FOR UPDATE SKIP LOCKED, so two
--      simultaneous claims never grab the same code)
-- On any failure it raises a plain message the app shows as-is; the
-- raw Postgres error never reaches the student.
-- ---------------------------------------------------------------------------
create or replace function public.claim_reward(
  p_reward_id uuid,
  p_achievement_id text
)
returns table (
  code text,
  brand text,
  category text,
  title text,
  terms text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_code_id uuid;
  v_code text;
  v_brand text;
  v_category text;
  v_title text;
  v_terms text;
begin
  if v_user is null then
    raise exception 'not signed in';
  end if;

  if p_reward_id is null or p_achievement_id is null
    or char_length(trim(p_achievement_id)) = 0 then
    raise exception 'missing reward or achievement';
  end if;

  -- The caller must really have earned this achievement. (The app
  -- upserts the earned row before calling, so a fresh unlock that the
  -- background sync has not reached yet still claims fine.)
  if not exists (
    select 1 from public.achievements
    where user_id = v_user and achievement_id = p_achievement_id
  ) then
    raise exception 'achievement not earned';
  end if;

  -- One reward per achievement.
  if exists (
    select 1 from public.reward_claims
    where user_id = v_user and achievement_id = p_achievement_id
  ) then
    raise exception 'already claimed a reward for this achievement';
  end if;

  select r.brand, r.category, r.title, r.terms
    into v_brand, v_category, v_title, v_terms
    from public.rewards r
    where r.id = p_reward_id and r.is_active = true;
  if v_brand is null then
    raise exception 'reward not available';
  end if;

  -- Take one unclaimed code. SKIP LOCKED means a simultaneous claim
  -- takes a different code instead of waiting on (or colliding with)
  -- this row.
  select c.id, c.code into v_code_id, v_code
    from public.reward_codes c
    where c.reward_id = p_reward_id and c.claimed_by is null
    order by c.created_at asc
    limit 1
    for update skip locked;
  if v_code_id is null then
    raise exception 'no codes left for this reward';
  end if;

  update public.reward_codes
    set claimed_by = v_user, claimed_at = now()
    where id = v_code_id;

  insert into public.reward_claims
    (user_id, achievement_id, reward_id, code_id, brand, category, title, terms, code)
    values
    (v_user, p_achievement_id, p_reward_id, v_code_id, v_brand, v_category, v_title, v_terms, v_code);

  -- Keep the display count honest from the real claimed-code count.
  update public.rewards
    set quantity_claimed = (
      select count(*) from public.reward_codes
      where reward_id = p_reward_id and claimed_by is not null
    )
    where id = p_reward_id;

  return query select v_code, v_brand, v_category, v_title, v_terms;
end;
$$;

-- ---------------------------------------------------------------------------
-- Policies + grants. rewards: anyone (even signed out) can read ACTIVE
-- offers — there are no codes in this table. reward_claims: only the
-- claimer can read their own rows. reward_codes: nothing (see above).
-- ---------------------------------------------------------------------------
drop policy if exists "Anyone can view active rewards" on public.rewards;
create policy "Anyone can view active rewards"
  on public.rewards for select
  using (is_active = true);

drop policy if exists "Users can view their own reward claims" on public.reward_claims;
create policy "Users can view their own reward claims"
  on public.reward_claims for select
  using (auth.uid() = user_id);

grant select on public.rewards to anon, authenticated;
grant select on public.reward_claims to authenticated;
grant execute on function public.claim_reward(uuid, text) to authenticated;
