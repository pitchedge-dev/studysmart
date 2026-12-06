-- StudySMART — School role codes (Wave 8, Dec 6 2026).
-- Apply in the Supabase SQL editor after 0036. NOT applied live by the
-- agent — the parent applies it.
--
-- school_role_codes: the shared code per school per onboarding role
-- (Student / Teacher / Administration / Tech Department), generated
-- on pilot/subscription activation and typed by the user at sign-up
-- (lib/roleCodes.ts). Plus the two extra teacher formats from the
-- Dec 6 reconciliation: permanent numbered per-teacher codes and
-- freetrial codes — same table, kind tells them apart.
--
-- Code formats (see lib/roleCodes.ts for the exact regexes):
--   shared      {PREFIX}-{ROLE}-{4 digits}   e.g. MENLO-STUDENT-7392
--   permanent   {PREFIX}-TEACHER-{3 digits}  e.g. MENLO-TEACHER-014
--   freetrial   FREETRIAL-{PREFIX}-{3 digits} e.g. FREETRIAL-MENLO-001
-- ROLE word: STUDENT / TEACHER / ADMIN / TECH.
--
-- HONEST LIMIT: shared codes are handed out to a whole school — they
-- are a lightweight gate, NOT secrets and NOT authentication. That is
-- why RLS below is service-role-only: verification happens in a
-- server route with getSupabaseServiceRole (lib/supabase.ts), which
-- looks the typed code up in this table; the complete route then
-- records the onboarding choice on the user's profiles row
-- (onboarding_completed / onboarding_school_id /
-- onboarding_school_role). It does NOT write a school_membership
-- row — membership approval stays with the existing school-admin
-- flow (lib/schoolSupabase.ts). NO select policy for authenticated
-- users is deliberate — an authenticated client must never be able
-- to list a school's codes.
-- (Contrast school_vip_codes in 0016, where any signed-in user may
-- read a row to redeem it; role codes must not be enumerable.)
--
-- Also in this migration:
--   - school_memberships.role widens to allow 'tech_department'
--     (the onboarding role; "administration" stays 'school_admin'
--     at membership level — see onboardingRoleToMembershipRole).
--   - profiles gains onboarding_completed / onboarding_school_id /
--     onboarding_school_role, so the app knows a user finished the
--     new onboarding flow and which school + role they joined with.
--
-- GRANTs are included (past bug, migrations 0012/0013: tables
-- without GRANTs fail every app read/write with 42501). Only
-- service_role is granted here — authenticated gets nothing on
-- school_role_codes, matching the no-policy RLS above.

-- ---------------------------------------------------------------------------
-- school_role_codes — one row per code.
-- ---------------------------------------------------------------------------
create table if not exists public.school_role_codes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  role text not null
    check (role in ('student', 'teacher', 'administration', 'tech_department')),
  code text not null unique,
  kind text not null default 'shared'
    check (kind in ('shared', 'permanent', 'freetrial')),
  teacher_number int null,
  expires_at timestamptz null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);

-- One shared code per school per role: a partial unique index on
-- (school_id, role) for kind = 'shared' only — permanent and
-- freetrial rows are numbered per teacher, so many may share a role.
create unique index if not exists school_role_codes_shared_unique
  on public.school_role_codes (school_id, role)
  where kind = 'shared';

create index if not exists school_role_codes_school_id_idx
  on public.school_role_codes (school_id);

alter table public.school_role_codes enable row level security;

-- No policies: service-role-only by design (see header). Verification
-- runs in a server route with getSupabaseServiceRole, which bypasses
-- RLS; authenticated clients cannot read, write, or list codes.
grant select, insert, update, delete on public.school_role_codes to service_role;

-- ---------------------------------------------------------------------------
-- school_memberships.role — allow 'tech_department'.
--
-- The CHECK in migration 0016 was written inline with no explicit
-- name, so Postgres auto-named it school_memberships_role_check.
-- Drop that name first; the DO block below is a safety net that
-- drops whatever role check exists if the live name ever differs
-- (it only ever matches a check whose definition mentions
-- 'school_admin' — i.e. this role check, never the status check).
-- ---------------------------------------------------------------------------
alter table public.school_memberships
  drop constraint if exists school_memberships_role_check;

do $$
declare
  c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.school_memberships'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%school_admin%'
  loop
    execute format(
      'alter table public.school_memberships drop constraint %I',
      c.conname
    );
  end loop;
end $$;

alter table public.school_memberships
  add constraint school_memberships_role_check
  check (role in ('school_admin', 'teacher', 'student', 'tech_department'));

-- NOTE: the "Users can request school membership" insert policy in
-- 0016 is unchanged — it still only lets a user insert student /
-- teacher / school_admin (creator) rows. Tech-department (and
-- administration) memberships are written by the onboarding server
-- route with the service role, never by the client, so no policy
-- change is needed here.

-- ---------------------------------------------------------------------------
-- profiles — onboarding state (none of these columns exist yet:
-- checked 0016 + 0035 — 0035 only added site_version /
-- version_toggle_unlocked).
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists onboarding_completed boolean not null default false,
  add column if not exists onboarding_school_id uuid references public.schools (id),
  add column if not exists onboarding_school_role text
    check (onboarding_school_role is null or onboarding_school_role in (
      'student', 'teacher', 'administration', 'tech_department'
    ));
