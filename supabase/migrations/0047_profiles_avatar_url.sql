-- StudySMART — Google profile photo on profiles (Wave 15 Job 1, Dec 7 2026).
-- Apply in the Supabase SQL editor. NOT applied live by the agent —
-- the parent applies it.
--
-- WHY: Google sign-in supplies the user's profile photo
-- (user_metadata.avatar_url). lib/profileRepair.ts maps it into
-- profiles.avatar_url on sign-in (new profiles) and backfills it
-- onto existing profiles that have none; components/Avatar.tsx
-- shows it when no built-in avatar_choice is picked. Until this
-- migration is applied live the app degrades honestly: the insert
-- and the backfill drop the column and retry (42703 handling in
-- lib/profileRepair.ts), and the photo simply does not persist —
-- sign-in itself never breaks.
alter table public.profiles
  add column if not exists avatar_url text;
