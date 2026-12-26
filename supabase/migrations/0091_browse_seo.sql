-- Wave 64 — Browse public SEO library (Dec 26 2026).
-- The library, guide pages and sitemap all read owner-published rows
-- (is_public = true) ordered by published_at, grouped/filtered by
-- subject_tag. This partial index serves exactly that query; private
-- rows are not indexed and never returned by those reads.
-- Code works without this migration (it is a performance index
-- only); apply in the Supabase SQL editor when convenient.
create index if not exists study_guides_public_library_idx
  on public.study_guides (subject_tag, published_at desc nulls last)
  where is_public = true;

notify pgrst, 'reload schema';
