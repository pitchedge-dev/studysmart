-- Wave 96: theme color system.
-- 1) profiles.style check constraint predates the "kids" style,
--    so saving Kids Rainbow to the account silently failed.
-- 2) custom_accent: student's own picked color (hex), synced
--    across devices. Client is best-effort until this applies.
alter table public.profiles
  drop constraint if exists profiles_style_check;
alter table public.profiles
  add constraint profiles_style_check
  check (style is null or style in
    ('indigo', 'midnight', 'forest', 'sunset', 'ocean', 'kids'));
alter table public.profiles
  add column if not exists custom_accent text
  check (custom_accent is null or custom_accent ~ '^#[0-9a-fA-F]{6}$');
