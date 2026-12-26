-- Wave 58 auto-images COMPLETE RESET (Aarav, Dec 25: old images
-- "absolutely horrible… unupdated… not accurately related… sloppy").
-- Root cause: Pollinations anonymous free tier is 1 image/45s per
-- network, so most v4 URLs never generated (HTTP 402) and cards
-- showed the crude SVG fallback. v5 resolves topics server-side to
-- real curated Wikipedia lead images via /api/cover-image, with a
-- designed SVG fallback. This migration invalidates EVERY stored
-- Pollinations cover (v1-v4) across all accounts; the client lazy
-- backfill (backfillGuideAutoImages, needsAutoImage) rewrites each
-- owner's rows to the v5 URL on next load, and resolveItemImage
-- already ignores stale stored URLs at display time, so cards are
-- correct immediately even before backfill. User-chosen covers
-- (guide.coverImage uploaded data URLs) are untouched and still win.

update public.study_guides
set cover_image_url = null
where cover_image_url like 'https://image.pollinations.ai/%';
