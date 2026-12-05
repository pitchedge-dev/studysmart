-- StudySMART — Teacher-readable student metrics (Dec 5 2026, gap-closure job 3).
-- Apply in the Supabase SQL editor after 0023. NOT applied live by the
-- agent — the parent applies it.
--
-- student_metrics: the scores the teacher tracker needs that today live
-- only on the student's device (Music Studio /100, Teach-Back /10,
-- Brain Dump accuracy, Pomodoro minutes, Tab-Lock streaks). One row per
-- (student, metric) holding the LATEST synced value — the student's
-- device upserts it whenever it has a real measured value (see
-- syncMyMetricsToSupabase in lib/schoolSupabase.ts); nothing is ever
-- written here by the teacher, and no value is guessed. A metric with
-- no row (or a row older than the tracker window) shows as
-- "not measured" in the portal, never as 0.
--
-- Metric names (see STUDENT_METRIC_IDS in lib/schoolSupabase.ts):
--   music_overall        Music Studio overall score, 0–100
--   teach_back           Teach-Back score, 0–10 (no client store yet —
--                        rows appear only once a Teach-Back score store
--                        exists; until then the column stays empty)
--   brain_dump_accuracy  Brain Dump accuracy, 0–100 (no accuracy is
--                        measured anywhere yet — same, empty for now)
--   pomodoro_minutes     Focus minutes in the last 7 days (25 per
--                        completed focus session, from the student's
--                        activity store)
--   tab_lock_streak      Consecutive tab-locked focus sessions (no
--                        client store yet — empty for now)
--
-- RLS mirrors the study_activity pattern (migration 0016): the student
-- themself manages their own rows; approved school staff (teacher /
-- school_admin) in the SAME school can read them via
-- shares_school_with_staff; students cannot see each other's rows.

create table if not exists public.student_metrics (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references auth.users (id) on delete cascade,
  metric text not null,
  value numeric not null,
  recorded_at timestamptz not null default now(),
  unique (student_id, metric)
);

create index if not exists student_metrics_student_id_idx
  on public.student_metrics (student_id);

alter table public.student_metrics enable row level security;

drop policy if exists "Students manage their own metrics" on public.student_metrics;
create policy "Students manage their own metrics"
  on public.student_metrics for all
  using (auth.uid() = student_id)
  with check (auth.uid() = student_id);

drop policy if exists "School staff read members' metrics" on public.student_metrics;
create policy "School staff read members' metrics"
  on public.student_metrics for select
  using (public.shares_school_with_staff(student_metrics.student_id));

grant select, insert, update, delete on public.student_metrics to authenticated;
