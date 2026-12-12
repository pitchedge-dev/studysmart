-- StudySMART — Battle Arena live rooms (Wave 43 Job D1, Dec 12 2026).
-- Apply in the Supabase SQL editor after 0063. FILE ONLY until the
-- parent applies it live; until then /api/arena-room/* answers
-- needsMigration and no room is ever faked.
--
-- WHAT THIS ADDS (server-authoritative real-time multiplayer, replacing
-- the lobby-only model of 0023 for live games; 0023 tables untouched):
--   public.arena_live_rooms     — one row per room: 6-char join code
--                                 (unique; displayed ARENA-XXXXXX),
--                                 host, player band, realm, phase,
--                                 question index, SERVER phase
--                                 timestamps, settings + opaque
--                                 realm_state jsonb, and a monotonic
--                                 version for optimistic concurrency /
--                                 delta-friendly snapshots (F3).
--   public.arena_live_players   — one row per signed-in player per
--                                 room (unique room+user): filtered
--                                 display name, score/streak/counts,
--                                 opaque per-player realm jsonb,
--                                 connected/last_seen heartbeat.
--                                 Rows are NEVER deleted on leave —
--                                 rejoining restores score + question
--                                 intact (F1); leave only flips
--                                 connected=false.
--   public.arena_live_questions — the question set WITH correct_index.
--                                 ANTI-CHEAT: no anon/authenticated
--                                 grant and no client SELECT policy at
--                                 all — only service_role (the API
--                                 routes) can read the keys, and the
--                                 routes strip them until reveal.
--   public.arena_live_answers   — one row per player per question
--                                 (unique room+user+question =
--                                 idempotent answers, no double score),
--                                 server-stamped answered_at.
--
-- WHO TOUCHES WHAT (grants are explicit — the 0054 lesson: Supabase no
-- longer auto-grants new tables, and a missing grant fails 42501 even
-- with perfect RLS):
--   - anon:          NOTHING. Live rooms need a signed-in account
--                    (same model as 0023 lobbies).
--   - authenticated: SELECT on rooms/players for rooms they are a
--                    member of (this is what Supabase Realtime
--                    postgres_changes checks), SELECT own answers.
--                    NO direct writes: every mutation goes through
--                    /api/arena-room/* with the service role after
--                    the route authenticates the caller, so scores,
--                    phases, and keys can never be client-written.
--                    Joining by code is handled API-side (the code is
--                    the invitation; there is no broad read policy).
--   - service_role:  ALL on all four tables (the API routes).
--
-- Membership checks in policies go through the SECURITY DEFINER helper
-- is_arena_live_member() — a policy on arena_live_players that queried
-- arena_live_players directly would recurse infinitely under RLS.
--
-- REALTIME: rooms + players are added to the supabase_realtime
-- publication idempotently; replica identity full so UPDATE events
-- carry the old row for client-side filtering. Questions/answers are
-- deliberately NOT published (keys + per-answer traffic stay server
-- side; clients resync via the versioned snapshot — F3).
--
-- No premade content: rows exist only from real hosts/joins/answers.
-- Safe to re-run (IF NOT EXISTS / DROP POLICY IF EXISTS / guarded
-- publication adds).

create table if not exists public.arena_live_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (char_length(code) = 6),
  host_id uuid not null references auth.users (id) on delete cascade,
  band text not null default 'group'
    check (band in ('solo', 'duo', 'group', 'classroom')),
  realm text not null default 'crystal-vault'
    check (realm in ('crystal-vault', 'dragons-keep', 'cyber-factory', 'magma-climb')),
  phase text not null default 'lobby'
    check (phase in ('lobby', 'countdown', 'question', 'reveal', 'leaderboard', 'finished')),
  question_index int not null default 0 check (question_index >= 0),
  question_count int not null check (question_count >= 10 and question_count <= 100),
  phase_started_at timestamptz,
  phase_ends_at timestamptz,
  settings jsonb not null default '{}'::jsonb,
  realm_state jsonb not null default '{}'::jsonb,
  -- Monotonic; bumped on every mutation. Optimistic-concurrency guard
  -- for phase transitions + sinceVersion delta snapshots (F3).
  version bigint not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.arena_live_players (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.arena_live_rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  display_name text not null default 'Anonymous'
    check (char_length(display_name) <= 40),
  score int not null default 0 check (score >= 0),
  streak int not null default 0 check (streak >= 0),
  correct_count int not null default 0 check (correct_count >= 0),
  answered_count int not null default 0 check (answered_count >= 0),
  realm jsonb not null default '{}'::jsonb,
  connected boolean not null default true,
  last_seen_at timestamptz not null default now(),
  joined_at timestamptz not null default now(),
  unique (room_id, user_id)
);

create table if not exists public.arena_live_questions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.arena_live_rooms (id) on delete cascade,
  idx int not null check (idx >= 0),
  prompt text not null check (char_length(prompt) <= 2000),
  choices jsonb not null,
  -- The answer key. Service-role only (see grants below): no client
  -- role can select this table, so the key cannot leak pre-reveal.
  correct_index int not null check (correct_index >= 0),
  explanation text check (explanation is null or char_length(explanation) <= 1000),
  unique (room_id, idx)
);

create table if not exists public.arena_live_answers (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.arena_live_rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  question_idx int not null check (question_idx >= 0),
  choice_index int not null check (choice_index >= 0),
  correct boolean not null,
  points int not null default 0 check (points >= 0),
  speed_ms int not null default 0 check (speed_ms >= 0),
  -- Server clock at receipt; scoring derives from this, never from a
  -- client-supplied timestamp.
  answered_at timestamptz not null default now(),
  unique (room_id, user_id, question_idx)
);

alter table public.arena_live_rooms enable row level security;
alter table public.arena_live_players enable row level security;
alter table public.arena_live_questions enable row level security;
alter table public.arena_live_answers enable row level security;

create index if not exists arena_live_rooms_code_idx
  on public.arena_live_rooms (code);
create index if not exists arena_live_players_room_idx
  on public.arena_live_players (room_id, joined_at);
create index if not exists arena_live_questions_room_idx
  on public.arena_live_questions (room_id, idx);
create index if not exists arena_live_answers_room_question_idx
  on public.arena_live_answers (room_id, question_idx);

-- Membership helper for RLS (SECURITY DEFINER so the players policy
-- does not recurse into itself). Returns only a boolean about the
-- CALLER's own membership — it cannot enumerate rooms or players.
create or replace function public.is_arena_live_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.arena_live_players p
    where p.room_id = p_room_id and p.user_id = auth.uid()
  );
$$;

revoke all on function public.is_arena_live_member(uuid) from public;
grant execute on function public.is_arena_live_member(uuid) to authenticated;
grant execute on function public.is_arena_live_member(uuid) to service_role;

-- Rooms: members read their room (Realtime postgres_changes uses this).
-- No insert/update/delete policies for authenticated — writes are
-- API/service-role only. Join-by-code never reads through RLS.
drop policy if exists "Members can read their arena live room"
  on public.arena_live_rooms;
create policy "Members can read their arena live room"
  on public.arena_live_rooms for select
  to authenticated
  using (public.is_arena_live_member(id));

-- Players: members read the roster of their room (names/scores are the
-- leaderboard; display names only, never emails).
drop policy if exists "Members can read arena live players"
  on public.arena_live_players;
create policy "Members can read arena live players"
  on public.arena_live_players for select
  to authenticated
  using (public.is_arena_live_member(room_id));

-- Questions: NO policy for anon/authenticated, by design. RLS enabled
-- with no permissive policy = no client access, even before grants.

-- Answers: a player may read only their OWN answers (their own
-- correctness after answering; never anyone else's picks).
drop policy if exists "Players can read their own arena live answers"
  on public.arena_live_answers;
create policy "Players can read their own arena live answers"
  on public.arena_live_answers for select
  to authenticated
  using (auth.uid() = user_id);

-- Grants (explicit; see header). Authenticated gets SELECT only, and
-- only where a policy above exists. Questions: service_role only.
grant select on public.arena_live_rooms to authenticated;
grant select on public.arena_live_players to authenticated;
grant select on public.arena_live_answers to authenticated;
grant select, insert, update, delete on public.arena_live_rooms to service_role;
grant select, insert, update, delete on public.arena_live_players to service_role;
grant select, insert, update, delete on public.arena_live_questions to service_role;
grant select, insert, update, delete on public.arena_live_answers to service_role;
-- anon: no grants on any arena_live table (signed-in only, like 0023).

-- Realtime: publish rooms + players (idempotent). Replica identity
-- full so UPDATE/DELETE events include the old row.
alter table public.arena_live_rooms replica identity full;
alter table public.arena_live_players replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'arena_live_rooms'
    ) then
      alter publication supabase_realtime add table public.arena_live_rooms;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'arena_live_players'
    ) then
      alter publication supabase_realtime add table public.arena_live_players;
    end if;
  end if;
end
$$;

-- Make PostgREST see the new tables immediately (PGRST205 stale
-- schema-cache shape, as in 0058).
notify pgrst, 'reload schema';
