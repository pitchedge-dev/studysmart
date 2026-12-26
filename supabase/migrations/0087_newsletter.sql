-- StudySMART Wave 60 — newsletter (Dec 26 2026, Aarav's order).
-- Signup popup for new AND current accounts + signed-out visitors;
-- weekly digest (how the site is doing + major stuff that week),
-- milestone specials, and a new-feature announcement every time a
-- feature goes public. SENDING STAYS OFF until Aarav buys the
-- domain email and names the from-address: issues are created as
-- draft/queued only, nothing is ever sent by this schema.
--
-- Apply in the Supabase SQL editor. Code is best-effort until then:
-- the subscribe API returns an honest "not set up yet" error and
-- the popup stays dismissible; the homepage never crashes.
--
-- Privacy model: the subscriber list is never readable by anon or
-- authenticated clients. All writes go through API routes using
-- the service-role client (server env only). RLS is enabled with
-- NO client policies at all — service_role bypasses RLS, everyone
-- else sees zero rows and can write nothing directly.

create extension if not exists pgcrypto;

create table if not exists public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  -- Stored lower-cased by the API (unique = one row per person,
  -- re-subscribing after unsubscribe flips status back).
  email text not null unique
    check (email = lower(email) and position('@' in email) > 1),
  -- Null for signed-out subscribers; set when a signed-in account
  -- subscribes (prefilled email). Never required.
  user_id uuid references auth.users (id) on delete set null,
  source text not null default 'popup'
    check (source in ('popup', 'footer', 'account', 'admin', 'import')),
  status text not null default 'subscribed'
    check (status in ('subscribed', 'unsubscribed')),
  -- Per-subscriber unsubscribe token (unguessable, rotatable).
  -- The unsubscribe link is /newsletter/unsubscribe?token=…
  unsubscribe_token uuid not null default gen_random_uuid(),
  subscribed_at timestamptz not null default now(),
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists newsletter_subscribers_token_idx
  on public.newsletter_subscribers (unsubscribe_token);
create index if not exists newsletter_subscribers_status_idx
  on public.newsletter_subscribers (status);
create index if not exists newsletter_subscribers_user_idx
  on public.newsletter_subscribers (user_id)
  where user_id is not null;

create table if not exists public.newsletter_issues (
  id uuid primary key default gen_random_uuid(),
  type text not null
    check (type in ('weekly', 'milestone', 'feature')),
  subject text not null,
  -- Rendered at draft time by lib/newsletterTemplate.ts so what
  -- was previewed is exactly what would be sent. The per-person
  -- unsubscribe token is substituted at send time (placeholder
  -- {{unsubscribe_url}} in both bodies until then).
  html text not null,
  text text not null,
  -- draft → queued → sent. Nothing moves to sent until a sender
  -- exists (Aarav's domain email) and sending is switched on.
  status text not null default 'draft'
    check (status in ('draft', 'queued', 'sent')),
  -- Real stats snapshot used for this issue (never invented;
  -- a stat that could not be queried is simply absent).
  stats jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  queued_at timestamptz,
  sent_at timestamptz
);

create index if not exists newsletter_issues_status_idx
  on public.newsletter_issues (status, created_at desc);

alter table public.newsletter_subscribers enable row level security;
alter table public.newsletter_issues enable row level security;

-- Deliberately NO policies for anon/authenticated: the subscriber
-- list and issue outbox are service-role only (API routes).
revoke all on public.newsletter_subscribers from anon, authenticated;
revoke all on public.newsletter_issues from anon, authenticated;
grant all on public.newsletter_subscribers to service_role;
grant all on public.newsletter_issues to service_role;

comment on table public.newsletter_subscribers is
  'Wave 60 newsletter subscribers. Service-role only; subscribe/unsubscribe via API routes. Sending off until founder domain email exists.';
comment on table public.newsletter_issues is
  'Wave 60 newsletter issues (weekly|milestone|feature), draft/queued/sent. Nothing sends until sender is configured.';

notify pgrst, 'reload schema';
