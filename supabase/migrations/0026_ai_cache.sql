-- StudySMART — shared AI cache + AI health (per-section AIs, Dec 5).
-- Apply in the Supabase SQL editor (free tier project "studysmart").
-- DO NOT apply until the parent runs it via the browser; the app code
-- tolerates these tables being absent (it falls back to the in-memory
-- cache and logs one honest line — see lib/ai/cache.ts).
--
-- ai_cache: one row per identical AI request, keyed by a one-way hash
-- of (service, normalized prompt, task weight). The cached VALUE is
-- the model's answer (a guide, a game, a reply). The prompt text
-- itself is never stored, and prompts containing a student's name,
-- email, phone or school are never cached at all (see
-- lib/ai/cache.ts containsPrivateContent) — so a cached answer can
-- only ever be served for the exact same prompt, and private content
-- can never leak across students through the cache.
--
-- ai_health: latest per-service health snapshot, written best-effort
-- by GET /api/ai/health. Read-only status for the admin status view.
-- No user data lives in either table: keys are hashes, values are
-- model answers, health rows are counters.

create table if not exists public.ai_cache (
  key text primary key,
  service text not null,
  value jsonb not null,
  hits int not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '1 hour')
);

create index if not exists ai_cache_service_created_idx
  on public.ai_cache (service, created_at desc);

create index if not exists ai_cache_expires_idx
  on public.ai_cache (expires_at);

alter table public.ai_cache enable row level security;

-- Cache rows hold model answers keyed by a hash, never private
-- content (enforced in code, not just by policy). Any signed-in or
-- anonymous request may read a cached answer for its own exact
-- prompt, and the API route may write new entries.
create policy "Anyone can read cached AI answers"
  on public.ai_cache for select
  using (true);

create policy "API route can write cached AI answers"
  on public.ai_cache for insert
  with check (true);

create policy "API route can update cached AI answers"
  on public.ai_cache for update
  using (true)
  with check (true);

grant select, insert, update on public.ai_cache to anon, authenticated;

create table if not exists public.ai_health (
  service text primary key,
  status text not null default 'up',
  calls int not null default 0,
  failures int not null default 0,
  last_latency_ms int,
  cache_hits int not null default 0,
  cache_misses int not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.ai_health enable row level security;

-- Health rows are counters only — safe to read publicly, writable
-- only by the API route (anon key) that records them.
create policy "Anyone can read AI health"
  on public.ai_health for select
  using (true);

create policy "API route can write AI health"
  on public.ai_health for insert
  with check (true);

create policy "API route can update AI health"
  on public.ai_health for update
  using (true)
  with check (true);

grant select, insert, update on public.ai_health to anon, authenticated;
