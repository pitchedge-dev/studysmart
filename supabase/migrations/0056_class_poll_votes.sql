-- StudySMART — shared Class Confessions poll votes (Wave 34 Job E, Dec 10 2026).
-- Apply in the Supabase SQL editor after 0055. The parent applies
-- it live; nothing in this file is applied by the agent.
--
-- WHY THIS EXISTS: the Confessions poll kept votes in localStorage
-- only, so a "class" poll never aggregated across the class — every
-- device showed only its own votes and the teacher's period view
-- could never see what the class actually voted. One anonymous row
-- per vote fixes that: GET /api/class-poll counts rows per topic,
-- POST inserts one row.
--
-- ANONYMITY: no user_id column at all — no name and no user id is
-- ever stored with a vote, exactly as the poll promises. The price
-- is that the server cannot enforce one-vote-per-student: the UI
-- enforces it per device (votedFor in localStorage), and a
-- determined voter could vote twice from two devices. That trade is
-- deliberate — a class poll that tracked who voted what would break
-- the anonymity the feature is built on.
--
-- GRANTS (the 0054 lesson): Supabase no longer auto-grants new
-- tables, so the table is granted explicitly to anon +
-- authenticated — the route reads + writes through the ANON client,
-- and without these grants every call fails 42501 even with perfect
-- RLS policies. RLS still gates every row: a GRANT only lets the
-- role reach the table at all.
--
-- No update or delete policy: votes are append-only. A teacher who
-- needs a poll cleared deletes its rows in the SQL editor.
-- Safe to re-run (IF NOT EXISTS / DROP POLICY IF EXISTS).

create table if not exists public.class_poll_votes (
  id uuid primary key default gen_random_uuid(),
  period text not null check (char_length(period) >= 1 and char_length(period) <= 200),
  topic text not null check (char_length(topic) >= 1 and char_length(topic) <= 200),
  created_at timestamptz not null default now()
);

alter table public.class_poll_votes enable row level security;

create index if not exists class_poll_votes_period_idx
  on public.class_poll_votes (period);

-- Anyone (signed in or not) can cast an anonymous vote: the poll
-- runs in class, and a student who has not signed in yet can still
-- vote from the projected page.
drop policy if exists "Anyone can cast an anonymous poll vote" on public.class_poll_votes;
create policy "Anyone can cast an anonymous poll vote"
  on public.class_poll_votes for insert
  with check (true);

-- Anyone can read the counts — the poll shows live totals to the
-- whole class. Only period + topic are ever selected, so nothing
-- identifying is exposed (and nothing identifying is stored).
drop policy if exists "Anyone can read poll votes" on public.class_poll_votes;
create policy "Anyone can read poll votes"
  on public.class_poll_votes for select
  using (true);

grant select, insert on public.class_poll_votes to anon, authenticated;
