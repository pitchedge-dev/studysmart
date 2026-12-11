-- StudySMART — Leave a Review + "Praise for StudySMART" (Wave 38 Job B, Dec 11 2026).
-- Apply in the Supabase SQL editor after 0057. The parent applies
-- it live; nothing in this file is applied by the agent. Until it
-- is applied, /api/reviews answers needsMigration and every UI
-- surface shows an honest empty/not-ready state — no invented
-- reviews, no fake average.
--
-- WHAT THIS ADDS:
--   public.reviews             — one review per account (unique
--                                user_id: no duplicate spam). The
--                                role tag / byline / school columns
--                                are DERIVED server-side from the
--                                real account at submit time and
--                                stored as a snapshot, so the wall
--                                renders without joins and a later
--                                profile rename never rewrites
--                                history. status: 'published'
--                                (public-eligible), 'blocked'
--                                (safety filter — never public, the
--                                reviewer may edit + resend), or
--                                'hidden' (founder hid it in /admin
--                                — never public). pinned is the
--                                founder's curation override.
--   public.review_prompt_state — the once-per-account milestone
--                                popup state, so "shown once" /
--                                "Don't ask again" follows the
--                                account across devices (the client
--                                also keeps a per-account
--                                localStorage copy).
--
-- GRANTS (the 0054 lesson): Supabase no longer auto-grants new
-- tables, so every role that touches these tables is granted
-- explicitly — without the grant every call fails 42501 even with
-- perfect RLS policies. Who touches what:
--   - anon:          SELECT on reviews (the public praise wall is
--                    read signed-out; RLS below limits it to
--                    published rows, and the route only ever
--                    selects the public columns — never user_id).
--   - authenticated: SELECT + INSERT + UPDATE on reviews (submit /
--                    edit a blocked review, as yourself only — RLS),
--                    SELECT + INSERT + UPDATE on
--                    review_prompt_state (your own row only).
--   - service_role:  SELECT + INSERT + UPDATE on both (the founder
--                    admin route lists all statuses and pins/hides
--                    through the service-role client; the submit
--                    route reads the caller's profile/membership
--                    and writes the derived snapshot).
-- No DELETE grant anywhere: reviews are hidden, never deleted, so
-- the audit trail (including blocked attempts) survives.
-- No sequence grants: ids default to gen_random_uuid().
--
-- RLS still gates every row — a GRANT only lets the role reach the
-- table at all. Safe to re-run (IF NOT EXISTS / DROP POLICY IF EXISTS).

create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  rating int not null check (rating >= 1 and rating <= 5),
  comment text not null default '' check (char_length(comment) <= 600),
  status text not null default 'published'
    check (status in ('published', 'blocked', 'hidden')),
  block_reason text
    check (block_reason is null or block_reason in
      ('profanity', 'inappropriate', 'spam-link', 'contact-info', 'off-topic')),
  -- Derived snapshot (server-written; never client-supplied):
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

alter table public.reviews enable row level security;

create index if not exists reviews_status_created_idx
  on public.reviews (status, created_at desc);

-- The public praise wall: anyone may read PUBLISHED reviews. The
-- route selects only the public columns (never user_id); blocked
-- and hidden rows are invisible to anon/authenticated reads of
-- other people's reviews.
drop policy if exists "Anyone can read published reviews" on public.reviews;
create policy "Anyone can read published reviews"
  on public.reviews for select
  using (status = 'published' or auth.uid() = user_id);

-- A signed-in user may submit exactly their own review. The unique
-- user_id constraint is the one-per-account / anti-spam rule.
drop policy if exists "Users can submit their own review" on public.reviews;
create policy "Users can submit their own review"
  on public.reviews for insert
  to authenticated
  with check (auth.uid() = user_id);

-- A signed-in user may edit their own review (the blocked-review
-- resend path). The route re-derives the snapshot and re-runs the
-- safety filter on every write, and never lets a client write
-- status/pinned directly — those columns are only changed by the
-- service-role admin route. (RLS cannot restrict columns; the
-- route is the column gate, exactly like the feedback route.)
drop policy if exists "Users can edit their own review" on public.reviews;
create policy "Users can edit their own review"
  on public.reviews for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select on public.reviews to anon;
grant select, insert, update on public.reviews to authenticated;
grant select, insert, update on public.reviews to service_role;

create table if not exists public.review_prompt_state (
  user_id uuid primary key references auth.users (id) on delete cascade,
  shown_at timestamptz,
  dont_ask_again boolean not null default false,
  milestone text
    check (milestone is null or milestone in
      ('final-test', 'brain-dump', 'music-studio', 'teacher-first')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.review_prompt_state enable row level security;

drop policy if exists "Users can read their own review prompt state"
  on public.review_prompt_state;
create policy "Users can read their own review prompt state"
  on public.review_prompt_state for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can write their own review prompt state"
  on public.review_prompt_state;
create policy "Users can write their own review prompt state"
  on public.review_prompt_state for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own review prompt state"
  on public.review_prompt_state;
create policy "Users can update their own review prompt state"
  on public.review_prompt_state for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update on public.review_prompt_state to authenticated;
grant select, insert, update on public.review_prompt_state to service_role;

-- Make PostgREST see the new tables immediately (the PGRST205
-- stale-schema-cache shape lib/feedback.ts documents).
notify pgrst, 'reload schema';
