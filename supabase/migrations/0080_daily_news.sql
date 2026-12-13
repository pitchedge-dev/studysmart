create table if not exists public.daily_news_stories(
 slug text primary key,title text not null,category text not null,source text not null,source_url text not null,
 published_at timestamptz not null,summary text not null,image_url text,images jsonb not null default '[]',kit jsonb not null default '{}',
 ingested_at timestamptz not null default now());
alter table public.daily_news_stories enable row level security;
drop policy if exists "news public read" on public.daily_news_stories;
create policy "news public read" on public.daily_news_stories for select using(true);
grant select on public.daily_news_stories to anon,authenticated;
grant all on public.daily_news_stories to service_role;
create table if not exists public.news_xp_awards(
 user_id uuid not null references auth.users(id) on delete cascade,slug text not null,award_date date not null default current_date,
 xp int not null default 50,created_at timestamptz not null default now(),primary key(user_id,slug));
alter table public.news_xp_awards enable row level security;
drop policy if exists "own news xp" on public.news_xp_awards;
create policy "own news xp" on public.news_xp_awards for all using(auth.uid()=user_id) with check(auth.uid()=user_id);
grant select,insert,update,delete on public.news_xp_awards to authenticated;
grant all on public.news_xp_awards to service_role;
alter table public.child_permissions add column if not exists allow_news_ticker boolean not null default true;
