-- StudySMART — repair pass for profiles, friendships, feedback (0013).
-- Apply in the Supabase SQL editor. Safe to re-run.
--
-- WHY THIS EXISTS (live defects proven 2026-11-29):
--   1. Friend search finds nobody: every username search returns "No
--      account found", even for accounts that signed up fine. The
--      profiles table is readable only through its SELECT policy, and a
--      live database whose policies drifted from the repo files (for
--      example a table recreated in the Table Editor, which enables RLS
--      with NO policies) silently returns zero rows instead of erroring.
--      Re-asserting the policies from 0001/0002/0012 fixes that no
--      matter how the drift happened — and is a no-op when the live
--      policies already match.
--   2. Feedback still fails after 0012: GET /api/feedback returns HTTP
--      500 "Could not load suggestions." even though the feedback table
--      exists. The most likely cause is PostgREST's schema cache not
--      knowing about the table yet (error PGRST205, "Could not find the
--      table ... in the schema cache") — the API returns that instead
--      of rows until the cache reloads. The NOTIFY at the end of this
--      file forces the reload immediately.
--
-- Every statement is idempotent (DROP POLICY IF EXISTS / ADD COLUMN IF
-- NOT EXISTS), so re-running this migration is safe. The defensive
-- ADD COLUMNs only fire if the live table predates a column — they add
-- plain nullable columns, so they can never fail on a non-empty table.

-- ---------------------------------------------------------------------------
-- profiles (0001): anyone may read usernames/display names — that is how
-- friending and Browse author names work. Owners create/update only
-- their own row.
-- ---------------------------------------------------------------------------
drop policy if exists "Anyone can view profiles" on public.profiles;
create policy "Anyone can view profiles"
  on public.profiles for select using (true);

drop policy if exists "Users can create their own profile" on public.profiles;
create policy "Users can create their own profile"
  on public.profiles for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles for update
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- friendships (0002): only the two people involved can see a friendship;
-- only the requester can send one; only the addressee can accept it.
-- ---------------------------------------------------------------------------
drop policy if exists "Involved users can view friendships" on public.friendships;
create policy "Involved users can view friendships"
  on public.friendships for select
  using (auth.uid() = requester_id or auth.uid() = addressee_id);

drop policy if exists "Users can send friend requests" on public.friendships;
create policy "Users can send friend requests"
  on public.friendships for insert
  with check (auth.uid() = requester_id);

drop policy if exists "Addressee can accept requests" on public.friendships;
create policy "Addressee can accept requests"
  on public.friendships for update
  using (auth.uid() = addressee_id);

drop policy if exists "Involved users can delete friendships" on public.friendships;
create policy "Involved users can delete friendships"
  on public.friendships for delete
  using (auth.uid() = requester_id or auth.uid() = addressee_id);

-- ---------------------------------------------------------------------------
-- feedback (0012): anyone may send feedback and read the public queue.
-- No update/delete policy on purpose — statuses change in the SQL
-- editor only, triage verdicts go through set_feedback_triage().
-- ---------------------------------------------------------------------------
drop policy if exists "Anyone can send feedback" on public.feedback;
create policy "Anyone can send feedback"
  on public.feedback for insert
  with check (user_id is null or user_id = auth.uid());

drop policy if exists "Anyone can read feedback" on public.feedback;
create policy "Anyone can read feedback"
  on public.feedback for select
  using (true);

-- Defensive: every 0012 column, added only if the live table predates
-- it. Plain nullable columns (status keeps its 'pending' default, since
-- the API route never sends a status) — these can never fail on a
-- non-empty table.
alter table public.feedback add column if not exists user_id uuid;
alter table public.feedback add column if not exists rating integer;
alter table public.feedback add column if not exists text text;
alter table public.feedback add column if not exists topic text;
alter table public.feedback add column if not exists status text default 'pending';
alter table public.feedback add column if not exists triage_verdict text;
alter table public.feedback add column if not exists triage_reasoning text;
alter table public.feedback add column if not exists triage_implementation text;
alter table public.feedback add column if not exists triage_serious boolean;
alter table public.feedback add column if not exists triage_fits_purpose boolean;
alter table public.feedback add column if not exists triaged_at timestamptz;
alter table public.feedback add column if not exists created_at timestamptz default now();

-- ---------------------------------------------------------------------------
-- Force PostgREST to reload its schema cache NOW, so the feedback table
-- (0012) and any repaired policy is visible to the API immediately
-- instead of whenever the cache happens to refresh.
-- ---------------------------------------------------------------------------
notify pgrst, 'reload schema';
