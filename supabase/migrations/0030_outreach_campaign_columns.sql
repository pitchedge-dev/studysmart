-- StudySMART — Outreach auto-email engine, campaign columns (Dec 5 2026).
-- Apply in the Supabase SQL editor after 0029. NOT applied live by the
-- agent — the parent applies it.
--
-- Extends outreach_schools (migration 0021) with the campaign columns
-- the founder's spec needs: city/state, contact name, role, local
-- time zone, region, the per-school VIP pilot code, and a
-- campaign_status that tracks the drip separately from the human
-- pipeline `status` (contacted / replied / pilot / live / declined).
-- Also the per-step sent timestamps, the thread message ID (steps 2–3
-- reply in the step-1 thread), reply/pilot/paid timestamps, and a
-- per-row do-not-contact flag (the blocklist table in 0031 is the
-- other half of that guard).
--
-- No data is invented: every new column defaults to empty / null, so
-- existing tracker rows keep exactly what the founder entered.
-- RLS: the table already has RLS enabled with no public policies
-- (0021) — founder access stays service-role only through the
-- /api/outreach/* server routes. GRANTs included (past bug: tables
-- without GRANTs fail with 42501).

alter table public.outreach_schools
  add column if not exists city text not null default '',
  add column if not exists state text not null default '',
  add column if not exists contact_name text not null default '',
  add column if not exists role text not null default ''
    check (role in ('Tech Director', 'Division Head', 'Department Chair', 'Music Chair', 'Other', '')),
  add column if not exists timezone text not null default 'EST'
    check (timezone in ('EST', 'CST', 'MST', 'PST')),
  add column if not exists region text not null default ''
    check (region in ('Massachusetts', 'West Coast', 'Northeast', 'South/Southwest', 'Midwest', '')),
  add column if not exists vip_code text not null default '',
  add column if not exists campaign_status text not null default 'queued'
    check (campaign_status in ('queued', 'email1_sent', 'day4_sent', 'day9_sent', 'replied', 'pilot_activated', 'paid')),
  add column if not exists thread_message_id text,
  add column if not exists step1_sent_at timestamptz,
  add column if not exists step2_sent_at timestamptz,
  add column if not exists step3_sent_at timestamptz,
  add column if not exists replied_at timestamptz,
  add column if not exists pilot_activated_at timestamptz,
  add column if not exists paid_at timestamptz,
  add column if not exists do_not_contact boolean not null default false;

create index if not exists outreach_schools_campaign_status_idx
  on public.outreach_schools (campaign_status);
create index if not exists outreach_schools_email_lower_idx
  on public.outreach_schools (lower(contact_email));
create unique index if not exists outreach_schools_vip_code_unique_idx
  on public.outreach_schools (vip_code)
  where vip_code <> '';
