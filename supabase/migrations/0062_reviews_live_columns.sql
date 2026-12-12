-- StudySMART — reconcile live review columns with code shape
-- (Wave 39 follow-up, Dec 12 2026).
--
-- The live study_reviews / review_popup_state tables were created
-- with blocked_reasons text[] / seen_at, while the code writes
-- block_reason text / shown_at / milestone. Add the code-shape
-- columns idempotently; old columns stay (harmless, unused).
alter table public.study_reviews
  add column if not exists block_reason text;
alter table public.review_popup_state
  add column if not exists shown_at timestamptz;
alter table public.review_popup_state
  add column if not exists milestone text;
alter table public.review_popup_state
  add column if not exists created_at timestamptz not null default now();

notify pgrst, 'reload schema';
