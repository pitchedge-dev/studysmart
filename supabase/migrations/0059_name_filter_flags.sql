-- StudySMART — name-filter flags (Wave 38 Job C, Dec 11 2026).
-- Apply in the Supabase SQL editor. Safe to re-run.
-- The parent applies it live; nothing in this file is applied by
-- the agent.
--
-- Blocked username / display-name / Arena-nickname attempts
-- (lib/nameFilter.ts) are recorded here by POST /api/name-flags
-- (service role only) and read by the founder in
-- /admin/name-flags. Until this migration is applied the endpoint
-- degrades honestly ({ flagged: false, needsMigration: true })
-- and the name is still blocked in the UI.
--
-- RLS: enabled with NO policies for anon/authenticated — only the
-- service role (which bypasses RLS) reads or writes. Attempted
-- names are never publicly readable.

create table if not exists public.name_filter_flags (
  id uuid primary key default gen_random_uuid(),
  attempted_name text not null,
  surface text not null
    check (surface in ('signup-username', 'signup-display-name', 'profile', 'arena-nickname')),
  bypass_attempt boolean not null default false,
  user_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists name_filter_flags_created_at_idx
  on public.name_filter_flags (created_at desc);

alter table public.name_filter_flags enable row level security;

revoke all on public.name_filter_flags from anon, authenticated;
grant select, insert on public.name_filter_flags to service_role;
