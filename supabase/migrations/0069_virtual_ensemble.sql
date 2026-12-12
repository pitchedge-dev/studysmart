-- StudySMART — Virtual Ensemble (Wave 43 Job L, Dec 12 2026).
-- FILE ONLY: the parent applies this live; nothing here is applied
-- by the agent. Sequence: 0063-0068 are reserved by parallel Wave 43
-- jobs, so this is 0069 regardless of apply order (it depends only
-- on auth.users + storage, not on 0063-0068).
--
-- WHAT: a teacher uploads ONE conductor score, assigns parts to
-- students, students submit one current take per part, and the
-- teacher mixes the takes client-side (Web Audio). Alignment is
-- count-in + shared tempo only; no beat-tracking is claimed.
--
-- STORAGE AUDIT (why a new bucket): the only existing Storage use is
-- Music Studio's PUBLIC "recordings" bucket (lib/musicStudio.ts
-- uploadRecordingToStorage) — created by hand in the dashboard, no
-- migration creates it, no policies in the repo, and public means
-- anyone with the link can listen. That is fine for a student
-- choosing to share their own recording; it is NOT acceptable for
-- ensemble takes of minors that only the teacher + assigned members
-- should hear. So this migration creates a PRIVATE bucket
-- "ensemble-files" with RLS on storage.objects scoped by the first
-- path folder (the ensemble id): <ensemble-id>/score.<ext> and
-- <ensemble-id>/takes/<part-id>/<student-id>-<stamp>.<ext>.
-- Playback uses short-lived signed URLs minted under the caller's
-- own session, so RLS is the gate, not link secrecy.
--
-- FREE-TIER CAPS (Supabase free: 1 GB total storage, 50 MB max
-- single upload — supabase.com/pricing + storage file-limits docs,
-- checked Dec 2026; the public recordings bucket shares the 1 GB):
-- bucket file_size_limit 10 MB (the score), takes capped at 8 MB /
-- 600 s by table checks + lib/virtualEnsemble.ts, max 40 parts per
-- ensemble enforced in the app, and ONE current take per part
-- (unique part_id — re-submitting replaces). Worst case per
-- ensemble 40 x 8 MB + 10 MB = 330 MB; typical 30-part 4-minute
-- ensemble ~60-120 MB. Larger caps are not feasible on free tier.
--
-- PERMISSION MODEL (mirrors lib/virtualEnsemble.ts pure functions):
-- teacher + assigned members can read the ensemble, its parts, its
-- takes, and its files. Only the teacher manages parts/assignments.
-- A student inserts/updates/deletes only their own take, only for a
-- part assigned to them. No anon access at all.
--
-- GRANTS (the 0054 lesson): explicit grants to authenticated;
-- service_role gets full access for server routes. RLS still gates
-- every row. Safe to re-run (IF NOT EXISTS / DROP POLICY IF EXISTS /
-- ON CONFLICT for the bucket).

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.ensembles (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  tempo_bpm integer not null check (tempo_bpm between 30 and 240),
  count_in_beats integer not null default 4
    check (count_in_beats between 0 and 16),
  -- Storage path in the private ensemble-files bucket; null until
  -- the teacher's score upload lands.
  score_path text,
  score_mime_type text check (
    score_mime_type is null
    or score_mime_type in ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ensemble_parts (
  id uuid primary key default gen_random_uuid(),
  ensemble_id uuid not null references public.ensembles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  instrument text not null default '' check (char_length(instrument) <= 80),
  -- 'ai-suggested' = the name came from AI inference over the score
  -- and the teacher confirmed it; never silently presented as read
  -- from the score with certainty.
  source text not null default 'teacher'
    check (source in ('teacher', 'ai-suggested')),
  student_id uuid references auth.users (id) on delete set null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (ensemble_id, name)
);

create table if not exists public.ensemble_takes (
  id uuid primary key default gen_random_uuid(),
  -- One CURRENT take per part: re-submitting replaces the row (and
  -- the client deletes the old file). Bounds free-tier storage.
  part_id uuid not null unique
    references public.ensemble_parts (id) on delete cascade,
  ensemble_id uuid not null references public.ensembles (id) on delete cascade,
  student_id uuid not null references auth.users (id) on delete cascade,
  storage_path text not null,
  mime_type text not null check (
    mime_type in ('audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav')
  ),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 8388608),
  duration_sec numeric not null check (duration_sec > 0 and duration_sec <= 600),
  -- /100 only from Music Studio Perform & score; null = not measured.
  score_overall numeric check (score_overall is null or (score_overall >= 0 and score_overall <= 100)),
  score_source text not null default 'not-measured'
    check (score_source in ('music-studio-scorecard', 'not-measured')),
  check (
    (score_overall is not null and score_source = 'music-studio-scorecard')
    or (score_overall is null and score_source = 'not-measured')
  ),
  submitted_at timestamptz not null default now()
);

create index if not exists ensembles_teacher_idx
  on public.ensembles (teacher_id);
create index if not exists ensemble_parts_ensemble_idx
  on public.ensemble_parts (ensemble_id);
create index if not exists ensemble_parts_student_idx
  on public.ensemble_parts (student_id);
create index if not exists ensemble_takes_ensemble_idx
  on public.ensemble_takes (ensemble_id);

alter table public.ensembles enable row level security;
alter table public.ensemble_parts enable row level security;
alter table public.ensemble_takes enable row level security;

-- ---------------------------------------------------------------------------
-- Membership helpers (SECURITY DEFINER so policies on parts/takes/
-- storage.objects can consult ensembles/parts without RLS recursion).
-- ---------------------------------------------------------------------------

create or replace function public.is_ensemble_teacher(p_ensemble_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.ensembles e
    where e.id = p_ensemble_id and e.teacher_id = auth.uid()
  );
$$;

create or replace function public.is_ensemble_member(p_ensemble_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_ensemble_teacher(p_ensemble_id)
    or exists (
      select 1 from public.ensemble_parts p
      where p.ensemble_id = p_ensemble_id and p.student_id = auth.uid()
    );
$$;

-- ---------------------------------------------------------------------------
-- Table policies: teacher + assigned members only, no anon.
-- ---------------------------------------------------------------------------

drop policy if exists "Ensemble members can view" on public.ensembles;
create policy "Ensemble members can view"
  on public.ensembles for select
  using (public.is_ensemble_member(id));

drop policy if exists "Teachers create own ensembles" on public.ensembles;
create policy "Teachers create own ensembles"
  on public.ensembles for insert
  with check (teacher_id = auth.uid());

drop policy if exists "Teachers update own ensembles" on public.ensembles;
create policy "Teachers update own ensembles"
  on public.ensembles for update
  using (teacher_id = auth.uid())
  with check (teacher_id = auth.uid());

drop policy if exists "Teachers delete own ensembles" on public.ensembles;
create policy "Teachers delete own ensembles"
  on public.ensembles for delete
  using (teacher_id = auth.uid());

drop policy if exists "Ensemble members can view parts" on public.ensemble_parts;
create policy "Ensemble members can view parts"
  on public.ensemble_parts for select
  using (public.is_ensemble_member(ensemble_id));

drop policy if exists "Teachers manage parts" on public.ensemble_parts;
create policy "Teachers manage parts"
  on public.ensemble_parts for insert
  with check (public.is_ensemble_teacher(ensemble_id));

drop policy if exists "Teachers update parts" on public.ensemble_parts;
create policy "Teachers update parts"
  on public.ensemble_parts for update
  using (public.is_ensemble_teacher(ensemble_id))
  with check (public.is_ensemble_teacher(ensemble_id));

drop policy if exists "Teachers delete parts" on public.ensemble_parts;
create policy "Teachers delete parts"
  on public.ensemble_parts for delete
  using (public.is_ensemble_teacher(ensemble_id));

drop policy if exists "Ensemble members can view takes" on public.ensemble_takes;
create policy "Ensemble members can view takes"
  on public.ensemble_takes for select
  using (public.is_ensemble_member(ensemble_id));

-- A student submits only for a part currently assigned to them, and
-- the take row must name themselves + that part's ensemble.
drop policy if exists "Assigned students submit own takes" on public.ensemble_takes;
create policy "Assigned students submit own takes"
  on public.ensemble_takes for insert
  with check (
    student_id = auth.uid()
    and exists (
      select 1 from public.ensemble_parts p
      where p.id = part_id
        and p.ensemble_id = ensemble_takes.ensemble_id
        and p.student_id = auth.uid()
    )
  );

drop policy if exists "Assigned students replace own takes" on public.ensemble_takes;
create policy "Assigned students replace own takes"
  on public.ensemble_takes for update
  using (student_id = auth.uid())
  with check (
    student_id = auth.uid()
    and exists (
      select 1 from public.ensemble_parts p
      where p.id = part_id
        and p.ensemble_id = ensemble_takes.ensemble_id
        and p.student_id = auth.uid()
    )
  );

drop policy if exists "Students or teacher delete takes" on public.ensemble_takes;
create policy "Students or teacher delete takes"
  on public.ensemble_takes for delete
  using (
    student_id = auth.uid()
    or public.is_ensemble_teacher(ensemble_id)
  );

grant select, insert, update, delete
  on public.ensembles, public.ensemble_parts, public.ensemble_takes
  to authenticated;
grant select, insert, update, delete
  on public.ensembles, public.ensemble_parts, public.ensemble_takes
  to service_role;
grant execute on function public.is_ensemble_teacher(uuid) to authenticated;
grant execute on function public.is_ensemble_member(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Private storage bucket + object policies.
-- Path contract (lib/virtualEnsemble.ts): first folder = ensemble id.
-- The uuid cast is guarded by a regex so a malformed path is refused,
-- not an error.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'ensemble-files',
  'ensemble-files',
  false,
  10485760,
  array[
    'application/pdf', 'image/png', 'image/jpeg', 'image/webp',
    'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg',
    'audio/wav', 'audio/x-wav'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Ensemble members read ensemble files" on storage.objects;
create policy "Ensemble members read ensemble files"
  on storage.objects for select
  using (
    bucket_id = 'ensemble-files'
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and public.is_ensemble_member(split_part(name, '/', 1)::uuid)
  );

-- Teacher uploads the score (and may replace anything); a student
-- uploads only under takes/ with their own id as the file prefix.
drop policy if exists "Teacher or assigned student upload ensemble files" on storage.objects;
create policy "Teacher or assigned student upload ensemble files"
  on storage.objects for insert
  with check (
    bucket_id = 'ensemble-files'
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (
      public.is_ensemble_teacher(split_part(name, '/', 1)::uuid)
      or (
        public.is_ensemble_member(split_part(name, '/', 1)::uuid)
        and split_part(name, '/', 2) = 'takes'
        and split_part(name, '/', 4) like auth.uid()::text || '-%'
      )
    )
  );

drop policy if exists "Teacher or owner replace ensemble files" on storage.objects;
create policy "Teacher or owner replace ensemble files"
  on storage.objects for update
  using (
    bucket_id = 'ensemble-files'
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (
      public.is_ensemble_teacher(split_part(name, '/', 1)::uuid)
      or split_part(name, '/', 4) like auth.uid()::text || '-%'
    )
  )
  with check (
    bucket_id = 'ensemble-files'
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (
      public.is_ensemble_teacher(split_part(name, '/', 1)::uuid)
      or (
        public.is_ensemble_member(split_part(name, '/', 1)::uuid)
        and split_part(name, '/', 2) = 'takes'
        and split_part(name, '/', 4) like auth.uid()::text || '-%'
      )
    )
  );

drop policy if exists "Teacher or owner delete ensemble files" on storage.objects;
create policy "Teacher or owner delete ensemble files"
  on storage.objects for delete
  using (
    bucket_id = 'ensemble-files'
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (
      public.is_ensemble_teacher(split_part(name, '/', 1)::uuid)
      or split_part(name, '/', 4) like auth.uid()::text || '-%'
    )
  );
