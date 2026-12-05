-- StudySMART — Outreach 150-school contact import (Dec 5 2026).
-- Apply in the Supabase SQL editor after 0031. NOT applied live by
-- the agent — the parent applies it.
--
-- Why this migration exists (the Dec 5 150-school contact job):
-- 1. first_name + source_url: the bulk import now carries the
--    contact's first name (for the {{FirstName}} template tag) and
--    the directory page the email was found on (audit trail).
-- 2. campaign_status 'ready_template': contacts imported before
--    the founder pastes their demo email wait in this pre-send
--    state ("Ready (Waiting for Email Template)"). The 0030 check
--    did not include it, so the check is rebuilt with it.
-- 3. role is free text now: the import stores the contact's EXACT
--    published title ("Director of Academic Technology", "Upper
--    School Division Head", …). The 0030 check limited role to 5
--    dashboard quick-pick values, which would reject every real
--    title — so the check is dropped, not widened. App-level the
--    dashboard still offers the 5 quick-pick values; the parser
--    accepts any non-empty title.
-- 4. vip_code is NO LONGER unique per row: up to 3 contacts per
--    school legitimately share one school pilot code
--    (MENLO-VIP30 for all three Menlo contacts). The 0030 unique
--    index would reject the 2nd and 3rd contact of every school,
--    so it is replaced with a plain lookup index. Dedup stays
--    by email (the schools route refuses a duplicate address).
--
-- No data is invented: new columns default to empty, existing rows
-- keep exactly what the founder entered. RLS unchanged (service-role
-- only, no public policies).

alter table public.outreach_schools
  add column if not exists first_name text not null default '',
  add column if not exists source_url text not null default '';

-- Rebuild the campaign_status check with the new pre-send state.
alter table public.outreach_schools
  drop constraint if exists outreach_schools_campaign_status_check;
alter table public.outreach_schools
  add constraint outreach_schools_campaign_status_check
  check (campaign_status in ('ready_template', 'queued', 'email1_sent', 'day4_sent', 'day9_sent', 'replied', 'pilot_activated', 'paid'));

-- Role is the exact published title: drop the 5-value check.
alter table public.outreach_schools
  drop constraint if exists outreach_schools_role_check;

-- One pilot code per SCHOOL, not per contact: drop the unique index.
drop index if exists public.outreach_schools_vip_code_unique_idx;
create index if not exists outreach_schools_vip_code_idx
  on public.outreach_schools (vip_code);

create index if not exists outreach_schools_first_name_idx
  on public.outreach_schools (first_name);
