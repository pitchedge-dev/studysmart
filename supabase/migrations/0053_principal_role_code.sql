-- StudySMART — Principal role code (Wave 30 Job B, Dec 9 2026).
-- Apply in the Supabase SQL editor after 0052. NOT applied live by
-- the agent — the parent applies it.
--
-- A principal is the school's administrator, so there is NO
-- separate Principal role in the codebase: a principal code grants
-- the Administration role and routes to the Executive/Admin portal
-- (/school-admin/executive), the same portal the Admin code uses.
-- The code is a distinct WORD, not a distinct role:
--   {PREFIX}-PRINCIPAL-{4 digits}   e.g. TEST-PRINCIPAL-1005
-- lib/roleCodes.ts parses PRINCIPAL → "administration", so the
-- verify route (/api/onboarding/verify-role-code) and the
-- membership helper (lib/membershipForVerifiedCode.ts) both treat
-- a principal code exactly like an ADMIN code: the stored row's
-- role is 'administration' and the requested role is
-- 'administration', so the role match holds, and the membership
-- row is created as 'school_admin'.
--
-- WHY kind = 'principal' (new): the school_role_codes table has a
-- partial unique index on (school_id, role) for kind = 'shared'
-- (migration 0037) — one shared code per school per role — so a
-- second shared 'administration' row for the same school would be
-- rejected. The principal row is therefore stored with kind
-- 'principal', which the index does not cover. The kind CHECK is
-- widened below to allow it. Expiry behaves like a shared code:
-- the verify route's rowKind() falls back to the code's parsed
-- kind ("shared") for a stored kind it does not know, so the
-- school's pilot/subscription clock still applies to a principal
-- code exactly as it does to an ADMIN code.
--
-- Test seed: TEST-PRINCIPAL-1005 for the school named 'Test
-- School', so the live re-test can type it into the welcome
-- popup's Principal section. Re-running the file is safe: on
-- conflict (code) do nothing. If 'Test School' does not exist
-- yet, the insert is a no-op (the WHERE EXISTS guard) — create
-- the school first, then re-run.

-- ---------------------------------------------------------------------------
-- school_role_codes.kind — allow 'principal'.
--
-- The CHECK in migration 0037 was written inline with no explicit
-- name, so Postgres auto-named it school_role_codes_kind_check.
-- Drop that name first; the DO block below is a safety net that
-- drops whatever kind check exists if the live name ever differs
-- (it only ever matches a check whose definition mentions
-- 'freetrial' — i.e. this kind check, never the role check).
-- ---------------------------------------------------------------------------
alter table public.school_role_codes
  drop constraint if exists school_role_codes_kind_check;

do $$
declare
  c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.school_role_codes'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%freetrial%'
  loop
    execute format(
      'alter table public.school_role_codes drop constraint %I',
      c.conname
    );
  end loop;
end $$;

alter table public.school_role_codes
  add constraint school_role_codes_kind_check
  check (kind in ('shared', 'permanent', 'freetrial', 'principal'));

-- ---------------------------------------------------------------------------
-- Test School principal code: TEST-PRINCIPAL-1005.
-- ---------------------------------------------------------------------------
insert into public.school_role_codes (school_id, role, code, kind)
select s.id, 'administration', 'TEST-PRINCIPAL-1005', 'principal'
from public.schools s
where s.name = 'Test School'
  and exists (select 1 from public.schools where name = 'Test School')
on conflict (code) do nothing;
