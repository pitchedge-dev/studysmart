-- StudySMART — Founder outreach tracker (Dec 5 2026, gap-closure job 1).
-- Apply in the Supabase SQL editor after 0020. NOT applied live by the
-- agent — the parent applies it.
--
-- outreach_schools: the founder's school pipeline — one row per school
-- being contacted about a pilot. NO fake schools are seeded: a row
-- exists only once the founder adds it in /admin/outreach (or imports
-- it from a real CSV). status is the pipeline stage; drip_step is the
-- NEXT drip email to send (0 = nothing sent yet, 3 = drip finished);
-- next_send_at is when that next step becomes due.
--
-- RLS is enabled with NO public policies on purpose: outreach data is
-- the founder's private pipeline, and the anon key must never be able
-- to read or write it. Founder access is via the service-role key
-- ONLY, from the /api/outreach/* server routes (guarded by the
-- OUTREACH_PASSCODE cookie). Do not add an anon/authenticated policy
-- here without a founder decision — that would publish the pipeline.
--
-- GRANTs are included (past bug, migrations 0012/0013: tables without
-- GRANTs fail every app read/write with 42501). The service-role key
-- bypasses RLS anyway; the grant keeps the table usable if a
-- founder-scoped policy is ever added deliberately.

create table if not exists public.outreach_schools (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact_email text not null,
  domain text not null default '',
  status text not null default 'contacted'
    check (status in ('contacted', 'replied', 'pilot', 'live', 'declined')),
  notes text not null default '',
  drip_step int not null default 0
    check (drip_step >= 0 and drip_step <= 3),
  next_send_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists outreach_schools_status_idx
  on public.outreach_schools (status);
create index if not exists outreach_schools_next_send_at_idx
  on public.outreach_schools (next_send_at)
  where drip_step < 3;

alter table public.outreach_schools enable row level security;

-- No policies: founder access is service-role only (see header).
-- (Deliberately no GRANT to anon; authenticated gets none either, so
-- even a signed-in user cannot reach this table through the anon key.)

grant select, insert, update, delete on public.outreach_schools to service_role;
