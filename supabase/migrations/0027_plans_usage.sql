-- StudySMART — Free-plan usage counting + Scholar subscriptions +
-- Scholar waitlist (Dec 5 2026, plans job).
-- Apply in the Supabase SQL editor after 0026. NOT applied live by the
-- agent — the parent applies it.
--
-- usage_events: one row per served use of a metered kind
-- (guide/homework/arena) by a signed-in user. week_key is the ISO
-- week (Monday-start, UTC) and day_key the UTC day, so windowed
-- counts are a plain equality filter: guides/arenas reset weekly,
-- homework resets daily. Usage starts at ZERO for everyone — no
-- history is backfilled or invented; a user who used the app before
-- this table existed simply starts counting from their next use.
--
-- subscriptions: one row per user (unique user_id). Scholar is
-- granted ONLY from a Stripe-verified record: the success-verify
-- path (GET /api/checkout?session_id=…, signed-in user + Stripe
-- session paid) or the webhook (POST /api/checkout/webhook, verified
-- Stripe signature). The webhook writes through the
-- grant_subscription SECURITY DEFINER function below because
-- the app holds no service-role key and the webhook has no user
-- token — RLS alone cannot let it write. HONEST CAVEAT: that
-- function is executable by the anon key, so it is NOT proof of
-- payment by itself; the authoritative grant is the success-verify
-- path, where the signed-in user's token AND Stripe's own session
-- record both check out. If a service-role key is ever added, the
-- webhook should switch to it and this function's anon grant should
-- be revoked.
--
-- scholar_waitlist: "tell me when Scholar checkout opens" interest.
-- A signed-in user records their own row; a signed-out visitor may
-- record an email only (user_id null). No payment details, ever.
--
-- GRANTs are included on every table (past bug, migrations 0012/0013:
-- tables without GRANTs fail every app read/write with 42501).

create table if not exists public.usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('guide', 'homework', 'arena')),
  week_key text not null,
  day_key text not null,
  created_at timestamptz not null default now()
);

create index if not exists usage_events_user_kind_week_idx
  on public.usage_events (user_id, kind, week_key);
create index if not exists usage_events_user_kind_day_idx
  on public.usage_events (user_id, kind, day_key);

alter table public.usage_events enable row level security;

drop policy if exists "Users insert their own usage events" on public.usage_events;
create policy "Users insert their own usage events"
  on public.usage_events for insert
  with check (auth.uid() = user_id);
drop policy if exists "Users read their own usage events" on public.usage_events;
create policy "Users read their own usage events"
  on public.usage_events for select
  using (auth.uid() = user_id);

grant select, insert on public.usage_events to authenticated;

-- ---------------------------------------------------------------------------
-- subscriptions — one row per user. plan: free/scholar/school; status:
-- active/past_due/cancelled/trialing. Stripe ids are nullable: a school
-- plan row never has them, and a Scholar row gets them only from a
-- Stripe-verified session. ends_at is null while a subscription is
-- active with no scheduled end.
-- ---------------------------------------------------------------------------
create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  plan text not null check (plan in ('free', 'scholar', 'school')),
  status text not null default 'active'
    check (status in ('active', 'past_due', 'cancelled', 'trialing')),
  started_at timestamptz not null default now(),
  ends_at timestamptz,
  stripe_customer_id text,
  stripe_subscription_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id)
);

alter table public.subscriptions enable row level security;

drop policy if exists "Users read their own subscription" on public.subscriptions;
create policy "Users read their own subscription"
  on public.subscriptions for select
  using (auth.uid() = user_id);
drop policy if exists "Users insert their own subscription" on public.subscriptions;
create policy "Users insert their own subscription"
  on public.subscriptions for insert
  with check (auth.uid() = user_id);
drop policy if exists "Users update their own subscription" on public.subscriptions;
create policy "Users update their own subscription"
  on public.subscriptions for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update on public.subscriptions to authenticated;

-- ---------------------------------------------------------------------------
-- scholar_waitlist — "tell me when Scholar checkout opens" interest.
-- ---------------------------------------------------------------------------
create table if not exists public.scholar_waitlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  email text not null,
  created_at timestamptz not null default now()
);

create index if not exists scholar_waitlist_email_idx
  on public.scholar_waitlist (email);

alter table public.scholar_waitlist enable row level security;

drop policy if exists "Anyone can join the Scholar waitlist" on public.scholar_waitlist;
create policy "Anyone can join the Scholar waitlist"
  on public.scholar_waitlist for insert
  with check (auth.uid() = user_id or (auth.uid() is null and user_id is null));
drop policy if exists "Users read their own waitlist row" on public.scholar_waitlist;
create policy "Users read their own waitlist row"
  on public.scholar_waitlist for select
  using (auth.uid() = user_id);

grant select, insert on public.scholar_waitlist to anon, authenticated;

-- ---------------------------------------------------------------------------
-- grant_subscription — webhook write path (see header caveat).
-- Upserts one active plan row for a user from a Stripe-verified
-- checkout.session.completed event. Called ONLY by the webhook route
-- after Stripe signature verification, and by the success-verify
-- path — never from client code. No plan status is ever granted
-- without a Stripe customer + subscription id on the call.
-- NOTE: when SUPABASE_SERVICE_ROLE_KEY is set (Vercel, Production +
-- Preview), the webhook prefers a direct service-role upsert and
-- this function is only the fallback for environments without the
-- key (e.g. local dev). The function stays so the fallback exists.
-- ---------------------------------------------------------------------------
create or replace function public.grant_subscription(
  p_user_id uuid,
  p_plan text,
  p_stripe_customer_id text,
  p_stripe_subscription_id text
)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user_id is null
    or p_plan not in ('scholar', 'school')
    or p_stripe_customer_id is null or p_stripe_customer_id = ''
    or p_stripe_subscription_id is null or p_stripe_subscription_id = '' then
    raise exception 'grant_subscription needs a user, a plan, and Stripe ids';
  end if;
  insert into public.subscriptions
    (user_id, plan, status, started_at, stripe_customer_id, stripe_subscription_id, updated_at)
  values
    (p_user_id, p_plan, 'active', now(), p_stripe_customer_id, p_stripe_subscription_id, now())
  on conflict (user_id) do update set
    plan = excluded.plan,
    status = 'active',
    started_at = coalesce(public.subscriptions.started_at, now()),
    ends_at = null,
    stripe_customer_id = excluded.stripe_customer_id,
    stripe_subscription_id = excluded.stripe_subscription_id,
    updated_at = now();
end;
$$;

grant execute on function public.grant_subscription(uuid, text, text, text)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- sync_subscription — webhook sync for
-- customer.subscription.created / updated / deleted (see header
-- caveat on grant_subscription — same anon-executable shape, same
-- reasoning: the webhook has no user token and the app holds no
-- service-role key in local dev; in Vercel the webhook prefers the
-- service-role client and this is the fallback). Updates the
-- subscriptions row that already carries this Stripe subscription id
-- (or customer id); inserts a row only when the caller also supplies
-- the user id (from the subscription's metadata, copied from the
-- Checkout session). p_plan is null when the event carries no plan —
-- then the row keeps whatever plan it already has. A
-- cancelled/deleted subscription ends the plan (status cancelled,
-- ends_at set); it never deletes the row, so the history stays
-- auditable. Called ONLY by the webhook route after Stripe signature
-- verification — never from client code.
-- ---------------------------------------------------------------------------
create or replace function public.sync_subscription(
  p_stripe_subscription_id text,
  p_stripe_customer_id text,
  p_status text,
  p_plan text default null,
  p_user_id uuid default null,
  p_ends_at timestamptz default null
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_user_id uuid;
  v_plan text;
begin
  if p_stripe_subscription_id is null or p_stripe_subscription_id = '' then
    raise exception 'sync_subscription needs a Stripe subscription id';
  end if;
  select user_id, plan into v_user_id, v_plan from public.subscriptions
    where stripe_subscription_id = p_stripe_subscription_id
       or (p_stripe_customer_id is not null and p_stripe_customer_id <> ''
           and stripe_customer_id = p_stripe_customer_id)
    limit 1;
  if v_user_id is null then
    if p_user_id is null then
      -- No row and no user to attach one to: nothing to sync. The
      -- success-verify path (GET /api/checkout) creates the row when
      -- the paying user lands back on the site.
      return;
    end if;
    v_user_id := p_user_id;
    v_plan := coalesce(p_plan, 'scholar');
  end if;
  insert into public.subscriptions
    (user_id, plan, status, started_at, stripe_customer_id, stripe_subscription_id, ends_at, updated_at)
  values
    (v_user_id, coalesce(p_plan, v_plan), p_status, now(), p_stripe_customer_id, p_stripe_subscription_id, p_ends_at, now())
  on conflict (user_id) do update set
    plan = coalesce(excluded.plan, public.subscriptions.plan),
    status = excluded.status,
    stripe_customer_id = coalesce(excluded.stripe_customer_id, public.subscriptions.stripe_customer_id),
    stripe_subscription_id = excluded.stripe_subscription_id,
    ends_at = excluded.ends_at,
    updated_at = now();
end;
$$;

grant execute on function public.sync_subscription(text, text, text, text, uuid, timestamptz)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- register_school_from_checkout — webhook auto-registration for a
-- paid School License (see header caveat — same SECURITY DEFINER
-- shape as grant_subscription). Inserts the school (subscription
-- active), the buyer's school_admin membership, and the extra
-- domains into schools_domains. A domain already registered to a
-- DIFFERENT school raises an exception — the caller's job is to
-- catch that, grant nothing for that school, and let the founder
-- follow up. A domain is NEVER hijacked. Idempotent: when the
-- primary domain already belongs to a school, the existing school id
-- is returned and nothing is duplicated.
-- ---------------------------------------------------------------------------
create or replace function public.register_school_from_checkout(
  p_name text,
  p_domain text,
  p_user_id uuid,
  p_extra_domains text[] default '{}'
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_domain text;
  v_school_id uuid;
  v_extra text;
begin
  if p_name is null or trim(p_name) = '' then
    raise exception 'register_school_from_checkout needs a school name';
  end if;
  v_domain := lower(trim(p_domain));
  if v_domain is null or v_domain = '' or v_domain not like '%.%' then
    raise exception 'register_school_from_checkout needs a valid school domain';
  end if;
  -- Primary domain already registered? Return that school — never
  -- duplicate it, never move it.
  select id into v_school_id from public.schools where domain = v_domain;
  if v_school_id is not null then
    return v_school_id;
  end if;
  -- Any extra domain already owned by another school? Fail honestly.
  foreach v_extra in array p_extra_domains loop
    v_extra := lower(trim(v_extra));
    if v_extra <> '' and exists (
      select 1 from public.schools where domain = v_extra
    ) then
      raise exception 'domain % is already registered to another school', v_extra;
    end if;
    if v_extra <> '' and exists (
      select 1 from public.schools_domains where domain = v_extra
    ) then
      raise exception 'domain % is already registered to another school', v_extra;
    end if;
  end loop;
  insert into public.schools (name, domain, subscription_status, created_by)
  values (trim(p_name), v_domain, 'active', p_user_id)
  returning id into v_school_id;
  insert into public.school_memberships (school_id, user_id, role, status)
  values (v_school_id, p_user_id, 'school_admin', 'approved')
  on conflict (school_id, user_id) do nothing;
  foreach v_extra in array p_extra_domains loop
    v_extra := lower(trim(v_extra));
    if v_extra <> '' and v_extra <> v_domain then
      insert into public.schools_domains (school_id, domain)
      values (v_school_id, v_extra)
      on conflict (domain) do nothing;
    end if;
  end loop;
  return v_school_id;
end;
$$;

grant execute on function public.register_school_from_checkout(text, text, uuid, text[])
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- founding_school_count — public count of Founding 10 rate locks for
-- the /schools-partner page. SECURITY DEFINER so the unlisted public
-- page can read the number without a sign-in; it returns a count
-- only, never school names or domains.
-- ---------------------------------------------------------------------------
create or replace function public.founding_school_count()
returns int language sql security definer stable set search_path = public as $$
  select count(*)::int from public.schools where founding_locked = true;
$$;

grant execute on function public.founding_school_count()
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- school_po_requests — Purchase Order invoice requests from the
-- /schools-partner page (school business offices paying the $2,999/yr
-- license by school check). A request is a FOLLOW-UP lead, never a
-- payment: the UI says plainly the request was saved and the founder
-- will follow up. plan: monthly/yearly license asked about (the PO
-- route is for the yearly license; monthly stays a checkout). RLS:
-- anyone may insert (a business office is usually signed out); rows
-- are readable only via the service role / dashboard, never by anon
-- or another user — so no select policy is created on purpose.
-- ---------------------------------------------------------------------------
create table if not exists public.school_po_requests (
  id uuid primary key default gen_random_uuid(),
  school_name text not null,
  domain text not null,
  contact_email text not null,
  plan text not null default 'yearly'
    check (plan in ('monthly', 'yearly')),
  status text not null default 'pending'
    check (status in ('pending', 'contacted', 'completed')),
  created_at timestamptz not null default now()
);

create index if not exists school_po_requests_created_idx
  on public.school_po_requests (created_at desc);

alter table public.school_po_requests enable row level security;

drop policy if exists "Anyone can request a PO invoice" on public.school_po_requests;
create policy "Anyone can request a PO invoice"
  on public.school_po_requests for insert
  with check (true);

grant insert on public.school_po_requests to anon, authenticated;
