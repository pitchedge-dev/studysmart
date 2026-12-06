-- StudySMART — Access codes + version toggle (Dec 5 2026).
-- Apply in the Supabase SQL editor after 0034. NOT applied live by the
-- agent — the parent applies it.
--
-- profiles.site_version: which site version this account last chose
-- ('student' | 'teacher' | 'free'). NULL = never chose, and the app
-- treats that as 'student' (the main app is the default).
--   - 'student' = the main StudySMART app.
--   - 'teacher' = the /school-admin Educator Portal.
--   - 'free'    = the same app on the Free plan — there is NO
--     separate free site.
-- profiles.version_toggle_unlocked: whether the account has entered
-- the toggle-unlock code (or a version code) in Account info and so
-- sees the Student / Teacher / Free switcher. Default false.
--
-- HONEST LIMIT: these columns store a display preference only. They
-- are NOT an authorization mechanism — teacher access is still
-- governed by school membership/roles in the Educator Portal, and
-- the codes themselves ship in the client bundle (see
-- lib/accessCodes.ts). Existing rows keep NULL / false, so nobody's
-- view changes until they enter a code.
--
-- The app degrades gracefully until this is applied: profile reads
-- retry without the new columns and the toggle falls back to
-- per-device localStorage (see lib/supabase.ts, lib/accessCodes.ts).

alter table public.profiles
  add column if not exists site_version text
  check (site_version is null or site_version in (
    'student', 'teacher', 'free'
  )),
  add column if not exists version_toggle_unlocked boolean not null default false;
