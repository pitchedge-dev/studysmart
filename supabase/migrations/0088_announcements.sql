-- StudySMART Wave 61 — announcements bar (Dec 26 2026).
-- Slim top banner, admin-controlled at /admin/announcements
-- (founder passcode), dismissible per user, auto-expires.
-- Changelog entries themselves live in code (lib/changelog.ts);
-- only these short-lived announcements need the DB.
-- Apply in the Supabase SQL editor; code degrades gracefully
-- (renders no bar) until then. Writes go through the service
-- role in /api/admin/announcements — no anon write policy.

create table if not exists public.site_announcements (
  id uuid primary key default gen_random_uuid(),
  message text not null check (char_length(message) between 1 and 180),
  link_url text,
  link_label text,
  priority integer not null default 0,
  starts_at timestamptz,
  ends_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

alter table public.site_announcements enable row level security;

-- Anyone may read announcements that are currently live; the API
-- re-checks the window server-side too (lib/changelog.ts).
drop policy if exists site_announcements_public_read
  on public.site_announcements;
create policy site_announcements_public_read
  on public.site_announcements
  for select
  using (
    is_active
    and (starts_at is null or starts_at <= now())
    and (ends_at is null or ends_at > now())
  );

comment on table public.site_announcements is
  'Wave 61 announcements bar: admin-set, priority-queued, auto-expiring.';

-- Returning-user "New since you were here" card: which changelog
-- entry ids (lib/changelog.ts) this account has already seen, so
-- the card follows the account across devices. localStorage is
-- the fallback until this is applied. profiles RLS is already
-- owner-scoped, so no new policy is needed.
alter table public.profiles
  add column if not exists whatsnew_seen_ids jsonb;

comment on column public.profiles.whatsnew_seen_ids is
  'Wave 61: changelog entry ids the account has seen (JSON array).';
