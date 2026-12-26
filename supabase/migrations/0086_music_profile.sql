-- StudySMART Wave 59 — music onboarding profile (Dec 26 2026).
-- First-open Music Studio onboarding asks instrument + experience
-- level + goal; the answer is saved to the account so exercises,
-- technique depth, practice plan and the AI teacher adapt on every
-- device. Shape (validated in lib/musicProfile.ts):
--   { "instrument": "Violin", "level": "intermediate",
--     "goal": "school-ensemble", "minutesPerDay": 20,
--     "updatedAt": "2026-12-26T00:00:00.000Z" }
-- Apply in the Supabase SQL editor; code is best-effort with a
-- localStorage fallback until then. RLS: profiles rows are already
-- owner-scoped, so no new policy is needed.
alter table public.profiles
  add column if not exists music_profile jsonb;

comment on column public.profiles.music_profile is
  'Wave 59 music onboarding: instrument, experience level, goal, minutesPerDay, updatedAt.';
