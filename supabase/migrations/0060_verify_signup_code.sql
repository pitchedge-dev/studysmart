-- StudySMART — sign-up code pre-check (Wave 39 Job C, Dec 12 2026).
-- Apply in the Supabase SQL editor after 0059. The parent applies
-- it live; nothing in this file is applied by the agent. Until it
-- is applied, POST /api/signup-code/verify falls back to a
-- service-role table lookup, and fails closed (no account created
-- with an unchecked code) when neither path is available.
--
-- verify_signup_code(p_code): read-only "does this exact code
-- exist and is it still unused?" for the two sign-up code kinds
-- that had no pre-creation check (role codes already have
-- verify_school_role_code, migration 0042):
--   SCHOLAR-XXXX-XXXX  scholar_access_codes (0046), status unused
--   {PREFIX}-VIP30     school_vip_codes (0016), redeemed_at null
-- Anything else returns false.
--
-- It NEVER consumes or reserves the code — no update anywhere in
-- this function. The code still binds/redeems after the account
-- exists (redeem_scholar_code / pilot-redeem). Race: another
-- account could redeem a single-use code between the check and
-- account creation; the post-creation redeem then fails plainly.
-- Acceptable, and better than reserving codes for accounts that
-- may never be created.
--
-- Returns a bare boolean for one exact code: no row, no school,
-- no owner details, and unknown vs already-used are
-- indistinguishable, so existence is never leaked beyond the
-- yes/no the sign-up form itself needs. Neither table is
-- anon-readable by design (0046 own-rows-only, 0016 signed-in
-- only), which is why this SECURITY DEFINER function exists.
--
-- GRANTs are included (past bug, migrations 0012/0013: objects
-- without GRANTs fail every app call with 42501).

create or replace function public.verify_signup_code(p_code text)
returns boolean
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_code text := upper(trim(coalesce(p_code, '')));
begin
  if v_code like 'SCHOLAR-%' then
    return exists (
      select 1 from public.scholar_access_codes
      where code = v_code and status = 'unused'
    );
  end if;
  if v_code like '%-VIP30' then
    return exists (
      select 1 from public.school_vip_codes
      where code = v_code and redeemed_at is null
    );
  end if;
  return false;
end;
$$;

revoke all on function public.verify_signup_code(text) from public;
grant execute on function public.verify_signup_code(text) to anon;
grant execute on function public.verify_signup_code(text) to authenticated;
