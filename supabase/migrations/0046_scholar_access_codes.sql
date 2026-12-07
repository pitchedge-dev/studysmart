-- StudySMART — Scholar access codes (Wave 14 Job 1, Dec 7 2026).
-- Apply in the Supabase SQL editor after 0045. The parent applies
-- it live; nothing in this file is applied by the agent.
--
-- scholar_access_codes: one row per Scholar access code.
--   code                  SCHOLAR-XXXX-XXXX (unique, upper-case)
--   plan                  always 'scholar' (the table holds Scholar
--                         codes only — school codes live in
--                         school_role_codes, migration 0037)
--   status                unused → redeemed (one use, ever)
--   redeemed_by / redeemed_at   who used it, when (null until used)
--   source                'owner' (the owner's own code) or
--                         'checkout' (one code per paid Scholar
--                         subscription, issued by the Stripe webhook
--                         or the success-page backstop)
--   stripe_subscription_id      checkout codes only — one code per
--                         subscription (partial unique index), so
--                         the issue path is idempotent.
--
-- Writes go ONLY through the two SECURITY DEFINER functions below
-- — there is no insert/update/delete policy for users, so a client
-- can never invent a code row or redeem a code except by calling
-- redeem_scholar_code with a real unused code. Reads: a user reads
-- their own redeemed codes, plus checkout codes issued against
-- their own Stripe subscription (so the success page can show the
-- buyer their code).
--
-- OWNER CODE SEED — PARENT LIVE STEP, NOT IN THIS FILE: the owner's
-- own Scholar code value is NEVER committed anywhere (not here, not
-- in a commit message). The parent inserts it in the SQL editor
-- after applying this migration:
--   insert into public.scholar_access_codes (code, plan, status, source)
--   values ('SCHOLAR-....-....', 'scholar', 'unused', 'owner');
-- (The coordinator's report carries the value + this statement.)
--
-- GRANTs are included on every table/function (past bug, migrations
-- 0012/0013: objects without GRANTs fail every app call with 42501).

create table if not exists public.scholar_access_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  plan text not null default 'scholar' check (plan = 'scholar'),
  status text not null default 'unused'
    check (status in ('unused', 'redeemed')),
  redeemed_by uuid references auth.users (id) on delete set null,
  redeemed_at timestamptz,
  created_at timestamptz not null default now(),
  source text not null check (source in ('owner', 'checkout')),
  stripe_subscription_id text
);

-- One code per paid subscription (NULLs — owner codes — are
-- exempt: a unique index treats NULL as distinct, so any number of
-- owner codes may exist while each subscription still gets exactly
-- one).
create unique index if not exists scholar_access_codes_subscription_idx
  on public.scholar_access_codes (stripe_subscription_id)
  where stripe_subscription_id is not null;

create index if not exists scholar_access_codes_code_idx
  on public.scholar_access_codes (code);

alter table public.scholar_access_codes enable row level security;

drop policy if exists "Users read their own scholar codes" on public.scholar_access_codes;
create policy "Users read their own scholar codes"
  on public.scholar_access_codes for select
  using (
    auth.uid() = redeemed_by
    or (
      source = 'checkout'
      and stripe_subscription_id is not null
      and stripe_subscription_id in (
        select stripe_subscription_id from public.subscriptions
        where user_id = auth.uid()
      )
    )
  );
-- Deliberately NO insert / update / delete policy: all writes go
-- through redeem_scholar_code / issue_scholar_code_for_subscription
-- below (SECURITY DEFINER), or the service role (webhook).

grant select on public.scholar_access_codes to authenticated;

-- ---------------------------------------------------------------------------
-- redeem_scholar_code — redeem one unused code for Scholar.
-- Called ONLY by POST /api/scholar-code/redeem with the signed-in
-- user's own token. Returns { ok: true } or { ok: false, reason }:
--   not-recognised   no such code
--   already-redeemed the code was already used (by anyone)
--   already-scholar  this account already has active Scholar — the
--                    code is NOT consumed
--   already-school   this account already has an active School
--                    License (which includes Scholar) — the code
--                    is NOT consumed, and the School row is never
--                    overwritten by a Scholar grant
--   redeem-failed    no signed-in user (or any other failure)
-- A successful redeem marks the code redeemed AND upserts the
-- subscriptions row (plan scholar, status active) in the same
-- transaction — the code and the plan can never disagree. The row
-- carries no Stripe ids: the code itself is the proof (owner code
-- seeded by the parent, checkout code issued only against a
-- Stripe-verified subscription). A later Stripe purchase overwrites
-- the row with its Stripe ids; a later subscription sync never
-- touches it (it has no stripe_subscription_id to match).
-- ---------------------------------------------------------------------------
create or replace function public.redeem_scholar_code(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_row public.scholar_access_codes%ROWTYPE;
  v_uid uuid;
  v_code text;
begin
  v_uid := auth.uid();
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'redeem-failed');
  end if;
  -- Already covered? Never consume a code the user does not need.
  if exists (
    select 1 from public.subscriptions
    where user_id = v_uid and plan = 'scholar'
      and status in ('active', 'trialing')
  ) then
    return jsonb_build_object('ok', false, 'reason', 'already-scholar');
  end if;
  if exists (
    select 1 from public.subscriptions
    where user_id = v_uid and plan = 'school'
      and status in ('active', 'trialing')
  ) then
    return jsonb_build_object('ok', false, 'reason', 'already-school');
  end if;
  v_code := upper(trim(coalesce(p_code, '')));
  if v_code = '' then
    return jsonb_build_object('ok', false, 'reason', 'not-recognised');
  end if;
  select * into v_row from public.scholar_access_codes
    where code = v_code for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-recognised');
  end if;
  if v_row.status = 'redeemed' then
    return jsonb_build_object('ok', false, 'reason', 'already-redeemed');
  end if;
  update public.scholar_access_codes
    set status = 'redeemed', redeemed_by = v_uid, redeemed_at = now()
    where id = v_row.id;
  insert into public.subscriptions (user_id, plan, status, started_at)
  values (v_uid, 'scholar', 'active', now())
  on conflict (user_id) do update set
    plan = 'scholar',
    status = 'active',
    ends_at = null,
    updated_at = now();
  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.redeem_scholar_code(text) to authenticated;

-- ---------------------------------------------------------------------------
-- issue_scholar_code_for_subscription — one spare Scholar code per
-- paid Scholar subscription. Called by GET /api/scholar-code (the
-- success-page backstop) with the SIGNED-IN user's own token.
--
--   - Only the user themself may call it for their own user id:
--     auth.uid() must equal p_user_id. The webhook (no user token)
--     does NOT use this function — it inserts via the service role
--     (see lib/checkout.ts issueScholarCode dep).
--   - The subscription must be a Stripe-verified ACTIVE Scholar
--     subscription belonging to this user (plan scholar, status
--     active/trialing, matching stripe_subscription_id). A Free
--     row, a cancelled row, or a school row issues nothing.
--   - Idempotent: when a code already exists for the subscription
--     it is returned unchanged — one code per subscription, ever.
--   - The code is generated here, in the database, from the
--     unambiguous alphabet (no 0/O, no 1/I); a collision retries
--     (the unique constraint is the backstop).
-- Returns the code, or null when nothing may be issued.
-- ---------------------------------------------------------------------------
create or replace function public.issue_scholar_code_for_subscription(
  p_user_id uuid,
  p_subscription_id text
)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_existing text;
  v_code text;
  v_attempts int := 0;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then
    return null;
  end if;
  if p_subscription_id is null or p_subscription_id = '' then
    return null;
  end if;
  if not exists (
    select 1 from public.subscriptions
    where user_id = p_user_id
      and plan = 'scholar'
      and status in ('active', 'trialing')
      and stripe_subscription_id = p_subscription_id
  ) then
    return null;
  end if;
  select code into v_existing from public.scholar_access_codes
    where stripe_subscription_id = p_subscription_id
    limit 1;
  if v_existing is not null then
    return v_existing;
  end if;
  loop
    v_attempts := v_attempts + 1;
    if v_attempts > 10 then
      return null;
    end if;
    select 'SCHOLAR-' || substr(chars, 1, 4) || '-' || substr(chars, 5, 4)
      into v_code
    from (
      select string_agg(
        substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1),
        ''
      ) as chars
      from generate_series(1, 8)
    ) s;
    begin
      insert into public.scholar_access_codes
        (code, plan, status, source, stripe_subscription_id)
      values (v_code, 'scholar', 'unused', 'checkout', p_subscription_id);
      return v_code;
    exception when unique_violation then
      continue;
    end;
  end loop;
end;
$$;

grant execute on function public.issue_scholar_code_for_subscription(uuid, text)
  to authenticated;
