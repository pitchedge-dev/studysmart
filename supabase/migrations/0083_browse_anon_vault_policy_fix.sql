-- Fix public Browse showing 0 published items (Dec 23, 2026).
-- Root cause: migration 0072 added a SELECT policy on study_guides
-- ("School vault members can view shared guides") whose EXISTS
-- subquery reads public.school_vault_items. That table was granted
-- to authenticated only, so EVERY anon SELECT on study_guides --
-- including the public is_public=true Browse query -- fails with
-- 42501 "permission denied for table school_vault_items", even
-- though the 0001 public policy allows it. Signed-in Browse worked
-- because authenticated has the grant.
--
-- Fix, two layers:
-- 1. Scope the Vault policy to authenticated (anon can never be a
--    school member, so it should never evaluate for anon).
-- 2. Grant SELECT on school_vault_items to anon as a belt: RLS on
--    that table (is_school_member, auth.uid() is null for anon)
--    still returns zero rows to signed-out visitors.

drop policy if exists "School vault members can view shared guides"
  on public.study_guides;
create policy "School vault members can view shared guides"
  on public.study_guides for select
  to authenticated
  using (
    exists (
      select 1 from public.school_vault_items v
      where v.guide_id = study_guides.id
        and public.is_school_member(v.school_id)
    )
  );

grant select on public.school_vault_items to anon;

notify pgrst, 'reload schema';
