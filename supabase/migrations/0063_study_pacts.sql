-- StudySMART — Study Pact (Wave 43 Job B, Dec 12 2026).
-- Apply in the Supabase SQL editor after 0062. The parent applies
-- it live; nothing in this file is applied by the agent. Until it
-- is applied, /api/study-pact/* answers needsMigration and every
-- UI surface says plainly "Study Pacts aren't set up yet" — no
-- fake pacts, no localStorage-only progress.
--
-- WHAT THIS ADDS:
--   public.study_pacts               — one row per pact request /
--                                      pact. status: 'pending'
--                                      (awaiting the addressee),
--                                      'active' (accepted),
--                                      'declined', 'ended'.
--                                      user_low / user_high are
--                                      the canonical pair
--                                      (generated), and a partial
--                                      unique index allows at most
--                                      ONE open (pending or
--                                      active) pact per pair —
--                                      re-sending after a decline
--                                      or an end inserts a new row.
--   public.study_pact_progress       — per-day, per-user real
--                                      progress. count is only
--                                      ever incremented by the
--                                      server route (+1 per real
--                                      activity event, capped at
--                                      the goal); completed_at is
--                                      stamped on the crossing
--                                      event. Unique per
--                                      (pact, user, day).
--   public.study_pact_notifications  — in-app banner rows for
--                                      accepted / declined /
--                                      ended / friend-finished /
--                                      streak-at-risk. No free
--                                      text column: the banner
--                                      renders copy from the type
--                                      + real profile/pact rows,
--                                      so nothing forgeable is
--                                      stored. dedupe_key is
--                                      unique — one notification
--                                      per event per recipient,
--                                      ever. (Incoming REQUESTS
--                                      need no row: the banner
--                                      renders pending pacts
--                                      directly until answered.)
--
-- FRIENDS-ONLY, TWICE: /api/study-pact/create checks the real
-- friendships table server-side, and the insert policy below
-- repeats the rule in RLS — a direct table insert by a signed-in
-- client still cannot create a pact with a stranger or with
-- someone whose friend request is still pending.
--
-- GRANTS (the 0054 lesson): Supabase no longer auto-grants new
-- tables, so every role that touches these tables is granted
-- explicitly — without the grant every call fails 42501 even with
-- perfect RLS policies. Who touches what:
--   - anon:          NOTHING. Pacts are signed-in only; no grant.
--   - authenticated: SELECT + INSERT + UPDATE on all three tables
--                    (the /api/study-pact/* routes act as the
--                    caller via their access token, so RLS below
--                    is the real gate — no service-role key is
--                    needed for this feature).
--   - service_role:  SELECT + INSERT + UPDATE (future admin /
--                    repair tooling; not used by the routes).
-- No DELETE grant anywhere: declined / ended pacts and their
-- progress + notifications stay as the audit trail.
-- No sequence grants: ids default to gen_random_uuid().
--
-- RLS still gates every row — a GRANT only lets the role reach the
-- table at all. Safe to re-run (IF NOT EXISTS / DROP POLICY IF
-- EXISTS).

create table if not exists public.study_pacts (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users (id) on delete cascade,
  addressee_id uuid not null references auth.users (id) on delete cascade,
  -- Canonical pair for the one-open-pact-per-pair index below.
  user_low uuid generated always as (least(requester_id, addressee_id)) stored,
  user_high uuid generated always as (greatest(requester_id, addressee_id)) stored,
  goal_kind text not null
    check (goal_kind in ('flashcards', 'pomodoro', 'guide_module')),
  goal_count int not null check (goal_count >= 1 and goal_count <= 100),
  status text not null default 'pending'
    check (status in ('pending', 'active', 'declined', 'ended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  responded_at timestamptz,
  ended_at timestamptz,
  ended_by uuid references auth.users (id) on delete set null,
  check (requester_id <> addressee_id)
);

alter table public.study_pacts enable row level security;

-- At most one OPEN (pending or active) pact per pair, in either
-- direction. Declined / ended rows never block a fresh request.
create unique index if not exists study_pacts_one_open_per_pair
  on public.study_pacts (user_low, user_high)
  where status in ('pending', 'active');

create index if not exists study_pacts_requester_idx
  on public.study_pacts (requester_id, status);
create index if not exists study_pacts_addressee_idx
  on public.study_pacts (addressee_id, status);

-- Only the two people in the pact can see it.
drop policy if exists "Pact participants can view pacts" on public.study_pacts;
create policy "Pact participants can view pacts"
  on public.study_pacts for select
  to authenticated
  using (auth.uid() = requester_id or auth.uid() = addressee_id);

-- Friends only, in RLS: you may only create a pending pact where
-- you are the requester AND an ACCEPTED friendship exists between
-- you and the addressee (either direction). A pending friend
-- request does not count.
drop policy if exists "Users can request pacts with accepted friends"
  on public.study_pacts;
create policy "Users can request pacts with accepted friends"
  on public.study_pacts for insert
  to authenticated
  with check (
    auth.uid() = requester_id
    and status = 'pending'
    and exists (
      select 1 from public.friendships f
      where f.status = 'accepted'
        and (
          (f.requester_id = study_pacts.requester_id
            and f.addressee_id = study_pacts.addressee_id)
          or
          (f.requester_id = study_pacts.addressee_id
            and f.addressee_id = study_pacts.requester_id)
        )
    )
  );

-- Either participant may update the pact (addressee accepts /
-- declines, either side ends). The routes enforce WHO may do
-- WHAT (only the addressee answers a pending request; only a
-- participant ends an active pact) and produce the plain error
-- messages; RLS cannot restrict columns, so this policy is the
-- participant gate, exactly like the friendships update policy.
drop policy if exists "Pact participants can update pacts"
  on public.study_pacts;
create policy "Pact participants can update pacts"
  on public.study_pacts for update
  to authenticated
  using (auth.uid() = requester_id or auth.uid() = addressee_id)
  with check (auth.uid() = requester_id or auth.uid() = addressee_id);

grant select, insert, update on public.study_pacts to authenticated;
grant select, insert, update on public.study_pacts to service_role;

create table if not exists public.study_pact_progress (
  id uuid primary key default gen_random_uuid(),
  pact_id uuid not null references public.study_pacts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  progress_date date not null,
  count int not null default 0 check (count >= 0),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (pact_id, user_id, progress_date)
);

alter table public.study_pact_progress enable row level security;

create index if not exists study_pact_progress_pact_date_idx
  on public.study_pact_progress (pact_id, progress_date desc);

-- Both participants can see both sides' progress (that is the
-- point of the pact card); nobody else can.
drop policy if exists "Pact participants can view progress"
  on public.study_pact_progress;
create policy "Pact participants can view progress"
  on public.study_pact_progress for select
  to authenticated
  using (
    exists (
      select 1 from public.study_pacts p
      where p.id = study_pact_progress.pact_id
        and (auth.uid() = p.requester_id or auth.uid() = p.addressee_id)
    )
  );

-- You may only write YOUR OWN progress row, and only for a pact
-- you are part of. The route increments by exactly 1 per real
-- activity event and caps at the goal.
drop policy if exists "Users can record their own pact progress"
  on public.study_pact_progress;
create policy "Users can record their own pact progress"
  on public.study_pact_progress for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.study_pacts p
      where p.id = study_pact_progress.pact_id
        and (auth.uid() = p.requester_id or auth.uid() = p.addressee_id)
    )
  );

drop policy if exists "Users can update their own pact progress"
  on public.study_pact_progress;
create policy "Users can update their own pact progress"
  on public.study_pact_progress for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update on public.study_pact_progress to authenticated;
grant select, insert, update on public.study_pact_progress to service_role;

create table if not exists public.study_pact_notifications (
  id uuid primary key default gen_random_uuid(),
  pact_id uuid not null references public.study_pacts (id) on delete cascade,
  recipient_id uuid not null references auth.users (id) on delete cascade,
  actor_id uuid not null references auth.users (id) on delete cascade,
  type text not null
    check (type in (
      'pact_accepted', 'pact_declined', 'pact_ended',
      'friend_completed', 'streak_at_risk'
    )),
  progress_date date,
  dedupe_key text not null unique,
  seen_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.study_pact_notifications enable row level security;

create index if not exists study_pact_notifications_recipient_idx
  on public.study_pact_notifications (recipient_id, seen_at, created_at desc);

-- You only ever see notifications addressed to you.
drop policy if exists "Recipients can view their pact notifications"
  on public.study_pact_notifications;
create policy "Recipients can view their pact notifications"
  on public.study_pact_notifications for select
  to authenticated
  using (auth.uid() = recipient_id);

-- A notification may only be created BY a pact participant (the
-- actor is you), addressed to a participant of that same pact
-- (your pact friend — or yourself for the streak-at-risk alert,
-- which is generated when YOUR banner polls after 8pm your time).
drop policy if exists "Pact participants can create notifications"
  on public.study_pact_notifications;
create policy "Pact participants can create notifications"
  on public.study_pact_notifications for insert
  to authenticated
  with check (
    auth.uid() = actor_id
    and exists (
      select 1 from public.study_pacts p
      where p.id = study_pact_notifications.pact_id
        and (auth.uid() = p.requester_id or auth.uid() = p.addressee_id)
        and (
          study_pact_notifications.recipient_id = p.requester_id
          or study_pact_notifications.recipient_id = p.addressee_id
        )
    )
  );

-- Marking seen is the only update, and only by the recipient.
drop policy if exists "Recipients can mark pact notifications seen"
  on public.study_pact_notifications;
create policy "Recipients can mark pact notifications seen"
  on public.study_pact_notifications for update
  to authenticated
  using (auth.uid() = recipient_id)
  with check (auth.uid() = recipient_id);

grant select, insert, update on public.study_pact_notifications to authenticated;
grant select, insert, update on public.study_pact_notifications to service_role;


-- Transition guard: RLS cannot reference OLD, so a participant
-- updating the table directly (skipping the routes) could
-- otherwise accept their own request or rewrite the goal. This
-- trigger enforces the same state machine the routes do:
--   pending -> active/declined: addressee only
--   pending -> ended (withdraw): requester only
--   active  -> ended: either participant
--   participants + goal are immutable; no other transitions.
-- auth.uid() is null for service_role / SQL-editor writes, which
-- stay allowed for repair tooling.
create or replace function public.study_pacts_guard_update()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.requester_id <> old.requester_id
     or new.addressee_id <> old.addressee_id
     or new.goal_kind <> old.goal_kind
     or new.goal_count <> old.goal_count then
    raise exception 'Study Pact participants and goal cannot be changed'
      using errcode = '42501';
  end if;
  if new.status = old.status then
    return new;
  end if;
  if old.status = 'pending' and new.status in ('active', 'declined') then
    if auth.uid() <> old.addressee_id then
      raise exception 'Only the person who received the request can answer it'
        using errcode = '42501';
    end if;
    return new;
  end if;
  if old.status = 'pending' and new.status = 'ended' then
    if auth.uid() <> old.requester_id then
      raise exception 'Only the requester can withdraw a pending pact request'
        using errcode = '42501';
    end if;
    return new;
  end if;
  if old.status = 'active' and new.status = 'ended' then
    if auth.uid() <> old.requester_id and auth.uid() <> old.addressee_id then
      raise exception 'Only a pact participant can end the pact'
        using errcode = '42501';
    end if;
    return new;
  end if;
  raise exception 'That Study Pact change is not allowed'
    using errcode = '42501';
end;
$$;

drop trigger if exists study_pacts_guard_update on public.study_pacts;
create trigger study_pacts_guard_update
  before update on public.study_pacts
  for each row execute function public.study_pacts_guard_update();

-- Progress guard: one real event = +1, never above the goal,
-- never backwards, and completed_at only once the goal is met.
-- A direct table write cannot jump straight to "done".
create or replace function public.study_pact_progress_guard()
returns trigger
language plpgsql
as $$
declare
  v_goal int;
begin
  if auth.uid() is null then
    return new;
  end if;
  select goal_count into v_goal
    from public.study_pacts where id = new.pact_id;
  if v_goal is null then
    raise exception 'That pact no longer exists' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    if new.count > 1 then
      raise exception 'Pact progress is recorded one real event at a time'
        using errcode = '42501';
    end if;
  else
    if new.pact_id <> old.pact_id
       or new.user_id <> old.user_id
       or new.progress_date <> old.progress_date
       or new.count < old.count
       or new.count > old.count + 1 then
      raise exception 'Pact progress is recorded one real event at a time'
        using errcode = '42501';
    end if;
  end if;
  if new.count > v_goal then
    raise exception 'Pact progress cannot exceed the daily goal'
      using errcode = '42501';
  end if;
  if new.completed_at is not null and new.count < v_goal then
    raise exception 'A pact day completes only when the goal is met'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists study_pact_progress_guard
  on public.study_pact_progress;
create trigger study_pact_progress_guard
  before insert or update on public.study_pact_progress
  for each row execute function public.study_pact_progress_guard();

-- Make PostgREST see the new tables immediately (the PGRST205
-- stale-schema-cache shape lib/reviews.ts documents).
notify pgrst, 'reload schema';
