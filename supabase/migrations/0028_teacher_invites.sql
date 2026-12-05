-- StudySMART — Teacher invite codes (Dec 5 2026).
-- Apply in the Supabase SQL editor after 0027. NOT applied live by the
-- agent — the parent applies it.
--
-- school_teacher_invites: a School Admin generates a code
-- (PREFIX-TCHR-XXXX, e.g. MENLO-TCHR-A3F9); a teacher redeems it and
-- becomes an approved teacher at once — the code IS the admin's
-- pre-approval, so there is no pending wait. Redemption runs through
-- the SECURITY DEFINER function redeem_teacher_invite below, which
-- validates the code and writes the membership + the use-count in ONE
-- transaction: a teacher can never self-grant teacher+approved
-- through the membership RLS (insert only allows teacher+pending),
-- and a code can never be spent twice (the use-count update is
-- conditional, and a race raises — rolling the whole transaction
-- back, membership included).
--
-- RLS mirrors the VIP-codes pattern (migration 0016): school admins
-- manage the rows; any signed-in user can read a row to redeem it
-- (redemption checks the exact code value in app code).
-- The is_school_admin SECURITY DEFINER helper from 0016 is reused —
-- if 0016 has not been applied, apply it first.
--
-- GRANTs are included (past bug, migrations 0012/0013: tables without
-- GRANTs fail every app read/write with 42501).

create table if not exists public.school_teacher_invites (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  code text not null unique,
  role text not null default 'teacher' check (role = 'teacher'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  used_by uuid references auth.users (id) on delete set null,
  used_at timestamptz,
  max_uses int not null default 1 check (max_uses >= 1),
  uses int not null default 0 check (uses >= 0)
);

create index if not exists school_teacher_invites_school_id_idx
  on public.school_teacher_invites (school_id);

alter table public.school_teacher_invites enable row level security;

drop policy if exists "School admins manage teacher invites" on public.school_teacher_invites;
create policy "School admins manage teacher invites"
  on public.school_teacher_invites for all
  using (public.is_school_admin(school_teacher_invites.school_id))
  with check (public.is_school_admin(school_teacher_invites.school_id));

drop policy if exists "Signed-in users can read teacher invites to redeem" on public.school_teacher_invites;
create policy "Signed-in users can read teacher invites to redeem"
  on public.school_teacher_invites for select using (auth.uid() is not null);

grant select, insert, update, delete on public.school_teacher_invites to authenticated;

-- ---------------------------------------------------------------------------
-- redeem_teacher_invite(p_code, p_user_id) -> jsonb
-- SECURITY DEFINER: runs as the function owner (the table owner, so
-- RLS is bypassed inside) and guards itself with auth.uid() =
-- p_user_id — nobody redeems a code for someone else. Every failure
-- returns {ok: false, message} instead of raising, EXCEPT the
-- already-used race, which raises so the whole transaction (including
-- the membership insert) rolls back.
-- ---------------------------------------------------------------------------
create or replace function public.redeem_teacher_invite(p_code text, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_invite public.school_teacher_invites%rowtype;
  v_member public.school_memberships%rowtype;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then
    return jsonb_build_object('ok', false, 'message', 'Sign in to redeem a teacher invite code.');
  end if;

  select * into v_invite
    from public.school_teacher_invites
    where code = upper(btrim(p_code));
  if not found then
    return jsonb_build_object('ok', false, 'message', 'That invite code isn''t recognised. Check it with your school — codes are case-insensitive.');
  end if;
  if v_invite.role <> 'teacher' then
    return jsonb_build_object('ok', false, 'message', 'That invite code isn''t a teacher invite.');
  end if;
  if v_invite.expires_at is not null and v_invite.expires_at <= now() then
    return jsonb_build_object('ok', false, 'message', 'That invite code has expired. Ask your School Admin for a fresh code.');
  end if;
  if v_invite.uses >= v_invite.max_uses then
    return jsonb_build_object('ok', false, 'message', 'That invite code has already been used. Ask your School Admin for a fresh code.');
  end if;

  -- Already an approved teacher / admin here? Idempotent — do not
  -- spend the code.
  select * into v_member
    from public.school_memberships
    where school_id = v_invite.school_id and user_id = p_user_id;
  if found and v_member.role in ('teacher', 'school_admin') and v_member.status = 'approved' then
    return jsonb_build_object('ok', true, 'alreadyMember', true, 'schoolId', v_invite.school_id, 'message', 'You''re already a teacher at this school — no code needed.');
  end if;

  -- The code IS the admin's pre-approval: approved at once. A
  -- pending teacher request upgrades; a student membership becomes a
  -- teacher one.
  insert into public.school_memberships (school_id, user_id, role, status)
    values (v_invite.school_id, p_user_id, 'teacher', 'approved')
    on conflict (school_id, user_id)
    do update set role = 'teacher', status = 'approved';

  -- Spend one use, only when one is left. If this finds no row
  -- another redemption just spent the last use — raise, and the
  -- whole transaction (membership included) rolls back.
  update public.school_teacher_invites
    set uses = uses + 1, used_by = p_user_id, used_at = now()
    where id = v_invite.id and uses < max_uses;
  if not found then
    raise exception 'teacher invite already used';
  end if;

  return jsonb_build_object('ok', true, 'alreadyMember', false, 'schoolId', v_invite.school_id, 'message', 'Teacher access granted — welcome to the teacher portal.');
end;
$$;

grant execute on function public.redeem_teacher_invite(text, uuid) to authenticated;
