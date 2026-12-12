-- StudySMART — My School's Vault (Wave 43 Job Q, Dec 12 2026).
-- FILE ONLY in this job — NOT applied live by the agent; the parent /
-- integration worker applies it, then preview-tests.
--
-- Sharing model: a Vault share is an explicit opt-in row. Guides and
-- decks (a deck is derived from a saved guide — there is no deck
-- table) point at study_guides; assignments point at school_tasks.
-- No row = private (the study_guides default since migration 0001).
-- Sharing here never sets study_guides.is_public, so a Vault share
-- can never leak into public Browse; publishing to Browse never
-- creates a Vault row either. Unshare = delete the row, which
-- revokes member read access immediately.
--
-- Cross-school leak floor, three layers that must agree:
--   1. RLS below: select only where is_school_member(school_id)
--      (approved membership in THAT school, migration 0016 helper).
--   2. The study_guides member-read policy below: a private guide
--      is readable only while a Vault row shares it to a school the
--      reader is an approved member of.
--   3. The API routes query with the caller's own token (never
--      service role), verify approved membership server-side, and
--      filter by that one school_id.
-- creator_role is a snapshot of the sharer's approved membership
-- role; the insert policy re-checks it against school_memberships
-- so a client cannot spoof a Teacher badge.
--
-- GRANTs included (past bug, migrations 0012/0013: tables without
-- GRANTs fail every app read/write with 42501). No anon grant: the
-- Vault is signed-in members only. No update grant/policy: a share
-- is created or deleted, never edited.

create table if not exists public.school_vault_items (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  source_type text not null
    check (source_type in ('guide', 'deck', 'assignment')),
  guide_id uuid references public.study_guides (id) on delete cascade,
  task_id uuid references public.school_tasks (id) on delete cascade,
  creator_role text not null
    check (creator_role in ('student', 'teacher', 'school_admin', 'tech_department')),
  shared_at timestamptz not null default now(),
  check (
    (source_type in ('guide', 'deck') and guide_id is not null and task_id is null)
    or (source_type = 'assignment' and task_id is not null and guide_id is null)
  )
);

-- One share per source per school (a guide may be shared as both a
-- guide and a deck; the same source may go to two schools only if
-- the owner is an approved member of both).
create unique index if not exists school_vault_items_guide_unique
  on public.school_vault_items (school_id, guide_id, source_type)
  where guide_id is not null;
create unique index if not exists school_vault_items_task_unique
  on public.school_vault_items (school_id, task_id)
  where task_id is not null;
create index if not exists school_vault_items_school_shared_idx
  on public.school_vault_items (school_id, shared_at desc);
create index if not exists school_vault_items_guide_idx
  on public.school_vault_items (guide_id)
  where guide_id is not null;

alter table public.school_vault_items enable row level security;

-- Read: approved members of the item's own school ONLY. Pending or
-- rejected memberships, members of other schools, and signed-out
-- visitors read nothing.
drop policy if exists "School members read their school vault" on public.school_vault_items;
create policy "School members read their school vault"
  on public.school_vault_items for select
  using (public.is_school_member(school_vault_items.school_id));

-- Share (opt-in): the owner, an approved member of the target
-- school, sharing their OWN source, with a creator_role that matches
-- their real approved membership. An assignment's task must belong
-- to the same school it is shared to.
drop policy if exists "Members share their own work to their school vault" on public.school_vault_items;
create policy "Members share their own work to their school vault"
  on public.school_vault_items for insert
  with check (
    auth.uid() = owner_id
    and public.is_school_member(school_vault_items.school_id)
    and exists (
      select 1 from public.school_memberships m
      where m.school_id = school_vault_items.school_id
        and m.user_id = auth.uid()
        and m.status = 'approved'
        and m.role = school_vault_items.creator_role
    )
    and (
      (
        guide_id is not null
        and exists (
          select 1 from public.study_guides g
          where g.id = school_vault_items.guide_id
            and g.user_id = auth.uid()
        )
      )
      or (
        task_id is not null
        and exists (
          select 1 from public.school_tasks t
          where t.id = school_vault_items.task_id
            and t.created_by = auth.uid()
            and t.school_id = school_vault_items.school_id
        )
      )
    )
  );

-- Unshare anytime: the owner deletes their share. A school_admin of
-- that school may also remove an item (moderation). Nobody else.
drop policy if exists "Owners unshare from their school vault" on public.school_vault_items;
create policy "Owners unshare from their school vault"
  on public.school_vault_items for delete
  using (
    auth.uid() = owner_id
    or public.is_school_admin(school_vault_items.school_id)
  );

-- Member read of a Vault-shared guide/deck source. Row-level only:
-- while shared, approved members of the sharing school can read the
-- full guide row (that is what sharing a guide means); deleting the
-- Vault row ends it. Public/owner policies from 0001 are untouched.
drop policy if exists "School vault members can view shared guides" on public.study_guides;
create policy "School vault members can view shared guides"
  on public.study_guides for select
  using (
    exists (
      select 1 from public.school_vault_items v
      where v.guide_id = study_guides.id
        and public.is_school_member(v.school_id)
    )
  );

grant select, insert, delete on public.school_vault_items to authenticated;

notify pgrst, 'reload schema';
