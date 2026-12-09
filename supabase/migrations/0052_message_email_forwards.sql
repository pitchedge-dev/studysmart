-- StudySMART — Message-to-email forwarding outbox (Wave 28 Job A, Dec 9 2026).
-- Apply in the Supabase SQL editor after 0051. The parent applies
-- it live; nothing in this file is applied by the agent.
--
-- A group-chat message is forwarded to email by a best-effort
-- client trigger: after sendGroupMessage / shareGuideToGroup stores
-- the message, the browser fire-and-forget POSTs
-- /api/messages/forward { groupId, messageId }. The route records
-- one row per recipient in message_email_forwards and sends each
-- email through the existing Resend sender (lib/outreachMail.ts).
-- There is no 1:1 DM system — messaging is group chats only (a
-- 2-person group is the DM equivalent), so every forward names its
-- group chat; no DM label is ever invented.
--
-- message_email_forwards: the durable outbox. One row per
--   (message, recipient); the unique constraint on
--   (message_id, recipient_id) IS the idempotency guarantee — the
--   route upserts with ignoreDuplicates, so a double trigger (the
--   client retries, the user double-taps) inserts once and sends
--   once. status: 'pending' (recorded, not sent yet — mail
--   unconfigured, or the recipient's email could not be resolved)
--   → 'sent' (provider_message_id + sent_at set) or 'failed'
--   (provider refused; error holds the reason). attempts counts
--   send attempts; a later retry can pick up 'pending'/'failed'
--   rows. Nothing is ever silently dropped: a row that cannot be
--   sent stays 'pending'/'failed' with its reason in `error`.
--   The table is SERVER-ONLY: RLS is enabled with NO policies for
--   anon/authenticated, so no browser client can read or write it;
--   the service-role client bypasses RLS and is the only writer.
--   (The service role also holds full grants on public tables by
--   default in Supabase, so no grant is needed here.)
-- profiles.email_forward_messages: the per-user toggle, default
--   ON. When it is OFF for a recipient, the route queues NOTHING
--   for that user — no outbox row at all. The toggle UI is Job C's
--   (app/page.tsx); this migration only adds the column.
--
-- DEGRADATION (the route must keep working when this migration
-- is not applied yet, and when keys are missing):
-- - 0052 not applied: the outbox insert fails with 42P01 and the
--   route returns { ok:false, needsMigration:true } — the message
--   itself was already sent in-app, nothing is claimed emailed.
-- - email_forward_messages column missing: the route treats the
--   pref as ON for everyone (a missing column cannot mean OFF).
-- - SUPABASE_SERVICE_ROLE_KEY missing: the outbox insert is
--   refused by RLS (no policies for anon/authenticated) and the
--   route returns { ok:false, needsServiceRole:true } — nothing
--   is recorded, nothing is claimed sent.
-- - RESEND_API_KEY / OUTREACH_FROM_EMAIL missing: rows are
--   recorded 'pending' with the sender's reason, never 'sent'.
--
-- No email addresses are stored here: a recipient's address is
-- resolved at send time via supabase.auth.admin.getUserById, and
-- only the provider's message id is kept. Profiles have no email
-- column, so the admin API is the only source of addresses.

alter table public.profiles
  add column if not exists email_forward_messages boolean not null default true;

create table if not exists public.message_email_forwards (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null,
  recipient_id uuid not null references auth.users (id) on delete cascade,
  chat_kind text not null default 'group'
    check (chat_kind in ('group')),
  chat_id uuid not null,
  chat_name text not null default '',
  sender_id uuid not null,
  sender_name text not null default '',
  content text not null default '',
  message_type text not null default 'text'
    check (message_type in ('text', 'guide')),
  guide_title text,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'failed', 'skipped')),
  provider_message_id text,
  error text,
  attempts int not null default 0,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  constraint message_email_forwards_message_recipient_key
    unique (message_id, recipient_id)
);

create index if not exists message_email_forwards_recipient_idx
  on public.message_email_forwards (recipient_id, created_at);

create index if not exists message_email_forwards_status_idx
  on public.message_email_forwards (status, created_at);

-- Server-only: RLS on, NO policies for anon/authenticated. The
-- service-role client bypasses RLS and is the only reader/writer.
alter table public.message_email_forwards enable row level security;
