-- Wave 94 — messaging: unread tracking, blocks, reports, realtime.
-- Before this, no read state existed anywhere (bell badge counted
-- review cards), and group_chat_messages was not in the realtime
-- publication, so clients could only poll an open chat.

create table if not exists public.group_chat_reads (
  user_id uuid not null references auth.users (id) on delete cascade,
  group_id uuid not null references public.group_chats (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (user_id, group_id)
);
alter table public.group_chat_reads enable row level security;
drop policy if exists "Own chat reads" on public.group_chat_reads;
create policy "Own chat reads" on public.group_chat_reads
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.group_chat_reads to authenticated;

create table if not exists public.blocked_users (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
alter table public.blocked_users enable row level security;
drop policy if exists "Own blocks" on public.blocked_users;
create policy "Own blocks" on public.blocked_users
  for all using (auth.uid() = blocker_id) with check (auth.uid() = blocker_id);
grant select, insert, delete on public.blocked_users to authenticated;

create table if not exists public.message_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id) on delete cascade,
  message_id uuid references public.group_chat_messages (id) on delete set null,
  group_id uuid references public.group_chats (id) on delete set null,
  reported_user_id uuid not null references auth.users (id) on delete cascade,
  reason text not null default '' check (char_length(reason) <= 500),
  created_at timestamptz not null default now()
);
alter table public.message_reports enable row level security;
drop policy if exists "Reporters create reports" on public.message_reports;
create policy "Reporters create reports" on public.message_reports
  for insert with check (auth.uid() = reporter_id);
drop policy if exists "Reporters see own reports" on public.message_reports;
create policy "Reporters see own reports" on public.message_reports
  for select using (auth.uid() = reporter_id);
grant select, insert on public.message_reports to authenticated;
grant select on public.message_reports to service_role;

-- Realtime delivery for new messages (RLS still gates who receives).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public' and tablename = 'group_chat_messages'
     ) then
    alter publication supabase_realtime add table public.group_chat_messages;
  end if;
end $$;

notify pgrst, 'reload schema';

-- Addendum: reactions, replies, read ticks.
alter table public.group_chat_messages
  add column if not exists reply_to_id uuid references public.group_chat_messages (id) on delete set null;

-- Members may see each other's read stamps in shared groups (ticks).
drop policy if exists "Members see group reads" on public.group_chat_reads;
create policy "Members see group reads" on public.group_chat_reads
  for select using (public.is_group_member(group_id));

create table if not exists public.message_reactions (
  message_id uuid not null references public.group_chat_messages (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  emoji text not null check (emoji in ('❤️','👍','😂','🎉','🤔')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, emoji)
);
alter table public.message_reactions enable row level security;
drop policy if exists "Members see reactions" on public.message_reactions;
create policy "Members see reactions" on public.message_reactions
  for select using (exists (
    select 1 from public.group_chat_messages m
    where m.id = message_id and public.is_group_member(m.group_id)
  ));
drop policy if exists "Members react" on public.message_reactions;
create policy "Members react" on public.message_reactions
  for insert with check (auth.uid() = user_id and exists (
    select 1 from public.group_chat_messages m
    where m.id = message_id and public.is_group_member(m.group_id)
  ));
drop policy if exists "Own reactions delete" on public.message_reactions;
create policy "Own reactions delete" on public.message_reactions
  for delete using (auth.uid() = user_id);
grant select, insert, delete on public.message_reactions to authenticated;
