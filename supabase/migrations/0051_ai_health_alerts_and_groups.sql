-- StudySMART — Daily AI Health Check: per-section groups, durable alerts,
-- repair-pass outcomes (Wave 24 Job B, Dec 9 2026).
-- Apply in the Supabase SQL editor after 0050. The parent applies
-- it live; nothing in this file is applied by the agent.
--
-- ai_health_check_runs.groups (jsonb): the 8 per-section, per-gate
--   summaries for the run (lib/ai/groups.ts summarizeGroups) — the
--   section view /admin/ai-lab renders. Written by a separate
--   best-effort update in lib/ai/healthCheck.ts, so a deployment
--   where this migration is not applied yet still keeps the run
--   row; the lab recomputes groups from the per-service rows when
--   the column is absent.
-- ai_health_check_results.repair_pass (jsonb): the automated repair
--   pass outcome for that service ({ attempted, passed, detail }) —
--   also a separate best-effort update, same reason.
-- ai_repair_queue.attempts / last_attempt_at: how many times the
--   automated repair pass has re-probed a still-failing gate.
-- ai_health_alerts: one durable open row per failed gate per run,
--   so the founder sees the alert in /admin/ai-lab even after a
--   later run replaces the latest-run view. severity 'critical'
--   for anti-cheat (a leaked answer reaches students), 'warning'
--   otherwise. status: 'open' → 'acknowledged' (founder action,
--   no writer yet) → 'resolved' (a later passing run resolves it).
--
-- No user data lives in any of these tables: service ids, group
-- ids, gate scores, latencies and failure lines only. Reads are
-- open (the founder gate lives at the API route, like ai_health
-- in 0026); writes go through the API route's anon client.
--
-- HONESTY: there is no model-retraining table here on purpose.
-- The "custom section AIs" are dedicated services and
-- orchestration around hosted providers, not freshly trained
-- neural networks — there is no model to retrain, so no retraining
-- state is stored, queued, or implied.

alter table public.ai_health_check_runs
  add column if not exists groups jsonb not null default '[]'::jsonb;

alter table public.ai_health_check_results
  add column if not exists repair_pass jsonb;

alter table public.ai_repair_queue
  add column if not exists attempts int not null default 0,
  add column if not exists last_attempt_at timestamptz;

create table if not exists public.ai_health_alerts (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references public.ai_health_check_runs (id) on delete set null,
  service text not null,
  group_id text,
  gate text not null,
  message text not null default '',
  severity text not null default 'warning'
    check (severity in ('warning', 'critical')),
  status text not null default 'open'
    check (status in ('open', 'acknowledged', 'resolved')),
  created_at timestamptz not null default now(),
  acknowledged_at timestamptz
);

create index if not exists ai_health_alerts_open_idx
  on public.ai_health_alerts (status, created_at)
  where status = 'open';

create index if not exists ai_health_alerts_service_idx
  on public.ai_health_alerts (service, created_at desc);

alter table public.ai_health_alerts enable row level security;

create policy "Anyone can read health alerts"
  on public.ai_health_alerts for select
  using (true);

create policy "API route can write health alerts"
  on public.ai_health_alerts for insert
  with check (true);

create policy "API route can update health alerts"
  on public.ai_health_alerts for update
  using (true)
  with check (true);

grant select, insert, update on public.ai_health_alerts to anon, authenticated;
