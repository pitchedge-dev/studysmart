-- StudySMART — Extra domains per school (Dec 5 2026, gap-closure job 1).
-- Apply in the Supabase SQL editor after 0021. NOT applied live by the
-- agent — the parent applies it.
--
-- schools_domains: a school can own more than one email domain
-- (e.g. rivers.org + riversstudents.org). The schools table keeps its
-- single primary `domain`; this table holds the extras. A domain here
-- is unique across all schools, so domain detection can never match
-- two schools at once.
--
-- RLS mirrors the schools table's pattern (migration 0016): signed-in
-- users can read the rows (domain detection needs it), school members
-- can manage their own school's extra domains, and a signed-in user
-- can add a domain only for a school they belong to. The
-- is_school_member / is_school_admin SECURITY DEFINER helpers from
-- 0016 are reused — if 0016 has not been applied, apply it first.
--
-- GRANTs are included (past bug, migrations 0012/0013: tables without
-- GRANTs fail every app read/write with 42501).

create table if not exists public.schools_domains (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  domain text not null unique,
  created_at timestamptz not null default now()
);

create index if not exists schools_domains_school_id_idx
  on public.schools_domains (school_id);

alter table public.schools_domains enable row level security;

drop policy if exists "Signed-in users can read school domains" on public.schools_domains;
create policy "Signed-in users can read school domains"
  on public.schools_domains for select using (auth.uid() is not null);

drop policy if exists "School members manage their school domains" on public.schools_domains;
create policy "School members manage their school domains"
  on public.schools_domains for all
  using (public.is_school_member(schools_domains.school_id))
  with check (public.is_school_member(schools_domains.school_id));

grant select, insert, update, delete on public.schools_domains to authenticated;
grant select on public.schools_domains to anon;
