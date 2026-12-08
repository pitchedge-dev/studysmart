-- StudySMART — Daily AI Health Check runs + repair queue (Wave 15 Job 3, Dec 7 2026).
-- Apply in the Supabase SQL editor after 0048. The parent applies
-- it live; nothing in this file is applied by the agent.
--
-- ai_health_check_runs: one row per health-check run (daily cron or
--   manual from /admin/ai-lab).
--   id / started_at / finished_at / duration_ms / triggered_by
--     ('manual' | 'cron' | 'preview') / services_checked /
--     services_passed (all applicable gates green) / ready_count
--     (Ready-to-Publish locks open) / load_gate (the shared
--     5,000-student verdict, jsonb) / partial (true when the run
--     deadline cut the run short — some services pending, not failed)
-- ai_health_check_results: one row per service per run.
--   run_id / service / service_name / ready_to_publish /
--   gates (jsonb: the 5 gate results with scores + measured numbers) /
--   alerts (jsonb array of human-readable failure lines) / checked_at
-- ai_repair_queue: the QUEUED repair mechanism. One open row per
--   (service, gate) while it is failing. This is NOT a training run:
--   there are no custom models yet, so a queue entry means "a human
--   (or a future staging pipeline) needs to look at this service".
--   A later passing run resolves the row (status 'resolved').
--   status: 'queued' → 'resolved' (no 'in_progress' writer yet).
--
-- No user data lives in any of these tables: service ids, gate
-- scores, latencies and failure lines only. Reads are open (the
-- founder gate lives at the API route, like ai_health in 0026);
-- writes go through the API route's anon client, like ai_health.
--
-- The unique index on ai_repair_queue (service, gate, status) is
-- what the endpoint's upsert uses (onConflict service,gate,status,
-- ignoreDuplicates) so re-running a check while an entry is open
-- never duplicates it, while a resolved row never blocks a fresh
-- queued row for the same service+gate later.

create table if not exists public.ai_health_check_runs (
  id uuid primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz not null default now(),
  duration_ms int not null default 0,
  triggered_by text not null default 'manual'
    check (triggered_by in ('manual', 'cron', 'preview')),
  services_checked int not null default 0,
  services_passed int not null default 0,
  ready_count int not null default 0,
  load_gate jsonb not null default '{}'::jsonb,
  partial boolean not null default false
);

create index if not exists ai_health_check_runs_started_idx
  on public.ai_health_check_runs (started_at desc);

create table if not exists public.ai_health_check_results (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.ai_health_check_runs (id) on delete cascade,
  service text not null,
  service_name text not null,
  ready_to_publish boolean not null default false,
  gates jsonb not null default '[]'::jsonb,
  alerts jsonb not null default '[]'::jsonb,
  checked_at timestamptz not null default now(),
  unique (run_id, service)
);

create index if not exists ai_health_check_results_run_idx
  on public.ai_health_check_results (run_id);

create index if not exists ai_health_check_results_service_idx
  on public.ai_health_check_results (service, checked_at desc);

create table if not exists public.ai_repair_queue (
  id uuid primary key default gen_random_uuid(),
  service text not null,
  gate text not null,
  reason text not null default '',
  status text not null default 'queued'
    check (status in ('queued', 'in_progress', 'resolved')),
  run_id uuid references public.ai_health_check_runs (id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (service, gate, status)
);

create index if not exists ai_repair_queue_open_idx
  on public.ai_repair_queue (status, created_at)
  where status = 'queued';

alter table public.ai_health_check_runs enable row level security;
alter table public.ai_health_check_results enable row level security;
alter table public.ai_repair_queue enable row level security;

-- Health rows are counters/scores only — safe to read, writable
-- only by the API route (anon key) that records them. Same pattern
-- as ai_health (migration 0026). The founder gate lives at
-- /api/ai/health-check, not in RLS.
create policy "Anyone can read health-check runs"
  on public.ai_health_check_runs for select
  using (true);

create policy "API route can write health-check runs"
  on public.ai_health_check_runs for insert
  with check (true);

create policy "Anyone can read health-check results"
  on public.ai_health_check_results for select
  using (true);

create policy "API route can write health-check results"
  on public.ai_health_check_results for insert
  with check (true);

create policy "Anyone can read the repair queue"
  on public.ai_repair_queue for select
  using (true);

create policy "API route can write the repair queue"
  on public.ai_repair_queue for insert
  with check (true);

create policy "API route can update the repair queue"
  on public.ai_repair_queue for update
  using (true)
  with check (true);

grant select, insert on public.ai_health_check_runs to anon, authenticated;
grant select, insert on public.ai_health_check_results to anon, authenticated;
grant select, insert, update on public.ai_repair_queue to anon, authenticated;
