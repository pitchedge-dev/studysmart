-- StudySMART — Custom avatars (Dec 5 2026).
-- Apply in the Supabase SQL editor after 0033. NOT applied live by the
-- agent — the parent applies it.
--
-- profiles.avatar_choice: the student's picked built-in avatar, one of
-- the ids in AVATAR_CHOICES (lib/avatar.ts). NULL = no choice yet, and
-- the app shows display-name initials instead. No photo upload —
-- built-in choices only. The CHECK keeps the column to the shipped
-- allowlist; the app layer allowlist-validates too and never stores
-- anything else. Existing rows keep NULL, so nobody's avatar changes
-- until they pick one.

alter table public.profiles
  add column if not exists avatar_choice text
  check (avatar_choice is null or avatar_choice in (
    'fox', 'panda', 'robot', 'cat', 'dog', 'penguin', 'frog', 'lion',
    'owl', 'koala', 'tiger', 'monkey', 'alien', 'unicorn'
  ));
