-- Wave 121: family quest/event created on the parent page.
-- Every linked family-plan member is a participant (snapshot of
-- seat user ids at creation, filled by the API route).
-- FILE ONLY until applied with 0103-0112 (Supabase access blocked);
-- the API returns live:false honestly until then.
create table if not exists public.family_events (
  id uuid primary key default gen_random_uuid(),
  family_group_id uuid not null references public.family_groups (id) on delete cascade,
  created_by uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  kind text not null check (kind in ('quest', 'event')),
  metric text check (metric is null or metric in
    ('focusMinutes','questionsAnswered','guidesGenerated','sectionsCompleted','arenaGames')),
  target int check (target is null or target between 1 and 100000),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  participant_user_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists family_events_group_idx
  on public.family_events (family_group_id, starts_on);

alter table public.family_events enable row level security;

drop policy if exists family_events_select on public.family_events;
create policy family_events_select on public.family_events
  for select to authenticated
  using (public.is_family_member(family_group_id));

drop policy if exists family_events_insert on public.family_events;
create policy family_events_insert on public.family_events
  for insert to authenticated
  with check (public.is_family_parent(family_group_id) and created_by = auth.uid());

drop policy if exists family_events_delete on public.family_events;
create policy family_events_delete on public.family_events
  for delete to authenticated
  using (public.is_family_parent(family_group_id));

grant select, insert, delete on public.family_events to authenticated;
grant all on public.family_events to service_role;
