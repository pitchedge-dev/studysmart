-- Batch 3 (Dec 4): Silent Help / tab-switch alerts for the teacher dashboard.
-- NOT applied live yet (like migration 0016) — the /api/silent-help route
-- reports { needsMigration: true } until this is applied, instead of failing.
create table if not exists public.silent_help_alerts (
  id uuid primary key default gen_random_uuid(),
  student_name text not null,
  problem text not null,
  step text,
  class_name text,
  school_id uuid references public.schools (id) on delete set null,
  kind text not null default 'silent-help' check (kind in ('silent-help', 'tab-switch')),
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);

-- Teachers/admins of the school read their school's alerts; students
-- insert their own (anon insert for the student button, which posts
-- without a signed-in teacher session). RLS mirrors the school-plan
-- pattern in migration 0016: keep it permissive-but-scoped — alerts
-- contain a student's name and problem, so reads are restricted to
-- staff of that school, while inserts are open to the anon role so
-- the student button works signed-out too.
alter table public.silent_help_alerts enable row level security;

create policy "staff read school alerts" on public.silent_help_alerts
  for select using (
    school_id is null or exists (
      select 1 from public.school_memberships m
      where m.school_id = silent_help_alerts.school_id
        and m.user_id = auth.uid()
        and m.role in ('teacher', 'school_admin')
        and m.status = 'active'
    )
  );

create policy "anyone may insert an alert" on public.silent_help_alerts
  for insert with check (true);

create policy "staff resolve school alerts" on public.silent_help_alerts
  for update using (
    school_id is null or exists (
      select 1 from public.school_memberships m
      where m.school_id = silent_help_alerts.school_id
        and m.user_id = auth.uid()
        and m.role in ('teacher', 'school_admin')
        and m.status = 'active'
    )
  ) with check (true);
