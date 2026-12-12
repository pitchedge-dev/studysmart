-- StudySMART — Silent Mascot Study Room completion + bonus ledger
-- (Wave 43 Job N, Dec 12 2026).
-- FILE ONLY in this wave: the parent applies it live later; nothing
-- in this file is applied by the agent. If another Wave 43 job also
-- claims 0070, renumber this file on merge — the contents do not
-- depend on the number.
--
-- WHY: presence in the study room is ephemeral (Supabase Realtime
-- Presence on the `mascot-study-room:<pactId>` channel, Job D) and
-- needs no table. Two things DO need a durable home:
--
-- mascot_study_room_completions: one row per student per finished
--   room session (the CompletedSessionRecord from
--   lib/mascotStudyRoom.ts). The pair bonus can only be judged when
--   BOTH friends' rows exist, on whichever device finishes second —
--   localStorage on one device cannot see the other. RLS: a student
--   inserts and reads ONLY their own rows, and can read a row that
--   names them as friend_id (their pact partner's half of the pair).
--   Nobody else can read anything. CHECK constraints mirror the
--   pure-core anti-farm rules (full 25-minute session, focused time
--   reaching the plan, pause cap) so a hand-crafted insert cannot
--   store a short-session farm even before the core re-checks it.
--
-- mascot_study_room_bonus_awards: the idempotency ledger for the
--   +25% XP bonus. UNIQUE (room_session_id, user_id) IS the
--   guarantee: one award per room session per student, ever, across
--   reloads and devices. Integration inserts the award row FIRST
--   (or in the same step) and only adds XP through lib/activity.ts
--   when the insert succeeds — a conflict means "already paid".
--   bonus_xp is CHECK-capped at 13 (25% of the 50 XP tab-locked
--   session, rounded). RLS: own rows only. The daily cap (4/day,
--   lib/mascotStudyRoom.ts ROOM_MAX_BONUSES_PER_DAY) is counted
--   from this table by award_date.
--
-- HONEST LIMIT: focused_ms / left_tab_during_run are measured on
-- the student's own device, exactly like the existing Tab-Lock.
-- These tables make the pair checkable, capped, and idempotent;
-- they cannot prove a remote tab really stayed visible. When Job
-- B's pact tables land, pact_id should gain a foreign key and the
-- award insert should move behind a SECURITY DEFINER RPC that
-- verifies pact membership + both completion rows server-side
-- before paying. Until then the pure core re-evaluates every rule
-- client-side and the constraints below bound the damage.
--
-- GRANTS (Wave 33 lesson — migration 0054): Supabase no longer
-- auto-grants new public tables, so authenticated is granted
-- explicitly; RLS still decides which rows are visible.
--
-- DEGRADATION: when this migration is not applied yet, the room
-- still renders from presence alone, and NO bonus is claimed paid —
-- integration must treat a missing ledger as "bonus pending", never
-- silently award XP it cannot record idempotently.

create table if not exists public.mascot_study_room_completions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  friend_id uuid not null references auth.users (id) on delete cascade,
  pact_id text not null,
  room_session_id text not null,
  planned_duration_ms int not null check (planned_duration_ms >= 1500000),
  focused_ms int not null check (focused_ms >= planned_duration_ms - 2000),
  paused_ms int not null default 0 check (paused_ms >= 0 and paused_ms <= 600000),
  left_tab_during_run boolean not null default false,
  started_at timestamptz not null,
  completed_at timestamptz not null check (completed_at > started_at),
  created_at timestamptz not null default now(),
  check (user_id <> friend_id),
  unique (room_session_id, user_id)
);

create index if not exists mascot_study_room_completions_pair_idx
  on public.mascot_study_room_completions (room_session_id);
create index if not exists mascot_study_room_completions_user_idx
  on public.mascot_study_room_completions (user_id, created_at desc);

alter table public.mascot_study_room_completions enable row level security;

drop policy if exists "own completion insert" on public.mascot_study_room_completions;
create policy "own completion insert"
  on public.mascot_study_room_completions
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "pair completion read" on public.mascot_study_room_completions;
create policy "pair completion read"
  on public.mascot_study_room_completions
  for select to authenticated
  using (user_id = auth.uid() or friend_id = auth.uid());

grant select, insert on public.mascot_study_room_completions to authenticated;

create table if not exists public.mascot_study_room_bonus_awards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  pact_id text not null,
  room_session_id text not null,
  bonus_xp int not null check (bonus_xp >= 1 and bonus_xp <= 13),
  award_date date not null default current_date,
  created_at timestamptz not null default now(),
  unique (room_session_id, user_id)
);

create index if not exists mascot_study_room_bonus_awards_daily_idx
  on public.mascot_study_room_bonus_awards (user_id, award_date);

alter table public.mascot_study_room_bonus_awards enable row level security;

drop policy if exists "own award insert" on public.mascot_study_room_bonus_awards;
create policy "own award insert"
  on public.mascot_study_room_bonus_awards
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "own award read" on public.mascot_study_room_bonus_awards;
create policy "own award read"
  on public.mascot_study_room_bonus_awards
  for select to authenticated
  using (user_id = auth.uid());

grant select, insert on public.mascot_study_room_bonus_awards to authenticated;
