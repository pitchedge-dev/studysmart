-- Auto AI topic image for every saved guide / Battle Arena game
-- (Aarav, Dec 23). Backfills ALL existing rows in every account:
-- rows whose cover is missing or only the old deterministic SVG get
-- a subtle, topic-relevant AI image URL (Pollinations, free, seeded
-- per topic so the same topic dedupes). User-chosen covers live in
-- guide.coverImage (uploaded JPEG data URL) and always win at
-- display time; they are not touched here.
-- New rows get the same URL at save time (lib/supabase.ts), and the
-- client lazily backfills the owner's rows on load
-- (backfillGuideAutoImages) until this migration is applied.

update public.study_guides
set cover_image_url =
  'https://image.pollinations.ai/prompt/' ||
  replace(
    'detailed flat illustration of ' ||
    left(regexp_replace(topic, '[^a-zA-Z0-9 ]', ' ', 'g'), 80) ||
    case subject_tag
      when 'Math' then ', geometric shapes, parabola curves and angles on graph paper'
      when 'Science' then ', nature and laboratory scene with plants, animals and planets'
      when 'History & Social Studies' then ', historical scene with old maps, monuments and period clothing'
      when 'English & Literature' then ', open storybook with a quill and a scene from a story'
      when 'Foreign Languages' then ', world landmarks, flags and people talking in a street cafe'
      when 'Computer Science' then ', computer with glowing circuits and abstract code blocks'
      when 'Music & Arts' then ', musical instruments, paint palette and stage lights'
      else ''
    end ||
    ', ' || left(regexp_replace(topic, '[^a-zA-Z0-9 ]', ' ', 'g'), 80) ||
    ' clearly recognizable as the main subject' ||
    case when kind = 'game' then ', playful game arena setting' else '' end ||
    ', soft muted colors, simple centered composition, no text, no words, no letters',
    ' ', '%20'
  ) ||
  '?width=384&height=256&seed=' ||
  (abs(hashtext(kind || ':' || lower(topic))) % 1000000)::text ||
  '&nologo=true&v=4'
where cover_image_url is null
   or cover_image_url like 'data:image/svg%'
   or (cover_image_url like 'https://image.pollinations.ai/%'
       and cover_image_url not like '%&v=4%');
