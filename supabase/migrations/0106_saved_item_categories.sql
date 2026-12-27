-- Wave 87: AI auto-categorization of everything saved.
-- Per-account category decisions + user overrides (corrections
-- that teach). Client localStorage layer works pre-migration;
-- these tables sync the same decisions across devices.
-- status 'needs-sorting' = low confidence, awaiting one-tap
-- confirm — never silently filed under a guessed subject.

create table if not exists public.saved_item_categories (
  user_id uuid not null references auth.users (id) on delete cascade,
  item_key text not null check (char_length(item_key) between 1 and 200),
  item_type text not null default 'other',
  subject text,
  subtopic text not null default 'General',
  confidence numeric not null default 0 check (confidence >= 0 and confidence <= 1),
  status text not null default 'needs-sorting'
    check (status in ('filed', 'needs-sorting')),
  source text not null default 'rules'
    check (source in ('override', 'course', 'kind', 'rules', 'ai', 'user')),
  updated_at timestamptz not null default now(),
  primary key (user_id, item_key)
);

create table if not exists public.category_overrides (
  user_id uuid not null references auth.users (id) on delete cascade,
  tokens text not null check (char_length(tokens) between 1 and 300),
  subject text not null,
  subtopic text not null default 'General',
  created_at timestamptz not null default now(),
  primary key (user_id, tokens)
);

alter table public.saved_item_categories enable row level security;
alter table public.category_overrides enable row level security;

drop policy if exists saved_item_categories_own on public.saved_item_categories;
create policy saved_item_categories_own on public.saved_item_categories
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists category_overrides_own on public.category_overrides;
create policy category_overrides_own on public.category_overrides
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update, delete on public.saved_item_categories to authenticated;
grant select, insert, update, delete on public.category_overrides to authenticated;

notify pgrst, 'reload schema';
