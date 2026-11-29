-- StudySMART — let a group-chat creator see their own group.
-- Apply in the Supabase SQL editor after 0014. Idempotent.
--
-- THE BUG (proven live 2026-11-29): creating a group always failed
-- with "Could not create the group. Try again." The app
-- (lib/groupChats.ts createGroup) does
--   .insert({ name, created_by }).select().single()
-- and a live repro proved the insert WITHOUT .select() succeeds
-- (the INSERT policy `with check (auth.uid() = created_by)` passes)
-- while the same insert WITH .select() fails with 42501 "new row
-- violates row-level security policy for table group_chats" — and a
-- select-back by the creator returns no rows at all.
--
-- WHY — the RETURNING trap: migration 0010's SELECT policy on
-- group_chats is `using (public.is_group_member(group_chats.id))`,
-- and the creator is NOT a member until the SECOND insert (the
-- member rows) runs. PostgREST evaluates the SELECT policy on
-- INSERT...RETURNING rows, so the returning select fails the policy
-- and the whole statement fails with 42501, even though the INSERT
-- policy itself passed. The creator must be able to see their own
-- group in the instant between the group insert and the member-rows
-- insert.
--
-- THE FIX: widen the SELECT policy so the creator can see a group
-- they created, as well as any group they are a member of. A
-- non-member non-creator still sees nothing — no leak. The INSERT
-- policy is deliberately untouched (still auth.uid() = created_by),
-- and no other table or policy is touched here. The 0014 GRANTs
-- already cover select/insert/update/delete on group_chats for the
-- authenticated role, so no re-grant is needed.

drop policy if exists "Members can view group chats" on public.group_chats;
create policy "Members can view group chats"
  on public.group_chats for select
  using (
    auth.uid() = created_by
    or public.is_group_member(group_chats.id)
  );
