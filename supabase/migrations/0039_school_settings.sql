-- StudySMART — School settings + audit log (Wave 8, Dec 6 2026).
-- Apply in the Supabase SQL editor after 0038. NOT applied live by the
-- agent — the parent applies it.
--
-- school_settings: one row per school holding the Executive / Tech
-- portal controls (lib/schoolSettings.ts). A missing row reads as
-- DEFAULT_SCHOOL_SETTINGS in the settings API route — nothing is
-- seeded, and no school is ever given a setting it did not save.
--
-- school_audit_logs: who changed what, when (role-code regenerations,
-- settings saves, account changes). The codes themselves are NEVER
-- written here — a regeneration row says only that it happened.
--
-- RLS choice, documented on purpose: service-role-only, following
-- migration 0037 (school_role_codes). Settings and audit rows are
-- read and written ONLY through the /api/school-admin/* server
-- routes with getSupabaseServiceRole (lib/supabase.ts), which verify
-- the caller's membership (school_admin / tech_department) before
-- touching a row. There is NO authenticated select policy: an
-- authenticated client must never be able to list another school's
-- settings or audit trail, and no member-only policy can express
-- "admins and tech staff of THIS school" without recursing through
-- the membership table's own policies. The API routes are the only
-- access path.
--
-- GRANTs are included (past bug, migrations 0012/0013: tables
-- without GRANTs fail every app read/write with 42501). Only
-- service_role is granted here — authenticated gets nothing on
-- either table, matching the no-policy RLS above.

-- ---------------------------------------------------------------------------
-- school_settings — one row per school.
-- ---------------------------------------------------------------------------
create table if not exists public.school_settings (
  school_id uuid primary key references public.schools (id) on delete cascade,
  hint_only_enforced boolean not null default false,
  battle_arena_enabled boolean not null default true,
  external_links_enabled boolean not null default true,
  music_camera_enabled boolean not null default true,
  music_mic_enabled boolean not null default true,
  calculator_mode text not null default 'full'
    check (calculator_mode in ('full', 'scientific', 'basic', 'off')),
  tab_lock_enforced boolean not null default false,
  chromebook_mode boolean not null default false,
  content_filter_strictness text not null default 'standard'
    check (content_filter_strictness in ('standard', 'strict', 'extra-strict')),
  sso_domains text[] not null default '{}',
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- school_audit_logs — append-only record of admin/tech actions.
-- ---------------------------------------------------------------------------
create table if not exists public.school_audit_logs (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  actor_id uuid null,
  action text not null,
  detail text null,
  created_at timestamptz not null default now()
);

create index if not exists school_audit_logs_school_id_idx
  on public.school_audit_logs (school_id, created_at desc);

alter table public.school_settings enable row level security;
alter table public.school_audit_logs enable row level security;

-- No policies: service-role-only by design (see header). The API
-- routes verify the caller's school membership server-side.
grant select, insert, update, delete on public.school_settings to service_role;
grant select, insert, update, delete on public.school_audit_logs to service_role;
