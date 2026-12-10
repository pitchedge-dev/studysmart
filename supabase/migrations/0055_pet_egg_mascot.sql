-- StudySMART — Study Mascot egg/pet state + pet-death email outbox
-- (Wave 34 Job A, Dec 10 2026).
-- Apply in the Supabase SQL editor. The parent applies it live;
-- nothing in this file is applied by the agent.
--
-- WHY: the egg was never a stored entity — it was a tier derived
-- from XP (lib/mascot.ts), with accessories and Streak Shields in a
-- shared browser localStorage bucket (lib/shopStore.ts) that had no
-- account identity, no death rule, and no names. The freeze never
-- worked because the streak walk never consulted the shields.
-- These tables give the one egg per account a durable home:
--
-- study_mascots: ONE row per account (user_id is the primary key —
-- the database itself enforces "exactly one egg per account").
--   egg_id is the egg's stable identity; accessories, shields,
--   shielded dates and names all attach to it. hatched / hatched_at
--   record the 1-day-streak hatch. last_active_date drives the
--   3-day-inactivity death (died_at / pet_died_at). death_email_status
--   tracks the pet-death email ('none' until a pet dies, then
--   'pending' / 'sent' / 'failed').
--   RLS: the owner (authenticated, user_id = auth.uid()) can read
--   and write ONLY their own row; nobody else can. The service-role
--   client bypasses RLS for the pet-death route.
--
-- pet_death_emails: the durable outbox for pet-death emails, the
--   same pattern as message_email_forwards (migration 0052). One row
--   per (recipient, died_at) — the unique constraint IS the
--   idempotency guarantee, so a double trigger records once and
--   sends once. status: 'pending' (recorded, not sent yet — mail
--   unconfigured, or the recipient's email could not be resolved)
--   → 'sent' (provider_message_id + sent_at set) or 'failed'
--   (provider refused; error holds the reason). attempts counts send
--   attempts; a later retry can pick up 'pending'/'failed' rows.
--   Nothing is ever silently dropped. Server-only: RLS is enabled
--   with NO policies for anon/authenticated, so no browser client
--   can read or write it; the service-role client is the only writer.
--
-- GRANTS (Wave 33 lesson — migration 0054): a genuine service key
-- bypasses RLS but STILL needs a table GRANT, and Supabase no longer
-- auto-grants new public tables, so both tables are granted here
-- explicitly. Without these grants the pet-death route would 42501
-- exactly like /api/messages/forward did on Dec 10.
--
-- DEGRADATION: localStorage is the source of truth (lib/petEggStore.ts);
-- when this migration is not applied yet the Supabase sync silently
-- no-ops and the pet-death route returns { ok:false, needsMigration:true }
-- (42P01 on the outbox insert) — the death is still recorded locally,
-- nothing is claimed emailed.

create table if not exists public.study_mascots (
  user_id uuid primary key references auth.users (id) on delete cascade,
  egg_id text not null,
  egg_name text,
  pet_name text,
  hatched boolean not null default false,
  hatched_at date,
  accessory_ids text[] not null default '{}',
  shields_owned int not null default 0,
  shielded_dates date[] not null default '{}',
  last_active_date date,
  died_at date,
  pet_died_at date,
  death_email_status text not null default 'none'
    check (death_email_status in ('none', 'pending', 'sent', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.study_mascots enable row level security;

drop policy if exists study_mascots_owner_read on public.study_mascots;
create policy study_mascots_owner_read on public.study_mascots
  for select to authenticated using (user_id = auth.uid());

drop policy if exists study_mascots_owner_write on public.study_mascots;
create policy study_mascots_owner_write on public.study_mascots
  for all to authenticated using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.study_mascots to authenticated, service_role;

create table if not exists public.pet_death_emails (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users (id) on delete cascade,
  pet_name text not null default '',
  egg_name text not null default '',
  died_at date not null,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'failed')),
  provider_message_id text,
  error text,
  attempts int not null default 0,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  constraint pet_death_emails_recipient_died_key
    unique (recipient_id, died_at)
);

create index if not exists pet_death_emails_recipient_idx
  on public.pet_death_emails (recipient_id, created_at);

create index if not exists pet_death_emails_status_idx
  on public.pet_death_emails (status, created_at);

-- Server-only: RLS on, NO policies for anon/authenticated. The
-- service-role client bypasses RLS and is the only reader/writer.
alter table public.pet_death_emails enable row level security;

grant select, insert, update on public.pet_death_emails to service_role;
