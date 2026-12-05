-- StudySMART — School Plan (Batch 2, Dec 4 2026).
-- Apply in the Supabase SQL editor after 0015. Idempotent-ish (create if
-- not exists / drop policy if exists); NOT applied live by the agent —
-- the parent applies it.
--
-- NO fake schools are seeded: a school only exists once a real School
-- Admin registers it (name + email domain) or redeems a real VIP pilot
-- code. Domain detection matches ONLY rows in this table.
--
-- GRANTs are included on every table (past bug, migrations 0012/0013:
-- tables without GRANTs fail every app read/write with 42501).
-- RLS helpers are SECURITY DEFINER so policies can test membership
-- without recursing into the membership table's own policies.

-- ---------------------------------------------------------------------------
-- schools — one row per registered school.
-- ---------------------------------------------------------------------------
create table if not exists public.schools (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  domain text not null unique,
  founding_locked boolean not null default false,
  subscription_status text not null default 'pilot'
    check (subscription_status in ('pilot', 'active', 'past_due', 'cancelled')),
  pilot_redeemed_at timestamptz,
  pilot_redeemed_by uuid references auth.users (id) on delete set null,
  master_schedule_feed_url text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- school_memberships — who belongs to a school, and in what role.
-- role: school_admin (seats, domains, VIP codes, teacher approval),
-- teacher (tracker, tasks, AI material, Staff Lounge), student.
-- status: a teacher account starts 'pending' until a School Admin
-- approves it; students are 'approved' on domain sign-in.
-- ---------------------------------------------------------------------------
create table if not exists public.school_memberships (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'student'
    check (role in ('school_admin', 'teacher', 'student')),
  status text not null default 'approved'
    check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  unique (school_id, user_id)
);

-- ---------------------------------------------------------------------------
-- school_schedule_periods — parsed periods from a CSV/ICS import, a
-- schedule-feed URL, or manual entry. source_type says which, honestly.
-- ---------------------------------------------------------------------------
create table if not exists public.school_schedule_periods (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  period text not null default '',
  class_name text not null,
  start_time text not null default '',
  end_time text not null default '',
  days text not null default '',
  room text not null default '',
  teacher text not null default '',
  source_type text not null default 'manual'
    check (source_type in ('csv', 'ics', 'feed', 'manual')),
  source_ref text not null default '',
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- school_tasks — assigned work from teachers: guide/task + due date.
-- hint_only: the tutor gives hints only, never the answer, on this task.
-- ---------------------------------------------------------------------------
create table if not exists public.school_tasks (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  created_by uuid not null references auth.users (id) on delete cascade,
  title text not null,
  description text not null default '',
  class_name text not null default '',
  due_date date,
  hint_only boolean not null default false,
  guide_id uuid references public.study_guides (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.school_task_progress (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.school_tasks (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'not_started'
    check (status in ('not_started', 'in_progress', 'done')),
  flagged_for_teacher boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (task_id, user_id)
);

-- ---------------------------------------------------------------------------
-- school_feedback — teacher inline comments + emoji reactions on a
-- student's assigned work. school_questions — "Ask My Teacher" 1-on-1
-- Q&A from any question; answer is null until the teacher replies.
-- ---------------------------------------------------------------------------
create table if not exists public.school_feedback (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.school_tasks (id) on delete cascade,
  student_id uuid not null references auth.users (id) on delete cascade,
  teacher_id uuid not null references auth.users (id) on delete cascade,
  comment text not null,
  emoji text,
  created_at timestamptz not null default now()
);

create table if not exists public.school_questions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  task_id uuid references public.school_tasks (id) on delete set null,
  student_id uuid not null references auth.users (id) on delete cascade,
  teacher_id uuid references auth.users (id) on delete set null,
  question text not null,
  answer text,
  answered_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- school_vip_codes — pre-generated pilot codes (e.g. MENLO-VIP30).
-- redeemed_at is set on REDEMPTION, never on generation: the 30-day
-- countdown starts on redemption day (lib/school.ts pilotDaysRemaining).
-- ---------------------------------------------------------------------------
create table if not exists public.school_vip_codes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  code text not null unique,
  generated_by uuid references auth.users (id) on delete set null,
  redeemed_at timestamptz,
  redeemed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Staff Lounge — teacher-to-teacher collaboration: department threads,
-- messages, and 1-click kit sharing (shared_kit holds a task/guide id
-- the sender chose to share — never auto-shared content).
-- ---------------------------------------------------------------------------
create table if not exists public.school_staff_threads (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  department text not null default 'General',
  title text not null,
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.school_staff_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.school_staff_threads (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null,
  shared_task_id uuid references public.school_tasks (id) on delete set null,
  shared_guide_id uuid references public.study_guides (id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- school_study_squads — school Study Squads (classmate-filtered groups).
-- ---------------------------------------------------------------------------
create table if not exists public.school_study_squads (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  name text not null,
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.school_squad_members (
  id uuid primary key default gen_random_uuid(),
  squad_id uuid not null references public.school_study_squads (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (squad_id, user_id)
);

-- ---------------------------------------------------------------------------
-- RLS helpers (SECURITY DEFINER, caller-only answers, no recursion).
-- ---------------------------------------------------------------------------
create or replace function public.is_school_member(p_school_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.school_memberships
    where school_id = p_school_id and user_id = auth.uid()
      and status = 'approved'
  );
$$;

create or replace function public.is_school_staff(p_school_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.school_memberships
    where school_id = p_school_id and user_id = auth.uid()
      and status = 'approved' and role in ('teacher', 'school_admin')
  );
$$;

create or replace function public.is_school_admin(p_school_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.school_memberships
    where school_id = p_school_id and user_id = auth.uid()
      and status = 'approved' and role = 'school_admin'
  );
$$;

alter table public.schools enable row level security;
alter table public.school_memberships enable row level security;
alter table public.school_schedule_periods enable row level security;
alter table public.school_tasks enable row level security;
alter table public.school_task_progress enable row level security;
alter table public.school_feedback enable row level security;
alter table public.school_questions enable row level security;
alter table public.school_vip_codes enable row level security;
alter table public.school_staff_threads enable row level security;
alter table public.school_staff_messages enable row level security;
alter table public.school_study_squads enable row level security;
alter table public.school_squad_members enable row level security;

-- schools: anyone signed in can read the registry (domain detection needs
-- it); only an approved member of that school can update it, and only a
-- school_admin can change subscription/pilot fields — enforced in app
-- code; the RLS floor is "member can update", never a stranger.
drop policy if exists "Signed-in users can read schools" on public.schools;
create policy "Signed-in users can read schools"
  on public.schools for select using (auth.uid() is not null);
drop policy if exists "School members can update their school" on public.schools;
create policy "School members can update their school"
  on public.schools for update using (public.is_school_member(schools.id));
drop policy if exists "Signed-in users can register a school" on public.schools;
create policy "Signed-in users can register a school"
  on public.schools for insert with check (auth.uid() is not null);

-- memberships: members see their school's roster; the school_admin
-- approves/rejects; a user can insert their own row ONLY as a student
-- (approved at once) or a teacher (pending approval). NOBODY can grant
-- themselves school_admin by inserting a row: that role comes only
-- from creating the school (created_by) or from an existing admin
-- promoting a member via the update policy below.
drop policy if exists "Members can view their school roster" on public.school_memberships;
create policy "Members can view their school roster"
  on public.school_memberships for select
  using (public.is_school_member(school_memberships.school_id) or auth.uid() = user_id);
drop policy if exists "Users can request school membership" on public.school_memberships;
create policy "Users can request school membership"
  on public.school_memberships for insert
  with check (
    auth.uid() = user_id
    and (
      (role = 'student' and status = 'approved')
      or (role = 'teacher' and status = 'pending')
      or (role = 'school_admin' and exists (
        select 1 from public.schools s
        where s.id = school_memberships.school_id and s.created_by = auth.uid()
      ))
    )
  );
drop policy if exists "School admins manage memberships" on public.school_memberships;
create policy "School admins manage memberships"
  on public.school_memberships for update
  using (public.is_school_admin(school_memberships.school_id));
drop policy if exists "School admins remove memberships" on public.school_memberships;
create policy "School admins remove memberships"
  on public.school_memberships for delete
  using (public.is_school_admin(school_memberships.school_id) or auth.uid() = user_id);

-- schedule periods: members read; staff write.
drop policy if exists "Members read schedule" on public.school_schedule_periods;
create policy "Members read schedule"
  on public.school_schedule_periods for select
  using (public.is_school_member(school_schedule_periods.school_id));
drop policy if exists "Staff write schedule" on public.school_schedule_periods;
create policy "Staff write schedule"
  on public.school_schedule_periods for all
  using (public.is_school_staff(school_schedule_periods.school_id))
  with check (public.is_school_staff(school_schedule_periods.school_id));

-- tasks: members read; staff create/update/delete their school's tasks.
drop policy if exists "Members read tasks" on public.school_tasks;
create policy "Members read tasks"
  on public.school_tasks for select
  using (public.is_school_member(school_tasks.school_id));
drop policy if exists "Staff manage tasks" on public.school_tasks;
create policy "Staff manage tasks"
  on public.school_tasks for all
  using (public.is_school_staff(school_tasks.school_id))
  with check (public.is_school_staff(school_tasks.school_id) and auth.uid() = created_by);

-- task progress: the student owns their row; staff of the school read it.
drop policy if exists "Students manage own task progress" on public.school_task_progress;
create policy "Students manage own task progress"
  on public.school_task_progress for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Staff read task progress" on public.school_task_progress;
create policy "Staff read task progress"
  on public.school_task_progress for select
  using (exists (
    select 1 from public.school_tasks t
    where t.id = school_task_progress.task_id
      and public.is_school_staff(t.school_id)
  ));

-- feedback: the student and the teacher on the row read it; staff write.
drop policy if exists "Student and teacher read feedback" on public.school_feedback;
create policy "Student and teacher read feedback"
  on public.school_feedback for select
  using (auth.uid() = student_id or auth.uid() = teacher_id);
drop policy if exists "Staff write feedback" on public.school_feedback;
create policy "Staff write feedback"
  on public.school_feedback for insert
  with check (auth.uid() = teacher_id and exists (
    select 1 from public.school_tasks t
    where t.id = school_feedback.task_id and public.is_school_staff(t.school_id)
  ));

-- questions: the asker and school staff read; the student asks; staff answer.
drop policy if exists "Asker and staff read questions" on public.school_questions;
create policy "Asker and staff read questions"
  on public.school_questions for select
  using (auth.uid() = student_id or public.is_school_staff(school_questions.school_id));
drop policy if exists "Students ask teachers" on public.school_questions;
create policy "Students ask teachers"
  on public.school_questions for insert
  with check (auth.uid() = student_id and public.is_school_member(school_questions.school_id));
drop policy if exists "Staff answer questions" on public.school_questions;
create policy "Staff answer questions"
  on public.school_questions for update
  using (public.is_school_staff(school_questions.school_id));

-- VIP codes: school admins manage; any signed-in user can read a code
-- row only to redeem it (redemption checks the code value in app code).
drop policy if exists "Admins manage VIP codes" on public.school_vip_codes;
create policy "Admins manage VIP codes"
  on public.school_vip_codes for all
  using (public.is_school_admin(school_vip_codes.school_id))
  with check (public.is_school_admin(school_vip_codes.school_id));
drop policy if exists "Signed-in users can read VIP codes to redeem" on public.school_vip_codes;
create policy "Signed-in users can read VIP codes to redeem"
  on public.school_vip_codes for select using (auth.uid() is not null);

-- Staff Lounge: staff only, both threads and messages.
drop policy if exists "Staff read lounge threads" on public.school_staff_threads;
create policy "Staff read lounge threads"
  on public.school_staff_threads for select
  using (public.is_school_staff(school_staff_threads.school_id));
drop policy if exists "Staff write lounge threads" on public.school_staff_threads;
create policy "Staff write lounge threads"
  on public.school_staff_threads for all
  using (public.is_school_staff(school_staff_threads.school_id) and auth.uid() = created_by)
  with check (public.is_school_staff(school_staff_threads.school_id) and auth.uid() = created_by);
drop policy if exists "Staff read lounge messages" on public.school_staff_messages;
create policy "Staff read lounge messages"
  on public.school_staff_messages for select
  using (exists (
    select 1 from public.school_staff_threads th
    where th.id = school_staff_messages.thread_id
      and public.is_school_staff(th.school_id)
  ));
drop policy if exists "Staff write lounge messages" on public.school_staff_messages;
create policy "Staff write lounge messages"
  on public.school_staff_messages for insert
  with check (auth.uid() = user_id and exists (
    select 1 from public.school_staff_threads th
    where th.id = school_staff_messages.thread_id
      and public.is_school_staff(th.school_id)
  ));

-- Squads: school members read; members join/leave; creator manages.
drop policy if exists "Members read squads" on public.school_study_squads;
create policy "Members read squads"
  on public.school_study_squads for select
  using (public.is_school_member(school_study_squads.school_id));
drop policy if exists "Members create squads" on public.school_study_squads;
create policy "Members create squads"
  on public.school_study_squads for insert
  with check (auth.uid() = created_by and public.is_school_member(school_study_squads.school_id));
drop policy if exists "Squad members manage membership" on public.school_squad_members;
create policy "Squad members manage membership"
  on public.school_squad_members for all
  using (auth.uid() = user_id or exists (
    select 1 from public.school_study_squads sq
    where sq.id = school_squad_members.squad_id
      and public.is_school_member(sq.school_id)
  ))
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Teacher visibility into real student activity (needed by the /school-
-- admin tracker, section b). study_activity and guide_errors are
-- user-only by their own RLS today, so a teacher would see nothing.
-- This policy lets approved school STAFF (teacher / school_admin) read
-- the activity/error rows of students in the SAME school — and nobody
-- else. Students still cannot see each other's rows.
-- ---------------------------------------------------------------------------
create or replace function public.shares_school_with_staff(p_user_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.school_memberships m1
    join public.school_memberships m2 on m1.school_id = m2.school_id
    where m1.user_id = auth.uid() and m2.user_id = p_user_id
      and m1.status = 'approved' and m2.status = 'approved'
      and m1.role in ('teacher', 'school_admin')
  );
$$;

drop policy if exists "School staff read members' study activity" on public.study_activity;
create policy "School staff read members' study activity"
  on public.study_activity for select
  using (public.shares_school_with_staff(study_activity.user_id));
drop policy if exists "School staff read members' guide errors" on public.guide_errors;
create policy "School staff read members' guide errors"
  on public.guide_errors for select
  using (public.shares_school_with_staff(guide_errors.user_id));

-- ---------------------------------------------------------------------------
-- GRANTs — every table, or the app fails with 42501 (see 0014).
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on public.schools to authenticated;
grant select on public.schools to anon;
grant select, insert, update, delete on public.school_memberships to authenticated;
grant select, insert, update, delete on public.school_schedule_periods to authenticated;
grant select, insert, update, delete on public.school_tasks to authenticated;
grant select, insert, update, delete on public.school_task_progress to authenticated;
grant select, insert, update, delete on public.school_feedback to authenticated;
grant select, insert, update, delete on public.school_questions to authenticated;
grant select, insert, update, delete on public.school_vip_codes to authenticated;
grant select, insert, update, delete on public.school_staff_threads to authenticated;
grant select, insert, update, delete on public.school_staff_messages to authenticated;
grant select, insert, update, delete on public.school_study_squads to authenticated;
grant select, insert, update, delete on public.school_squad_members to authenticated;
