-- Wave 121 — Supabase security email (Jan 1 2027), code-side half.
-- Safe by construction: enabling RLS where it is missing can only
-- restrict anon/authenticated API access; service_role (server
-- routes) bypasses RLS, and sign-in (auth schema) is untouched.
-- Dashboard-only items (leaked-password protection, auth rate
-- limits, security notification emails, MFA for the org account)
-- are listed in docs/supabase-security.md — they cannot be set
-- from SQL and must NOT be faked here.
-- FILE ONLY until applied with 0103-0113.
do $$
declare r record;
begin
  for r in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
  loop
    execute format('alter table public.%I enable row level security', r.relname);
    raise notice 'RLS enabled on public.%', r.relname;
  end loop;
end $$;
