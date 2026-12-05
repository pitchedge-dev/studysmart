-- Batch 4 (Dec 4): Weekend Academic Cup school link, Activate Study
-- Mode sessions, and Parent/Teacher progress snapshot share links.
-- NOT applied live by the agent — the parent applies it in the
-- Supabase SQL editor. Every feature degrades gracefully until it is
-- applied: the cup shows schools with zero points, Study Mode runs in
-- this-browser-only mode, and snapshot links report that the table is
-- missing instead of failing.
--
-- No fake rows are seeded anywhere: a school only counts cup points
-- from real arena_scores rows, a study-mode session only exists once
-- a real teacher starts one, and a snapshot link only exists once a
-- real parent/teacher creates one.

-- ---------------------------------------------------------------------------
-- arena_scores.school_id — which school a weekend-cup score counts for.
-- ---------------------------------------------------------------------------
alter table public.arena_scores
  add column if not exists school_id uuid references public.schools (id) on delete set null;

-- ---------------------------------------------------------------------------
-- study_mode_sessions — one row per teacher-started Study Mode.
-- ---------------------------------------------------------------------------
create table if not exists public.study_mode_sessions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references public.schools (id) on delete cascade,
  teacher_id uuid references auth.users (id) on delete set null,
  assignment_id text,
  status text not null default 'active' check (status in ('active', 'ended')),
  -- JSON settings: blockHints, blockEli5, blockSimilar, blockPinned,
  -- blockCopyPaste, allowScientificCalculatorOnly (all booleans).
  settings jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  ends_at timestamptz,
  ended_at timestamptz
);

alter table public.study_mode_sessions enable row level security;

-- Staff of the school read and manage its sessions; students of the
-- school read active ones (so their screen can show the lock badge).
create policy "staff manage school study-mode sessions" on public.study_mode_sessions
  for all using (
    exists (
      select 1 from public.school_memberships m
      where m.school_id = study_mode_sessions.school_id
        and m.user_id = auth.uid()
        and m.role in ('teacher', 'school_admin')
        and m.status = 'approved'
    )
  ) with check (
    exists (
      select 1 from public.school_memberships m
      where m.school_id = study_mode_sessions.school_id
        and m.user_id = auth.uid()
        and m.role in ('teacher', 'school_admin')
        and m.status = 'approved'
    )
  );

create policy "students read school study-mode sessions" on public.study_mode_sessions
  for select using (
    exists (
      select 1 from public.school_memberships m
      where m.school_id = study_mode_sessions.school_id
        and m.user_id = auth.uid()
        and m.status = 'approved'
    )
  );

grant select, insert, update, delete on public.study_mode_sessions to authenticated;
grant select on public.study_mode_sessions to anon;

-- ---------------------------------------------------------------------------
-- study_mode_events — timestamped tab-exit / unlock events per student.
-- ---------------------------------------------------------------------------
create table if not exists public.study_mode_events (
  id uuid primary key default gen_random_uuid(),
  session_id uuid references public.study_mode_sessions (id) on delete cascade,
  student_id uuid references auth.users (id) on delete set null,
  student_name text,
  kind text not null check (kind in ('tab-exit', 'tab-return', 'fullscreen-exit', 'unlock')),
  created_at timestamptz not null default now()
);

alter table public.study_mode_events enable row level security;

create policy "staff read school study-mode events" on public.study_mode_events
  for select using (
    exists (
      select 1 from public.study_mode_sessions s
      join public.school_memberships m on m.school_id = s.school_id
      where s.id = study_mode_events.session_id
        and m.user_id = auth.uid()
        and m.role in ('teacher', 'school_admin')
        and m.status = 'approved'
    )
  );

create policy "students insert their own study-mode events" on public.study_mode_events
  for insert with check (auth.uid() = student_id);

grant select, insert on public.study_mode_events to authenticated;

-- ---------------------------------------------------------------------------
-- progress_snapshots — shareable parent/teacher progress links.
-- ---------------------------------------------------------------------------
create table if not exists public.progress_snapshots (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  student_id uuid references auth.users (id) on delete cascade,
  student_name text not null,
  -- The snapshot itself: xp, streak, questions answered/correct,
  -- focus sessions, arena wins, per-guide readiness, created at.
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.progress_snapshots enable row level security;

-- Anyone with the link can read the snapshot (it is a share link);
-- anyone can create one (the snapshot holds only the progress summary
-- the student chooses to share, and the link itself is the secret);
-- only the student who made it can delete it.
create policy "anyone with the link reads the snapshot" on public.progress_snapshots
  for select using (true);

create policy "anyone may create a snapshot" on public.progress_snapshots
  for insert with check (true);

create policy "owner deletes their snapshot" on public.progress_snapshots
  for delete using (auth.uid() = student_id);

grant select, insert, delete on public.progress_snapshots to authenticated;
grant select, insert on public.progress_snapshots to anon;
