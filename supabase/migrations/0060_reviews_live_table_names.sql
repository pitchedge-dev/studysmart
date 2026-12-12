-- StudySMART — reconcile review table names with the live DB
-- (Wave 39 Job A, Dec 12 2026).
--
-- ROOT CAUSE of "Reviews aren't set up yet — nothing was saved"
-- on every submit after 0058 was applied live: the live tables
-- are public.study_reviews + public.review_popup_state, while
-- the Wave 38 code (and the repo copy of 0058_reviews.sql)
-- queried public.reviews + public.review_prompt_state. PostgREST
-- answered PGRST205 for a table that does not exist under that
-- name, and the route reported not-set-up. The code now queries
-- study_reviews / review_popup_state via the REVIEWS_TABLE /
-- REVIEW_POPUP_STATE_TABLE constants in lib/reviews.ts.
--
-- This migration makes EVERY environment match those names,
-- whichever shape it is in, and is safe to re-run:
--   1. Old names only (0058 applied from the repo file):
--      rename reviews -> study_reviews and
--      review_prompt_state -> review_popup_state. Policies,
--      grants, indexes, and rows move with the rename.
--   2. Live names only (the current production shape): no rename;
--      the grants/policies below are re-asserted idempotently.
--   3. Neither (0058 never applied): create both tables with the
--      exact 0058 columns/constraints under the live names.
--   4. BOTH names present: left untouched on purpose — merging
--      two review tables is a human decision; the code reads
--      study_reviews / review_popup_state.
-- Ends with a PostgREST schema reload so the API sees the tables
-- immediately (the PGRST205 stale-cache shape).
--
-- The parent applies this in the Supabase SQL editor; nothing in
-- this file is applied by the agent. No DELETE grant anywhere,
-- exactly as in 0058: reviews are hidden, never deleted.

-- 1. Rename old-name tables when the live name is still free.
do $$
begin
  if to_regclass('public.study_reviews') is null
     and to_regclass('public.reviews') is not null then
    alter table public.reviews rename to study_reviews;
  end if;
  if to_regclass('public.review_popup_state') is null
     and to_regclass('public.review_prompt_state') is not null then
    alter table public.review_prompt_state rename to review_popup_state;
  end if;
end $$;

-- 2/3. Create whichever table is still missing (exact 0058 shape,
-- live names). No-op when the table already exists.
create table if not exists public.study_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  rating int not null check (rating >= 1 and rating <= 5),
  comment text not null default '' check (char_length(comment) <= 600),
  status text not null default 'published'
    check (status in ('published', 'blocked', 'hidden')),
  block_reason text
    check (block_reason is null or block_reason in
      ('profanity', 'inappropriate', 'spam-link', 'contact-info', 'off-topic')),
  display_name text not null default 'Verified member',
  role_tag text not null default 'Student',
  role_group text not null default 'student'
    check (role_group in ('student', 'teacher', 'leader')),
  school_name text,
  milestone text
    check (milestone is null or milestone in
      ('final-test', 'brain-dump', 'music-studio', 'teacher-first')),
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.study_reviews enable row level security;

create index if not exists study_reviews_status_created_idx
  on public.study_reviews (status, created_at desc);

drop policy if exists "Anyone can read published reviews" on public.study_reviews;
create policy "Anyone can read published reviews"
  on public.study_reviews for select
  using (status = 'published' or auth.uid() = user_id);

drop policy if exists "Users can submit their own review" on public.study_reviews;
create policy "Users can submit their own review"
  on public.study_reviews for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can edit their own review" on public.study_reviews;
create policy "Users can edit their own review"
  on public.study_reviews for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select on public.study_reviews to anon;
grant select, insert, update on public.study_reviews to authenticated;
grant select, insert, update on public.study_reviews to service_role;

create table if not exists public.review_popup_state (
  user_id uuid primary key references auth.users (id) on delete cascade,
  shown_at timestamptz,
  dont_ask_again boolean not null default false,
  milestone text
    check (milestone is null or milestone in
      ('final-test', 'brain-dump', 'music-studio', 'teacher-first')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.review_popup_state enable row level security;

drop policy if exists "Users can read their own review prompt state"
  on public.review_popup_state;
create policy "Users can read their own review prompt state"
  on public.review_popup_state for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can write their own review prompt state"
  on public.review_popup_state;
create policy "Users can write their own review prompt state"
  on public.review_popup_state for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own review prompt state"
  on public.review_popup_state;
create policy "Users can update their own review prompt state"
  on public.review_popup_state for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update on public.review_popup_state to authenticated;
grant select, insert, update on public.review_popup_state to service_role;

-- Make PostgREST see the tables under their live names at once.
notify pgrst, 'reload schema';
