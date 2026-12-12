-- StudySMART — study signals (Wave 43 Job E): Brain Dump blind spots
-- + Confidence Pulses.
--
-- FILE ONLY in this wave: applied to the live project separately,
-- after review. The app tolerates these tables being absent —
-- lib/studySignals.ts writes localStorage first and every server
-- call is best-effort — so shipping the code before this migration
-- loses nothing but cross-device sync.
--
-- brain_dump_blind_spots: the yellow "Missing" points (and
-- misconceptions) from a student's latest AI-graded Brain Dump, one
-- row per point, keyed by (user_id, guide_key). The client replaces
-- the whole set on each grade, so a re-grade that covers a point
-- retires it. The Graded Final Test weights its toughest questions
-- toward these.
--
-- confidence_pulses: end-of-section Still confused / Getting it /
-- Mastered taps, one row per (user_id, guide_key, section_key),
-- latest tap wins. Feeds the Test Readiness gauge and puts
-- Still-confused sections first in the next-day countdown plan.
--
-- Privacy: rows belong ONLY to the signed-in user who made them
-- (same rule as guide_errors, migration 0003). Never stored inside
-- guide JSON, so publishing/sharing a guide never leaks them.

create table if not exists public.brain_dump_blind_spots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  guide_key text not null,
  concept text not null,
  kind text not null default 'missing'
    check (kind in ('missing', 'misconception')),
  recorded_at timestamptz not null default now(),
  unique (user_id, guide_key, concept)
);

alter table public.brain_dump_blind_spots enable row level security;

create policy "Users manage only their own blind spots"
  on public.brain_dump_blind_spots for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update, delete
  on public.brain_dump_blind_spots to authenticated;

create table if not exists public.confidence_pulses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  guide_key text not null,
  section_key text not null,
  section_title text not null default '',
  level text not null
    check (level in ('confused', 'getting', 'mastered')),
  recorded_at timestamptz not null default now(),
  unique (user_id, guide_key, section_key)
);

alter table public.confidence_pulses enable row level security;

create policy "Users manage only their own confidence pulses"
  on public.confidence_pulses for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update, delete
  on public.confidence_pulses to authenticated;
