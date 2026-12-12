-- StudySMART — Outreach launch prep (Wave 43 Job U, Dec 12 2026).
-- Apply in the Supabase SQL editor before the Jan 12 2027 launch.
-- NOT applied live by the agent — the parent/owner applies it.
--
-- 1. Bounce / unsubscribe suppression: campaign_status gains
--    'bounced' and 'unsubscribed' (terminal, like 'replied'), and a
--    dedicated outreach_suppressions table records every suppressed
--    address with its reason, so a bounced/unsubscribed address is
--    never resent even if its tracker row is edited or re-imported.
--    The drip route checks this table (plus the existing blocklist
--    and do_not_contact flag) before every send.
-- 2. Idempotency ledger: a partial unique index on
--    outreach_send_log (school_id, step) WHERE status = 'sent'
--    makes a duplicate 'sent' row for one contact-step impossible
--    at the database level — the code-level dedupe in
--    lib/outreachLaunch.ts is the twin, this is the backstop.
--    NOTE: if duplicate 'sent' rows already exist (they should not;
--    nothing has sent), creating this index will fail loudly rather
--    than silently deleting audit history — resolve by hand.
--
-- RLS enabled with NO public policies (same as 0021/0031):
-- service-role access only, from the /api/outreach/* routes.
-- GRANTs included (past bug, migrations 0012/0013).

alter table public.outreach_schools
  drop constraint if exists outreach_schools_campaign_status_check;
alter table public.outreach_schools
  add constraint outreach_schools_campaign_status_check
  check (campaign_status in ('ready_template', 'queued', 'email1_sent', 'day4_sent', 'day9_sent', 'replied', 'pilot_activated', 'paid', 'bounced', 'unsubscribed'));

create table if not exists public.outreach_suppressions (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  reason text not null check (reason in ('bounce', 'unsubscribe', 'blocklist', 'do-not-contact')),
  detail text not null default '',
  created_at timestamptz not null default now()
);
create unique index if not exists outreach_suppressions_email_lower_idx
  on public.outreach_suppressions (lower(email));
alter table public.outreach_suppressions enable row level security;
grant select, insert, update, delete on public.outreach_suppressions to service_role;

create unique index if not exists outreach_send_log_sent_once_idx
  on public.outreach_send_log (school_id, step)
  where status = 'sent';
