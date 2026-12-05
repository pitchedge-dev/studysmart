-- StudySMART — Outreach auto-email engine, campaign tables (Dec 5 2026).
-- Apply in the Supabase SQL editor after 0030. NOT applied live by the
-- agent — the parent applies it.
--
-- outreach_blocklist: do-not-contact entries — one row per email
-- address OR per domain (at least one must be set). The send route
-- refuses to email anything matching either, and the import route
-- refuses to add it in the first place.
--
-- outreach_templates: the 3 editable drip emails, persisted
-- server-side so the scheduled sender uses the founder's wording
-- (the old dashboard kept edits in page state only). step is the
-- primary key (1, 2, 3). Empty table = the repo defaults in
-- lib/outreach.ts apply; the dashboard says so when that is the case.
--
-- outreach_campaign_state: a single row (id = 1) holding the master
-- switch (running) and the daily cap. Start/Pause in the dashboard
-- flips `running`; the scheduled sender sends nothing while paused.
--
-- outreach_send_log: one row per send attempt that reached the mail
-- provider (or was queued for lack of one) — the audit trail behind
-- the dashboard's "Emails Sent" number and the dedup guard: a step is
-- never sent twice to the same school while a 'sent' row exists for
-- it, even if the tracker row is edited in between.
--
-- RLS is enabled with NO public policies on purpose (same as 0021):
-- outreach data is the founder's private pipeline. Access is via the
-- service-role key ONLY, from the /api/outreach/* server routes.
-- GRANTs are included (past bug, migrations 0012/0013).

create table if not exists public.outreach_blocklist (
  id uuid primary key default gen_random_uuid(),
  email text not null default '',
  domain text not null default '',
  reason text not null default '',
  created_at timestamptz not null default now(),
  check (email <> '' or domain <> '')
);
create index if not exists outreach_blocklist_email_lower_idx
  on public.outreach_blocklist (lower(email))
  where email <> '';
create index if not exists outreach_blocklist_domain_lower_idx
  on public.outreach_blocklist (lower(domain))
  where domain <> '';
alter table public.outreach_blocklist enable row level security;
grant select, insert, update, delete on public.outreach_blocklist to service_role;

create table if not exists public.outreach_templates (
  step int primary key check (step in (1, 2, 3)),
  subject text not null,
  body text not null,
  updated_at timestamptz not null default now()
);
alter table public.outreach_templates enable row level security;
grant select, insert, update, delete on public.outreach_templates to service_role;

create table if not exists public.outreach_campaign_state (
  id int primary key check (id = 1),
  running boolean not null default false,
  daily_cap int not null default 45 check (daily_cap >= 1 and daily_cap <= 50),
  started_at timestamptz,
  paused_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.outreach_campaign_state (id, running, daily_cap)
  values (1, false, 45)
  on conflict (id) do nothing;
alter table public.outreach_campaign_state enable row level security;
grant select, insert, update, delete on public.outreach_campaign_state to service_role;

create table if not exists public.outreach_send_log (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.outreach_schools (id) on delete cascade,
  step int not null check (step in (1, 2, 3)),
  message_id text,
  status text not null check (status in ('sent', 'failed', 'queued')),
  provider text not null default '',
  provider_response text not null default '',
  sent_at timestamptz not null default now()
);
create index if not exists outreach_send_log_school_step_idx
  on public.outreach_send_log (school_id, step);
create index if not exists outreach_send_log_sent_at_idx
  on public.outreach_send_log (sent_at);
alter table public.outreach_send_log enable row level security;
grant select, insert, update, delete on public.outreach_send_log to service_role;
