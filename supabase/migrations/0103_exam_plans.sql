-- StudySMART Wave 80 — exam countdown auto plan (Dec 27 2026).
-- One row per student-entered test: subject/topic + test date +
-- explicitly-tapped done task ids. The day-by-day plan itself is
-- derived in lib/examCountdown.ts from test_date, so only the
-- student's own inputs are stored. RLS: own rows only.
-- Code is best-effort with a localStorage fallback until applied.

create table if not exists public.exam_plans (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  subject text not null check (char_length(subject) between 1 and 120),
  topic text not null check (char_length(topic) between 1 and 200),
  test_date date not null,
  done_task_ids jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists exam_plans_user_date_idx
  on public.exam_plans (user_id, test_date);

alter table public.exam_plans enable row level security;

drop policy if exists exam_plans_own_read on public.exam_plans;
create policy exam_plans_own_read on public.exam_plans
  for select using (auth.uid() = user_id);

drop policy if exists exam_plans_own_insert on public.exam_plans;
create policy exam_plans_own_insert on public.exam_plans
  for insert with check (auth.uid() = user_id);

drop policy if exists exam_plans_own_update on public.exam_plans;
create policy exam_plans_own_update on public.exam_plans
  for update using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists exam_plans_own_delete on public.exam_plans;
create policy exam_plans_own_delete on public.exam_plans
  for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.exam_plans to authenticated;

notify pgrst, 'reload schema';
