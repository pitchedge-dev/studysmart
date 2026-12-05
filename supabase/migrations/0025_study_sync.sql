-- StudySMART — Study Buddy server sync + Snap-to-Solve persistence
-- (Dec 5 2026, gap-closure job 3). Apply in the Supabase SQL editor
-- after 0024. NOT applied live by the agent — the parent applies it.
--
-- study_buddy_pacts: the shared row behind a Study Buddy pact code.
-- Two friends use the same 6-character code; each device upserts its
-- own member entry ({name, doneDates}) into `members`, so either side
-- can see the other's check-ins without the manual "they told me"
-- confirmation. The code itself is the shared secret (same honesty
-- model as the local-only pact: anyone with the code can join it).
-- Until this migration is applied, the pact widget keeps working
-- local-only and says so.
--
-- snap_mistakes: mistakes Snap-to-Solve detected from a photo of
-- graded work, persisted so Wrong Answer Autopsy can see them across
-- sessions (localStorage alone dies with the device). One row per
-- detected mistake; `mistake` is the AI's best-effort reading of what
-- went wrong (labelled AI-assisted everywhere it is shown).
--
-- RLS: pact rows are readable by any signed-in user who knows the
-- code (joining needs the read before any membership exists) and
-- updatable by any signed-in user (both pact members share the row);
-- snap_mistakes rows are managed by the student themself and readable
-- by approved school staff in the same school (mirrors study_activity,
-- migration 0016) so a teacher can see them too.

create table if not exists public.study_buddy_pacts (
  id uuid primary key default gen_random_uuid(),
  pact_code text not null unique,
  goal text not null default '',
  goal_kind text not null default 'flashcards',
  goal_count int not null default 15,
  members jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.study_buddy_pacts enable row level security;

drop policy if exists "Signed-in users read pacts by code" on public.study_buddy_pacts;
create policy "Signed-in users read pacts by code"
  on public.study_buddy_pacts for select using (auth.uid() is not null);

drop policy if exists "Signed-in users create pacts" on public.study_buddy_pacts;
create policy "Signed-in users create pacts"
  on public.study_buddy_pacts for insert with check (auth.uid() is not null);

drop policy if exists "Signed-in users update shared pacts" on public.study_buddy_pacts;
create policy "Signed-in users update shared pacts"
  on public.study_buddy_pacts for update using (auth.uid() is not null);

grant select, insert, update on public.study_buddy_pacts to authenticated;

create table if not exists public.snap_mistakes (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references auth.users (id) on delete cascade,
  topic text,
  question_ref text not null default '',
  mistake text not null default '',
  misconception text not null default '',
  confidence text not null default 'low',
  detected_at timestamptz not null default now()
);

create index if not exists snap_mistakes_student_id_idx
  on public.snap_mistakes (student_id);

alter table public.snap_mistakes enable row level security;

drop policy if exists "Students manage their own snap mistakes" on public.snap_mistakes;
create policy "Students manage their own snap mistakes"
  on public.snap_mistakes for all
  using (auth.uid() = student_id)
  with check (auth.uid() = student_id);

drop policy if exists "School staff read members' snap mistakes" on public.snap_mistakes;
create policy "School staff read members' snap mistakes"
  on public.snap_mistakes for select
  using (public.shares_school_with_staff(snap_mistakes.student_id));

grant select, insert, update, delete on public.snap_mistakes to authenticated;
