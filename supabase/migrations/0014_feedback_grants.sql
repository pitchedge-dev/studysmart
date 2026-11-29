-- StudySMART — table privileges (0014).
-- Apply in the Supabase SQL editor. Safe to re-run (GRANT is idempotent).
--
-- WHY THIS EXISTS (live defect proven 2026-11-29, Vercel runtime logs):
--   GET /api/feedback returned HTTP 500 "Could not load suggestions."
--   with the log line "[/api/feedback] list failed: permission denied
--   for table feedback" (SQLSTATE 42501; the Supabase REST call
--   returned 403). The feedback table exists and its RLS policies are
--   correct — but migration 0012 never granted any table privilege,
--   and Postgres checks the table privilege BEFORE row-level security:
--   with no GRANT, even a using(true) policy is never reached. The
--   same gap hit this project before (migration 0003: "The earlier
--   migrations never granted table privileges, which made every app
--   read/write fail with 42501 until grants were added by hand in the
--   live project"). Migration 0013 re-asserted policies and reloaded
--   the schema cache, but policies are not privileges — so the 500
--   survived 0013 unchanged, and the stale-cache theory is dead.
--
--   The same missing GRANT also explains defect 1 (friend search finds
--   nobody). searchProfilesByUsername (lib/friends.ts) runs as the
--   signed-in user and swallows ANY error as "no results", and the
--   Friends UI turns an empty result into "No account found" — so a
--   42501 on profiles SELECT looks exactly like "no such user". And
--   the sign-up profile insert (AuthModal) and the repair insert
--   (lib/profileRepair.ts) run as the signed-in user too: with no
--   GRANT INSERT on profiles they fail with 42501 as well, so the rows
--   were most likely never created in the first place. The grants
--   below are the real fix for both defects; ensureProfile() stays as
--   belt-and-braces for genuinely missing rows. (The earlier theory —
--   email confirmation on, so the insert runs as anonymous — is wrong:
--   the dashboard shows "Confirm email" OFF. The insert fails on the
--   missing GRANT, not on the session.)
--
-- WHAT IS GRANTED: exactly what each table's RLS policies already
-- allow, nothing more. RLS still gates every row — a GRANT only lets
-- the role reach the table at all. Tables whose migrations already
-- grant privileges (guide_errors 0003, study_activity 0004,
-- arena_scores 0007, achievements 0008, rewards / reward_claims /
-- claim_reward 0011) are NOT repeated here. public.reward_codes is
-- deliberately untouched: it has NO grants and NO policies by design
-- (0011) — only claim_reward() may ever read it.
--
-- ROLES: the browser client uses the anon key; signed-in calls run as
-- `authenticated` (the session JWT is attached), signed-out calls as
-- `anon`. API routes use the anon client (GET /api/feedback, triage)
-- or the caller's token (POST /api/feedback: anon when anonymous,
-- authenticated when signed in).

-- feedback (0012): anyone may read the public queue and send a
-- suggestion, signed in or not. POST also does
-- .insert(...).select("id"), which needs SELECT as well as INSERT.
grant select, insert on public.feedback to anon, authenticated;

-- profiles (0001): anyone may read usernames / display names — the
-- sign-up taken-check runs as anon, before there is a session.
-- Only a signed-in user may create or update their own row.
grant select on public.profiles to anon, authenticated;
grant insert, update on public.profiles to authenticated;

-- study_guides (0001): anyone may read published guides (Browse and
-- the public guide page run signed out); owners manage their own rows.
grant select on public.study_guides to anon, authenticated;
grant insert, update, delete on public.study_guides to authenticated;

-- favorites (0001): owner-only, all operations (policy is FOR ALL).
grant select, insert, update, delete on public.favorites to authenticated;

-- friendships (0002): only the two people involved, all operations.
grant select, insert, update, delete on public.friendships to authenticated;

-- shared_guides (0002): sender / recipient read, send, recipient
-- delete. No update policy exists, so no update grant.
grant select, insert, delete on public.shared_guides to authenticated;

-- group_chats (0010): members read; signed-in users create; the
-- creator renames or deletes.
grant select, insert, update, delete on public.group_chats to authenticated;

-- group_chat_members (0010): members read; the creator adds members;
-- a member leaves / the creator removes. No update policy exists,
-- so no update grant.
grant select, insert, delete on public.group_chat_members to authenticated;

-- group_chat_messages (0010): members read and post. No update or
-- delete policies exist, so no update or delete grants.
grant select, insert on public.group_chat_messages to authenticated;

-- set_feedback_triage (0012): the triage API route calls this
-- SECURITY DEFINER function through the anon client. The function only
-- ever writes triage columns and validates the verdict; it can never
-- change status, text, or rating. Made explicit here like 0011 did
-- for claim_reward (Postgres defaults EXECUTE to PUBLIC, so this is a
-- safety net, not a new permission).
grant execute on function public.set_feedback_triage(uuid, text, text, text, boolean, boolean) to anon, authenticated;
