-- StudySMART — Wave 46: viral marketing engine queue + trend scans
-- (Dec 12 2026). FILE ONLY: the parent applies this live, after
-- 0076. Nothing here is applied by the agent.
--
-- marketing_queue: one ready-to-post row per calendar slot
-- (lib/marketingEngine.ts WEEKLY_CALENDAR; 8 rows/week — Sunday
-- 6:30 PM EST carries formats A and D). Rows are prepared by the
-- Sunday-night marketing-engine run and sit at
-- 'ready-for-approval' until the founder approves the exact
-- wording/video in /admin/marketing. Nothing auto-posts: there
-- are no posting integrations, 'posted' is recorded by hand.
-- trend_notes starts empty and is only filled from a real trend
-- scan — never invented.
--
-- marketing_trend_scans: one row per Sunday-night live trend
-- research run (TikTok/Reels/Shorts StudyTok/EdTech/Student
-- Founder/TeacherTok hooks, pacing, audio). findings is the raw
-- structured result; summary is the human-readable digest shown
-- in /admin/marketing.
--
-- Founder-only data: RLS enabled with NO anon/authenticated
-- policies (service-role only, reached through the passcode-gated
-- /api/admin/marketing route). Explicit GRANTs to service_role
-- (0054/42501 lesson: new public tables get no auto-grants) and
-- explicit revokes from anon/authenticated so the tables are
-- unreachable from the browser even if a policy is added later
-- by mistake. Idempotent: IF NOT EXISTS + DROP POLICY IF EXISTS.
-- Re-runnable.

create table if not exists public.marketing_queue (
  id uuid primary key default gen_random_uuid(),
  week_key text not null
    check (week_key ~ '^[0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3])$'),
  day text not null
    check (day in ('Monday', 'Tuesday', 'Wednesday', 'Thursday',
                   'Friday', 'Saturday', 'Sunday')),
  scheduled_time_est text not null,
  audience_format text not null
    check (audience_format in ('A', 'B', 'C', 'D', 'E')),
  series text not null,
  title text not null,
  script text not null default '',
  caption text not null default '',
  hashtags text not null default '',
  video_url text,
  status text not null default 'ready-for-approval'
    check (status in ('ready-for-approval', 'approved',
                      'posted', 'rejected')),
  trend_notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- One row per slot per week: re-running the Sunday fill for the
  -- same week can never duplicate the queue.
  unique (week_key, day, audience_format)
);

create index if not exists marketing_queue_week_idx
  on public.marketing_queue (week_key, created_at);
create index if not exists marketing_queue_status_idx
  on public.marketing_queue (status, week_key);

create table if not exists public.marketing_trend_scans (
  id uuid primary key default gen_random_uuid(),
  week_key text not null
    check (week_key ~ '^[0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3])$'),
  findings jsonb not null default '{}'::jsonb,
  summary text,
  created_at timestamptz not null default now()
);

create index if not exists marketing_trend_scans_week_idx
  on public.marketing_trend_scans (week_key, created_at desc);

-- RLS on, service-role only: no policies for anon/authenticated.
alter table public.marketing_queue enable row level security;
alter table public.marketing_trend_scans enable row level security;

drop policy if exists "Marketing queue is service-role only"
  on public.marketing_queue;
drop policy if exists "Marketing trend scans are service-role only"
  on public.marketing_trend_scans;

revoke all on public.marketing_queue from anon, authenticated;
revoke all on public.marketing_trend_scans from anon, authenticated;

grant select, insert, update, delete
  on public.marketing_queue, public.marketing_trend_scans
  to service_role;

notify pgrst, 'reload schema';
