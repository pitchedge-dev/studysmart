-- StudySMART — Wave 47: Master Access Code Database (Dec 12 2026).
-- FILE ONLY: parent applies live after 0077.
--
-- access_codes is the permanent registry for every code the
-- platform issues (school pilot sets STU/TCH/ADM/TECH, Scholar SCH,
-- family FAM-PAR/FAM-KID mirrors). Legacy tables (school_role_codes,
-- scholar_access_codes, family_groups codes) keep working as
-- fallback; new pilot sets live here.
--
-- 30-DAY RULE: a school pilot set (4 codes, same set_id) starts its
-- exact 720-hour countdown when the FIRST of the 4 is redeemed.
-- redeem_access_code() stamps activated_at/expires_at on ALL FOUR
-- rows in one transaction. Expiry is enforced check-on-redeem/read
-- (now() >= expires_at) plus expire_access_codes() swept by the
-- daily cron (Vercel Hobby = 1 cron/day; hourly sweep is not
-- possible on Hobby, check-on-read makes the boundary exact anyway).
-- Paid schools (metadata.paid = true / status 'paid') never expire.
--
-- MULTI-ACCOUNT: STU/ADM/TECH unlimited, TCH max_redemptions=5
-- during pilot (lifted when paid), SCH max_redemptions=1.
-- code_redemptions tracks every linked account (unique code+user).
--
-- RLS: service-role only, no anon/authenticated policies — codes
-- must never be enumerable. Redemption goes through the
-- SECURITY DEFINER RPC with one exact code. GRANTs explicit (42501
-- lesson). Idempotent / re-runnable.

create table if not exists public.access_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  type text not null check (type in
    ('stu','tch','adm','tech','sch','fam-par','fam-kid')),
  -- Pilot sets: the 4 codes of one school share set_id.
  set_id uuid,
  school_id uuid references public.schools (id) on delete set null,
  school_name text,
  outreach_school_id uuid,
  status text not null default 'active'
    check (status in ('active','expired','revoked','paid')),
  activated_at timestamptz,
  expires_at timestamptz,
  max_redemptions int check (max_redemptions is null or max_redemptions > 0),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists access_codes_set_idx on public.access_codes (set_id);
create index if not exists access_codes_school_idx on public.access_codes (school_id);
create index if not exists access_codes_school_name_idx
  on public.access_codes (lower(school_name));
create index if not exists access_codes_expiry_idx
  on public.access_codes (status, expires_at);
-- One live pilot code per school+type (revoked/expired may be reissued).
create unique index if not exists access_codes_pilot_unique
  on public.access_codes (lower(school_name), type)
  where type in ('stu','tch','adm','tech') and status in ('active','paid');

create table if not exists public.code_redemptions (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references public.access_codes (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null,
  linked_at timestamptz not null default now(),
  unique (code_id, user_id)
);
create index if not exists code_redemptions_code_idx
  on public.code_redemptions (code_id);
create index if not exists code_redemptions_user_idx
  on public.code_redemptions (user_id);

alter table public.access_codes enable row level security;
alter table public.code_redemptions enable row level security;
revoke all on public.access_codes from anon, authenticated;
revoke all on public.code_redemptions from anon, authenticated;
grant select, insert, update, delete
  on public.access_codes, public.code_redemptions to service_role;

-- ---------------------------------------------------------------------------
-- redeem_access_code(p_code): server-validated redemption for the
-- signed-in caller. Returns jsonb {ok, reason, type, role,
-- school_id, school_name, expires_at, already_linked}.
-- ---------------------------------------------------------------------------
create or replace function public.redeem_access_code(p_code text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(btrim(coalesce(p_code, '')));
  c public.access_codes%rowtype;
  v_role text;
  v_count int;
  v_already boolean;
  v_school_id uuid;
  v_domain text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not-signed-in');
  end if;
  select * into c from public.access_codes where code = v_code for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-recognised');
  end if;
  if c.status = 'revoked' then
    return jsonb_build_object('ok', false, 'reason', 'revoked');
  end if;
  -- Check-on-redeem expiry: exact 30-day boundary, paid never expires.
  if c.status <> 'paid' and c.expires_at is not null and now() >= c.expires_at then
    update public.access_codes set status = 'expired', updated_at = now()
      where set_id is not distinct from c.set_id
        and (c.set_id is not null or id = c.id) and status = 'active';
    return jsonb_build_object('ok', false, 'reason', 'pilot-expired',
      'school_name', c.school_name, 'expires_at', c.expires_at);
  end if;
  if c.status = 'expired' then
    return jsonb_build_object('ok', false, 'reason', 'pilot-expired',
      'school_name', c.school_name, 'expires_at', c.expires_at);
  end if;

  v_role := case c.type
    when 'stu' then 'student' when 'tch' then 'teacher'
    when 'adm' then 'administration' when 'tech' then 'tech_department'
    when 'sch' then 'student' when 'fam-par' then 'parent'
    else 'child' end;

  select exists(select 1 from public.code_redemptions
    where code_id = c.id and user_id = v_uid) into v_already;

  if not v_already and c.max_redemptions is not null
     and not (c.type = 'tch' and c.status = 'paid') then
    select count(*) into v_count from public.code_redemptions
      where code_id = c.id;
    if v_count >= c.max_redemptions then
      return jsonb_build_object('ok', false,
        'reason', case when c.type = 'sch' then 'code-already-used'
                       else 'seat-cap-reached' end,
        'school_name', c.school_name);
    end if;
  end if;

  -- First activation of ANY pilot code starts the synced 30 days.
  if c.type in ('stu','tch','adm','tech') and c.activated_at is null
     and c.status = 'active' then
    update public.access_codes
      set activated_at = now(),
          expires_at = now() + interval '30 days',
          updated_at = now()
      where set_id = c.set_id and status = 'active';
    select * into c from public.access_codes where id = c.id;
  end if;

  -- Outreach pilot sets pre-date a schools row: create/link it on
  -- first redeem (domain from metadata; never hijack another name's
  -- domain — on conflict reuse that school).
  v_school_id := c.school_id;
  if v_school_id is null and c.type in ('stu','tch','adm','tech') then
    v_domain := lower(nullif(btrim(coalesce(c.metadata->>'domain','')), ''));
    if v_domain is not null and c.school_name is not null then
      insert into public.schools (name, domain, subscription_status,
        pilot_redeemed_at)
      values (c.school_name, v_domain, 'pilot', now())
      on conflict (domain) do update
        set pilot_redeemed_at = coalesce(public.schools.pilot_redeemed_at, now())
      returning id into v_school_id;
      update public.access_codes set school_id = v_school_id,
        updated_at = now() where set_id = c.set_id;
    end if;
  end if;

  insert into public.code_redemptions (code_id, user_id, role)
  values (c.id, v_uid, v_role)
  on conflict (code_id, user_id) do nothing;

  return jsonb_build_object('ok', true, 'type', c.type, 'role', v_role,
    'school_id', v_school_id, 'school_name', c.school_name,
    'expires_at', c.expires_at, 'already_linked', v_already);
end;
$$;
grant execute on function public.redeem_access_code(text) to authenticated;

-- Daily sweep (also safe hourly): mark due pilot sets expired.
create or replace function public.expire_access_codes()
returns int
language plpgsql security definer set search_path = public
as $$
declare v_n int;
begin
  update public.access_codes set status = 'expired', updated_at = now()
    where status = 'active' and expires_at is not null
      and now() >= expires_at;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.expire_access_codes() from anon, authenticated;
grant execute on function public.expire_access_codes() to service_role;

notify pgrst, 'reload schema';

-- Stored outreach templates (steps 1-3): append the 4-code block
-- once (founder directive Wave 47; rest of wording untouched).
-- Renderer strips the block if codes are ever missing.
update public.outreach_templates
set body = body || E'\n\nYour school''s 4 role codes (each person uses their own — the 30 days start when the first code is activated):\nYour School''s Administration Code: {{AdminCode}}\nYour School''s Tech Department Code: {{TechCode}}\nYour School''s Teacher Code: {{TeacherCode}}\nYour School''s Student Code: {{StudentCode}}'
where step in (1, 2, 3) and body not like '%{{StudentCode}}%';
