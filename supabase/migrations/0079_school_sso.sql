-- StudySMART — School SSO domains (Wave 50 part A, Dec 12 2026).
-- Apply in the Supabase SQL editor after 0078. NOT applied live by
-- the agent — the parent applies it.
--
-- school_sso_domains: the email domains a school has claimed for
-- Google SSO sign-in, one row per domain, unique across ALL schools
-- (a domain can never route to two schools). A row starts
-- verified = false: claiming a domain proves nothing, and
-- lib/sso.ts matchSsoDomain ignores unverified rows, so an
-- unverified claim can never route or elevate anyone. Only the
-- school's own school_admin / tech_department members can add,
-- verify, re-map, or delete rows (app/api/school/sso/route.ts, plus
-- the RLS below as the floor for direct authenticated access).
--
-- role_mapping is 'auto' (subdomain heuristic, else student) or an
-- explicit role. A school_admin/tech_department mapping is an
-- explicit override set by the school's own admin/tech staff and,
-- in lib/sso.ts resolveSsoRole, applies ONLY on an exact verified
-- domain match — never inherited by subdomains and never inferred
-- from a subdomain label. Per-person staff overrides (approved
-- membership roles) always win over the domain mapping.
--
-- school_memberships.role already allows 'tech_department'
-- (migration 0037 widened the 0016 check to
-- school_admin/teacher/student/tech_department; later migrations
-- 0043/0044/0048/0050 keep that set), so the staff-override writes
-- in the SSO API need no further widening. The DO block below is an
-- idempotent safety net only: it re-asserts that exact constraint
-- if the live check somehow does not mention tech_department yet,
-- and does nothing when 0037 has been applied.
--
-- RLS pattern follows 0016: a SECURITY DEFINER membership helper
-- (is_school_sso_manager, the tech/admin analogue of 0016's
-- is_school_admin — that helper alone would lock tech_department
-- out) so policies test membership without recursing into
-- school_memberships' own policies. Unlike 0039's service-role-only
-- tables, authenticated school_admin/tech_department members get
-- direct policies here: the domain list is not secret from the
-- school's own tech staff, and the API route still verifies the
-- caller's membership server-side and writes via the service role.
-- Students, teachers, other schools, and anon get nothing.
--
-- GRANTs are explicit on the table and helper (past bug, migrations
-- 0012/0013: tables without GRANTs fail every app read/write with
-- 42501).

-- ---------------------------------------------------------------------------
-- school_sso_domains — claimed SSO email domains per school.
-- ---------------------------------------------------------------------------
create table if not exists public.school_sso_domains (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  -- Lowercase bare domain (lib/sso.ts normalizeSsoDomain); the check
  -- keeps direct writes honest too. Unique across all schools.
  domain text not null unique
    check (
      domain = lower(domain)
      and domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
    ),
  role_mapping text not null default 'auto'
    check (role_mapping in ('auto', 'student', 'teacher', 'school_admin', 'tech_department')),
  verified boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists school_sso_domains_school_id_idx
  on public.school_sso_domains (school_id);

-- ---------------------------------------------------------------------------
-- school_memberships.role — safety net for 'tech_department'
-- (already added by 0037; see header). Only touches the constraint
-- when the live role check does not mention tech_department.
-- ---------------------------------------------------------------------------
do $$
declare
  c record;
  has_tech boolean;
begin
  select exists (
    select 1 from pg_constraint
    where conrelid = 'public.school_memberships'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%tech_department%'
  ) into has_tech;
  if not has_tech then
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
    alter table public.school_memberships
      add constraint school_memberships_role_check
      check (role in ('school_admin', 'teacher', 'student', 'tech_department'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- RLS helper (SECURITY DEFINER, caller-only answer, no recursion —
-- the 0016 is_school_admin pattern, widened to tech_department).
-- ---------------------------------------------------------------------------
create or replace function public.is_school_sso_manager(p_school_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.school_memberships
    where school_id = p_school_id and user_id = auth.uid()
      and status = 'approved'
      and role in ('school_admin', 'tech_department')
  );
$$;

revoke all on function public.is_school_sso_manager(uuid) from public;
revoke all on function public.is_school_sso_manager(uuid) from anon;
grant execute on function public.is_school_sso_manager(uuid) to authenticated;
grant execute on function public.is_school_sso_manager(uuid) to service_role;

alter table public.school_sso_domains enable row level security;

drop policy if exists "School admin/tech read SSO domains" on public.school_sso_domains;
create policy "School admin/tech read SSO domains"
  on public.school_sso_domains for select
  using (public.is_school_sso_manager(school_sso_domains.school_id));

drop policy if exists "School admin/tech add SSO domains" on public.school_sso_domains;
create policy "School admin/tech add SSO domains"
  on public.school_sso_domains for insert
  with check (
    public.is_school_sso_manager(school_sso_domains.school_id)
    and (created_by is null or created_by = auth.uid())
  );

drop policy if exists "School admin/tech update SSO domains" on public.school_sso_domains;
create policy "School admin/tech update SSO domains"
  on public.school_sso_domains for update
  using (public.is_school_sso_manager(school_sso_domains.school_id))
  with check (public.is_school_sso_manager(school_sso_domains.school_id));

drop policy if exists "School admin/tech delete SSO domains" on public.school_sso_domains;
create policy "School admin/tech delete SSO domains"
  on public.school_sso_domains for delete
  using (public.is_school_sso_manager(school_sso_domains.school_id));

-- ---------------------------------------------------------------------------
-- GRANTs — explicit, or the app fails with 42501 (see 0014). No anon.
-- ---------------------------------------------------------------------------
revoke all on public.school_sso_domains from public;
revoke all on public.school_sso_domains from anon;
grant select, insert, update, delete on public.school_sso_domains to authenticated;
grant select, insert, update, delete on public.school_sso_domains to service_role;
