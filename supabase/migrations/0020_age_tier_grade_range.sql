-- StudySMART — Age & Grade Category Selector (Batch 4, B8).
-- Apply in the Supabase SQL editor after 0019. Idempotent-ish
-- (add column if not exists); NOT applied live by the agent — the
-- parent applies it.
--
-- profiles.age_tier: the student's age/grade tier, picked at sign-up
-- and editable in profile settings. Drives wording, examples,
-- difficulty, tutor tone and video narration in generation prompts,
-- and the moderation check on AI outputs.
-- schools.grade_range_min/max: the school's grade range, set by the
-- School Admin at registration. School Plan accounts auto-detect the
-- tier from it when the student has not picked one themselves.

alter table public.profiles
  add column if not exists age_tier text not null default 'middle'
  check (age_tier in ('early-elementary', 'upper-elementary', 'middle', 'high', 'college-adult'));

alter table public.schools
  add column if not exists grade_range_min integer,
  add column if not exists grade_range_max integer;

-- A grade range, when set, must be a real range (K = 0, 1–12).
alter table public.schools
  add constraint schools_grade_range_valid
  check (
    grade_range_min is null
    or grade_range_max is null
    or (grade_range_min between 0 and 12 and grade_range_max between 0 and 12 and grade_range_min <= grade_range_max)
  );
