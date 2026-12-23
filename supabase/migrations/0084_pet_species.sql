-- StudySMART — chosen pet species (Dec 23 2026).
-- At the 1-day-streak hatch the user chooses which pet the egg
-- becomes; that pet is their logo everywhere. The live logo mirror
-- is profiles.avatar_choice (migration 0034, already applied) —
-- this column records the choice on the mascot row itself.
-- Apply in the Supabase SQL editor; code is best-effort until then.
alter table public.study_mascots
  add column if not exists pet_species text;
