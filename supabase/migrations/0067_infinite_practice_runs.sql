-- StudySMART — Infinite Practice Endless Mode runs (Wave 43 Job J,
-- Dec 12 2026). FILE ONLY: the parent applies it live; nothing here
-- is applied by the agent. Until it is applied, the client degrades
-- honestly: runs still play and bank XP, Personal Best is kept on
-- this device only, and the School & Friends leaderboard shows a
-- plain "not switched on yet" note — no invented rows, ever.
--
-- WHAT THIS ADDS:
--   public.infinite_practice_runs — one row per FINISHED Endless run
--     (Cash Out or hearts-out), written by the player themselves at
--     banking time. Personal Best (best streak / most questions /
--     best XP) and the School & Friends leaderboard (Most Questions
--     in One Run) are computed from these real rows only.
--   public.can_view_endless_run(owner) — SECURITY DEFINER scope
--     check for the leaderboard read policy: yourself, an accepted
--     friend, or an approved member of a school you are an approved
--     member of. Nobody else's runs are readable.
--
-- GRANTS (the 0054 lesson): Supabase no longer auto-grants new
-- tables, so every role is granted explicitly.
--   - authenticated: SELECT (RLS-scoped to self/friends/same-school)
--     + INSERT (own rows only). No UPDATE/DELETE: a finished run is
--     a record, never edited.
--   - service_role: SELECT + INSERT (support/audit reads).
--   - anon: nothing — signed-out runs are local-only by design.
-- No sequence grants: ids default to gen_random_uuid().
-- Safe to re-run (IF NOT EXISTS / DROP POLICY IF EXISTS).

create table if not exists public.infinite_practice_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Display-name snapshot at banking time (name-filtered client-side
  -- before display; a later rename does not rewrite history).
  display_name text not null default '',
  mode text not null check (mode in ('survival', 'chill')),
  topic text not null default '' check (char_length(topic) <= 300),
  questions_answered int not null check (questions_answered > 0),
  questions_correct int not null
    check (questions_correct >= 0
       and questions_correct <= questions_answered),
  best_streak int not null default 0 check (best_streak >= 0),
  xp_earned int not null default 0 check (xp_earned >= 0),
  tier_label text not null default '' check (char_length(tier_label) <= 60),
  end_reason text not null check (end_reason in ('cash-out', 'hearts-out')),
  created_at timestamptz not null default now()
);

alter table public.infinite_practice_runs enable row level security;

create index if not exists infinite_practice_runs_user_idx
  on public.infinite_practice_runs (user_id, questions_answered desc);
create index if not exists infinite_practice_runs_created_idx
  on public.infinite_practice_runs (created_at desc);

-- Leaderboard scope, as one caller-only answer (no RLS recursion:
-- SECURITY DEFINER reads friendships/school_memberships directly,
-- returns only a boolean about the CALLER's relationship to p_owner).
create or replace function public.can_view_endless_run(p_owner uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select
    auth.uid() is not null
    and (
      auth.uid() = p_owner
      or exists (
        select 1 from public.friendships f
        where f.status = 'accepted'
          and (
            (f.requester_id = auth.uid() and f.addressee_id = p_owner)
            or (f.addressee_id = auth.uid() and f.requester_id = p_owner)
          )
      )
      or exists (
        select 1
        from public.school_memberships mine
        join public.school_memberships theirs
          on theirs.school_id = mine.school_id
        where mine.user_id = auth.uid()
          and mine.status = 'approved'
          and theirs.user_id = p_owner
          and theirs.status = 'approved'
      )
    );
$$;

revoke all on function public.can_view_endless_run(uuid) from public;
grant execute on function public.can_view_endless_run(uuid) to authenticated;
grant execute on function public.can_view_endless_run(uuid) to service_role;

-- Read: own runs + accepted friends' runs + same-school runs
-- (the School & Friends leaderboard scope). Nothing wider.
drop policy if exists "Self friends and school can read endless runs"
  on public.infinite_practice_runs;
create policy "Self friends and school can read endless runs"
  on public.infinite_practice_runs for select
  to authenticated
  using (public.can_view_endless_run(user_id));

-- Write: a signed-in player records exactly their own finished run.
drop policy if exists "Users record their own endless runs"
  on public.infinite_practice_runs;
create policy "Users record their own endless runs"
  on public.infinite_practice_runs for insert
  to authenticated
  with check (auth.uid() = user_id);

grant select, insert on public.infinite_practice_runs to authenticated;
grant select, insert on public.infinite_practice_runs to service_role;

notify pgrst, 'reload schema';
