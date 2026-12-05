-- StudySMART — Live Classroom Pulse exit tickets (Batch 4, B5).
-- Apply in the Supabase SQL editor after 0018. Idempotent-ish
-- (create if not exists / drop policy if exists); NOT applied live
-- by the agent — the parent applies it.
--
-- exit_tickets: a teacher's 1-question, 60-second exit ticket for the
-- final minutes of class. Students answer from their Study Hub
-- ("From Your Teachers" panel). Responses are real student answers —
-- nothing is seeded or invented.
--
-- GRANTs are included on every table (past bug, migrations 0012/0013:
-- tables without GRANTs fail every app read/write with 42501).

-- ---------------------------------------------------------------------------
-- exit_tickets
-- ---------------------------------------------------------------------------
create table if not exists public.exit_tickets (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  teacher_id uuid references auth.users (id) on delete set null,
  question text not null,
  correct_answer text not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

-- ---------------------------------------------------------------------------
-- exit_ticket_responses — one row per student answer.
-- correct is computed client-side by exact (case-insensitive, trimmed)
-- text match against the teacher's expected answer, and labelled as
-- such in the UI — it is a text match, not a judgement of understanding.
-- ---------------------------------------------------------------------------
create table if not exists public.exit_ticket_responses (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.exit_tickets (id) on delete cascade,
  student_id uuid references auth.users (id) on delete set null,
  student_name text not null default '',
  answer text not null,
  correct boolean not null default false,
  seconds_taken integer not null default 0,
  answered_at timestamptz not null default now(),
  unique (ticket_id, student_id)
);

alter table public.exit_tickets enable row level security;
alter table public.exit_ticket_responses enable row level security;

-- Questions are meant for students: the /api/exit-tickets route
-- strips correct_answer before returning them, so the answer key
-- never reaches a student client. The teacher page reads tickets
-- directly (teachers need the key to grade).
drop policy if exists "Signed-in users can read exit tickets" on public.exit_tickets;
create policy "Anyone can read exit ticket questions"
  on public.exit_tickets for select to authenticated, anon using (true);

drop policy if exists "Signed-in users can create exit tickets" on public.exit_tickets;
create policy "Signed-in users can create exit tickets"
  on public.exit_tickets for insert to authenticated with check (true);

drop policy if exists "Signed-in users can close exit tickets" on public.exit_tickets;
create policy "Signed-in users can close exit tickets"
  on public.exit_tickets for update to authenticated using (true) with check (true);

drop policy if exists "Signed-in users can read exit ticket responses" on public.exit_ticket_responses;
create policy "Signed-in users can read exit ticket responses"
  on public.exit_ticket_responses for select to authenticated using (true);

-- Responses are inserted server-side by /api/exit-tickets, which
-- computes `correct` from the teacher's expected answer.
drop policy if exists "Server can submit exit ticket responses" on public.exit_ticket_responses;
create policy "Server can submit exit ticket responses"
  on public.exit_ticket_responses for insert to authenticated, anon with check (true);

grant select, insert, update on public.exit_tickets to authenticated, anon;
grant select, insert on public.exit_ticket_responses to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Calculator permission on assigned tasks (Batch 4, B7.4).
-- Full Graphing + Scientific / Scientific Only / No Calculator — set in
-- the assignment/test creator, enforced on assigned quizzes and
-- Final Tests (via ?calculator= on the test link). Defaults to full.
-- ---------------------------------------------------------------------------
alter table public.school_tasks
  add column if not exists calculator_permission text not null default 'full'
  check (calculator_permission in ('full', 'scientific', 'none'));
