-- StudySMART — grants for the message-forward admin client + the silent-help list (Wave 33 Job A, Dec 10 2026).
-- Apply in the Supabase SQL editor. Safe to re-run (GRANT is idempotent).
-- The parent applies it live; nothing in this file is applied by the agent.
--
-- WHY THIS EXISTS (live defects proven Dec 10, Vercel runtime logs):
--   1. POST /api/messages/forward failed at its FIRST admin-client call with
--      "[messages/forward] service-role key rejected by PostgREST: permission denied for table group_chats" (42501),
--      at 07:53-07:56 and again at 13:38:50 / 13:39:16 on the 6e27faf deployment — AFTER the
--      SUPABASE_SERVICE_ROLE_KEY value was corrected in Vercel. The outbox (message_email_forwards) stayed at 0 rows
--      after B's DM to A, a group message in "Test Group ABC", B-68 DM replies, and a "Message your teacher" message.
--   2. GET /api/silent-help failed every ~30s with "[/api/silent-help] list failed: permission denied for table
--      silent_help_alerts" (42501).
--
-- ROOT CAUSE (grants, not RLS, not the key alone):
--   Postgres checks the table GRANT before row-level security: with no GRANT, even a perfect policy is never reached,
--   and the error is 42501 "permission denied for table ...". This project has hit the same gap before — migration 0014
--   documents the Nov 29 feedback-table 42501, fixed by granting the tables to `authenticated` by hand.
--   The gap here is that NO migration ever granted these tables to the role the route actually uses:
--     - group_chats / group_chat_members / group_chat_messages: migration 0014 granted them to `authenticated` ONLY.
--       The forward route reads group_chats + group_chat_members through the SERVICE-ROLE client, which has no grant.
--     - profiles: migration 0014 granted SELECT to anon/authenticated only. The forward route reads the sender profile
--       + recipient prefs through the service-role client, which has no grant.
--     - message_email_forwards: migration 0052 granted it to NOBODY. Its comment ("the service role also holds full
--       grants on public tables by default in Supabase, so no grant is needed here") was true under the OLD Supabase
--       default and is false now: Supabase stopped auto-granting new public tables — new projects since May 30 2026,
--       all existing projects Oct 30 2026. This project was created after May 30, so NOTHING here was ever auto-granted.
--       A genuine service key bypasses RLS but still needs a table GRANT, like every other role — so a 42501 from the
--       admin client does NOT prove the key is wrong; it proves wrong key OR missing grant, and only the decoded role
--       claim (lib/supabase.ts getServiceRoleKeyRole, logged once per instance) tells them apart.
--     - silent_help_alerts: migration 0017 granted it to NOBODY at all. The silent-help route reads + writes with the
--       ANON client, so every dashboard poll failed with 42501. Independent of the service key entirely.
--   Consequence: fixing the Vercel key value alone CANNOT restore the outbox — with a perfect service key the group load
--   still 42501s, then the profiles reads, then the outbox insert. Both the key value AND these grants must be right.
--   (The key value is settled separately, live, by the role-claim diagnostic: the Vercel log must read
--   "[supabase] service-role key role: service_role". If it reads "anon", re-do the Vercel env update.)
--
-- WHAT IS GRANTED: exactly what each route's client already needs, nothing more. RLS still gates every row — a GRANT
-- only lets the role reach the table at all. No grant to `anon` on the forward tables: the outbox stays server-only
-- (RLS on, no policies for anon/authenticated), and group reads stay member-gated by policy.
-- No sequence grants are needed: every id here defaults to gen_random_uuid(), none is a serial/identity column.

-- /api/messages/forward reads these through the service-role client: SELECT only.
-- (group_chat_messages needs nothing new: the route reads the message as the CALLER, and `authenticated` already
-- has SELECT on it from migration 0014.)
grant select on public.group_chats to service_role;
grant select on public.group_chat_members to service_role;
grant select on public.profiles to service_role;

-- The outbox: the service-role client upserts rows (INSERT + the .select() back, so SELECT) and marks them
-- sent/pending/failed (UPDATE). Server-only by RLS design — service_role is the only writer.
grant select, insert, update on public.message_email_forwards to service_role;

-- /api/silent-help runs on the ANON client (the student button posts signed-out; the teacher dashboard polls the list):
-- SELECT for the list, INSERT for the alert. UPDATE is deliberately NOT granted: no shipped code resolves an alert yet
-- (the staff-resolve policy in 0017 exists for a future path), and an unexercised grant is not added.
-- The 0017 RLS policies still gate every row: anon sees only school-less alerts, staff see their school's.
grant select, insert on public.silent_help_alerts to anon, authenticated;
