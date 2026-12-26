-- StudySMART Wave 66 — onboarding personalization quiz (Dec 26 2026).
-- Three questions after signup (grade band, subjects, goal); the
-- answers reorder the homepage tiles/shortcuts, Browse shelves and
-- Your Path. Shape (validated in lib/personalization.ts):
--   { "gradeBand": "middle", "subjects": ["Math", "Science"],
--     "goal": "test-prep", "updatedAt": "2026-12-26T00:00:00.000Z" }
-- Apply in the Supabase SQL editor; code is best-effort with a
-- localStorage fallback until then. RLS: profiles rows are already
-- owner-scoped, so no new policy is needed. (Grade band also syncs
-- the existing profiles.age_tier column from the client.)
alter table public.profiles
  add column if not exists personalization jsonb;

comment on column public.profiles.personalization is
  'Wave 66 personalization quiz: gradeBand, subjects, goal, updatedAt.';
