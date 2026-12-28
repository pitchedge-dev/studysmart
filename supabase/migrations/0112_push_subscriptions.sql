-- Wave 112 — Web Push subscriptions (Dec 28 2026).
-- One row per browser/device. Server (service role) writes via
-- /api/push/subscribe after verifying the user's token; users can
-- read/delete only their own rows. Apply in Supabase SQL editor
-- together with 0103-0111. Closed-browser push also needs
-- VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT in Vercel env.

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists "own push subscriptions read" on public.push_subscriptions;
create policy "own push subscriptions read"
  on public.push_subscriptions for select
  using (auth.uid() = user_id);

drop policy if exists "own push subscriptions delete" on public.push_subscriptions;
create policy "own push subscriptions delete"
  on public.push_subscriptions for delete
  using (auth.uid() = user_id);
