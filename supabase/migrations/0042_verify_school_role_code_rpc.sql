-- StudySMART — School role-code lookup RPC (Wave 12, Dec 7 2026).
-- Apply in the Supabase SQL editor after 0041. NOT applied live by the
-- agent — the parent applies it.
--
-- WHY THIS EXISTS: /api/onboarding/verify-role-code used to read
-- school_role_codes with the service-role key
-- (SUPABASE_SERVICE_ROLE_KEY). The Dec 7 preview re-test showed the
-- check failing with a generic "can't be checked right now" three
-- times in a row — the key was typed into Vercel by hand on Dec 5
-- and may be mistyped or Production-only, and the route cannot tell
-- "key missing" from "database error" from the outside. The route
-- now calls verify_school_role_code() below through the public/anon
-- client instead, so code checks work with no service key at all;
-- the service-role lookup stays in the route only as a fallback for
-- the window before this migration is applied live.
--
-- SECURITY MODEL — read the whole function before changing it:
--   - SECURITY DEFINER: the function runs as its owner and bypasses
--     RLS, because school_role_codes is service-role-only by design
--     (migration 0037: no select policy for authenticated users, so
--     a signed-in client can never list a school's codes).
--   - It takes ONE exact code and returns ONLY that code's row (or
--     nothing). It never lists codes, takes no wildcard, and does
--     no pattern match — the lookup is `code = upper(btrim(p_code))`
--     only. The code value itself is NOT in the output: the caller
--     already knows the code it typed, and stored codes are never
--     returned.
--   - The school columns (name / subscription_status /
--     pilot_redeemed_at) ride along so the route can run the 30-day
--     expiry check (lib/roleCodes.ts roleCodeExpiryReason) without a
--     second query.
--   - `set search_path = public` (same as redeem_teacher_invite in
--     0028): a SECURITY DEFINER function must not resolve names
--     through the caller's search_path.
--   - Granted to anon + authenticated: the verify route calls it
--     through the anon client (the wizard sends no bearer token to
--     that route), and /complete calls school_exists() through the
--     signed-in user's client.
--
-- school_exists(p_school_id) is the same idea for /complete: that
-- route only has a school id (no code), and needs to confirm the
-- school exists without the service key. It returns a single
-- boolean — a UUID is not guessable, and no school data leaves the
-- database. (The route falls back to a direct schools select
-- through the signed-in client — RLS "Signed-in users can read
-- schools", migration 0016 — when this function is not live yet.)

-- ---------------------------------------------------------------------------
-- verify_school_role_code(p_code) -> one row (or no rows).
-- ---------------------------------------------------------------------------
create or replace function public.verify_school_role_code(p_code text)
returns table (
  school_id uuid,
  role text,
  kind text,
  expires_at timestamptz,
  school_name text,
  subscription_status text,
  pilot_redeemed_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select
    c.school_id,
    c.role,
    c.kind,
    c.expires_at,
    s.name,
    s.subscription_status,
    s.pilot_redeemed_at
  from public.school_role_codes c
  join public.schools s on s.id = c.school_id
  where c.code = upper(btrim(p_code))
  limit 1;
$$;

grant execute on function public.verify_school_role_code(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- school_exists(p_school_id) -> boolean.
-- ---------------------------------------------------------------------------
create or replace function public.school_exists(p_school_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.schools where id = p_school_id);
$$;

grant execute on function public.school_exists(uuid) to anon, authenticated;
