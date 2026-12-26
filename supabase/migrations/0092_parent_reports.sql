-- Wave 65 — Parent weekly report draft queue (Dec 26 2026).
-- The Sunday summary is rendered to email HTML/text and queued here
-- as a DRAFT. Sending is OFF until a sender email exists (Aarav will
-- name the from-address after buying the domain email); a future
-- Sunday worker drains status='queued' rows and marks them sent.
-- No row here is ever emailed by the app today.
create table if not exists public.parent_report_queue (
  id uuid primary key default gen_random_uuid(),
  parent_user_id uuid not null references auth.users (id) on delete cascade,
  child_user_id uuid not null references auth.users (id) on delete cascade,
  parent_email text,
  week_start date not null,
  week_end date not null,
  subject text not null,
  html text not null,
  text_body text not null,
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'failed')),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index if not exists parent_report_queue_status_idx
  on public.parent_report_queue (status, created_at);
create index if not exists parent_report_queue_parent_idx
  on public.parent_report_queue (parent_user_id, week_start);

alter table public.parent_report_queue enable row level security;

-- Parents may read their own queued reports; writes happen only via
-- the service-role API route after family-membership validation.
drop policy if exists "Parents read own queued reports"
  on public.parent_report_queue;
create policy "Parents read own queued reports"
  on public.parent_report_queue for select
  using (auth.uid() = parent_user_id);

grant select on public.parent_report_queue to authenticated;
