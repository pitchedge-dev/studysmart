-- StudySMART — Battle Arena lobbies (migration 0023).
-- Apply in the Supabase SQL editor after 0020.
--
-- A lobby is a waiting room for a multiplayer Arena game: the host
-- creates one, gets a 6-character join code (made by the app, from
-- unambiguous characters — see lib/multiplayer.ts), and friends join
-- with the code or by scanning the host's QR code. The game itself
-- is still generated and played per device; the lobby only records
-- who is in the room. Live score sync across devices is NOT built
-- yet — the app says so in the lobby panel instead of pretending.
--
-- SECURITY, stated honestly: a 6-character join code is NOT a
-- secret. Anyone who guesses (or is given) a code can read that
-- lobby and join it, and the policies below allow exactly that —
-- lobbies are rooms, not private data. What the policies DO enforce
-- is identity: every write checks auth.uid(), so nobody can host a
-- lobby as someone else, join as someone else, or rewrite another
-- player's score. Lobby rows carry only display names (never an
-- email). There are no public policies and no service-role key in
-- this app; if a future admin tool needs to list all lobbies it
-- must use its own authenticated path, not an open policy here.
--
-- No premade content: every row is created by a real host or join.
-- Nothing here seeds, backfills, or invents a lobby or a player.

create table if not exists public.arena_lobbies (
  id uuid primary key default gen_random_uuid(),
  join_code text not null unique check (char_length(join_code) = 6),
  host_id uuid not null references auth.users (id) on delete cascade,
  game jsonb,
  status text not null default 'waiting'
    check (status in ('waiting', 'playing', 'finished', 'closed')),
  created_at timestamptz not null default now()
);

alter table public.arena_lobbies enable row level security;

-- Any signed-in user can read a lobby (they need the code to find
-- it, and the code is the invitation — see the note above).
create policy "Signed-in users can read arena lobbies"
  on public.arena_lobbies for select
  using (auth.uid() is not null);

-- Only the signed-in host can create a lobby as themselves.
create policy "Users host only their own arena lobbies"
  on public.arena_lobbies for insert
  with check (auth.uid() = host_id);

-- Only the host can change their lobby's status.
create policy "Hosts update only their own arena lobbies"
  on public.arena_lobbies for update
  using (auth.uid() = host_id)
  with check (auth.uid() = host_id);

create table if not exists public.arena_lobby_players (
  id uuid primary key default gen_random_uuid(),
  lobby_id uuid not null references public.arena_lobbies (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  display_name text not null default 'Anonymous',
  score int not null default 0 check (score >= 0),
  joined_at timestamptz not null default now(),
  unique (lobby_id, user_id)
);

alter table public.arena_lobby_players enable row level security;

-- Any signed-in user can read the player list of a lobby (that is
-- what "who is in the room" means — the names are display names).
create policy "Signed-in users can read arena lobby players"
  on public.arena_lobby_players for select
  using (auth.uid() is not null);

-- A player joins only as themselves.
create policy "Users join lobbies only as themselves"
  on public.arena_lobby_players for insert
  with check (auth.uid() = user_id);

-- A player updates only their own row (their score).
create policy "Players update only their own lobby row"
  on public.arena_lobby_players for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- A player leaves only by deleting their own row; the host may also
-- remove a player from their own lobby.
create policy "Players leave their own lobby row"
  on public.arena_lobby_players for delete
  using (
    auth.uid() = user_id
    or exists (
      select 1 from public.arena_lobbies l
      where l.id = lobby_id and l.host_id = auth.uid()
    )
  );

create index if not exists arena_lobbies_join_code_idx
  on public.arena_lobbies (join_code);
create index if not exists arena_lobby_players_lobby_idx
  on public.arena_lobby_players (lobby_id, joined_at);

grant select, insert, update, delete on public.arena_lobbies to authenticated;
grant select, insert, update, delete on public.arena_lobby_players to authenticated;
-- Signed-out users cannot host or join a lobby (they need an account
-- to be identified in the room); local single-device play is
-- unaffected and needs no lobby at all.
