alter table public.study_guides add column if not exists subject_tag text;
alter table public.study_guides add column if not exists subtopic text;
alter table public.study_guides add column if not exists cover_image_url text;
create index if not exists study_guides_subject_idx on public.study_guides(user_id, subject_tag);
