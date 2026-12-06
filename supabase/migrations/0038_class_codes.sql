-- StudySMART — Class codes + enrolments (Wave 8, Dec 6 2026).
-- Apply in the Supabase SQL editor after 0037. NOT applied live by the
-- agent — the parent applies it.
--
-- class_codes: the join key a student types to join a teacher's
-- class (e.g. ALGEBRA-P2, BIO-HONORS — see lib/classCodes.ts).
-- class_enrollments: which students joined which class code.
--
-- RLS choice, documented on purpose: a class code is a JOIN KEY,
-- not a secret — a student can only join a class by knowing (being
-- told) the code, so any signed-in user may SELECT class_codes rows.
-- That is the fail-closed-simple option for codes students must type
-- in. Creating / updating / deleting codes is teacher-only and runs
-- through a server route with the service role, so there are NO
-- insert/update/delete policies for authenticated users on
-- class_codes. Enrolments are stricter: a student may only select
-- and insert their OWN rows (student_id = auth.uid()); removals run
-- through the service role.
--
-- GRANTs are included (past bug, migrations 0012/0013: tables
-- without GRANTs fail every app read/write with 42501).

-- ---------------------------------------------------------------------------
-- class_codes — one row per teacher class.
-- ---------------------------------------------------------------------------
create table if not exists public.class_codes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  teacher_id uuid not null references auth.users (id) on delete cascade,
  code text not null,
  name text not null,
  created_at timestamptz not null default now(),
  unique (school_id, code)
);

create index if not exists class_codes_school_id_idx
  on public.class_codes (school_id);
create index if not exists class_codes_teacher_id_idx
  on public.class_codes (teacher_id);

-- ---------------------------------------------------------------------------
-- class_enrollments — which students joined which class.
-- ---------------------------------------------------------------------------
create table if not exists public.class_enrollments (
  id uuid primary key default gen_random_uuid(),
  class_code_id uuid not null references public.class_codes (id) on delete cascade,
  student_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  unique (class_code_id, student_id)
);

create index if not exists class_enrollments_class_code_id_idx
  on public.class_enrollments (class_code_id);
create index if not exists class_enrollments_student_id_idx
  on public.class_enrollments (student_id);

alter table public.class_codes enable row level security;
alter table public.class_enrollments enable row level security;

-- class_codes: any signed-in user may read a code row (join keys,
-- not secrets — see header). No write policies for authenticated:
-- writes go through the service-role server route only.
drop policy if exists "Signed-in users can read class codes" on public.class_codes;
create policy "Signed-in users can read class codes"
  on public.class_codes for select using (auth.uid() is not null);

-- class_enrollments: a student reads and joins (inserts) only their
-- own rows. No update/delete policies for authenticated: removals
-- go through the service-role server route only.
drop policy if exists "Students read own class enrolments" on public.class_enrollments;
create policy "Students read own class enrolments"
  on public.class_enrollments for select
  using (auth.uid() = student_id);
drop policy if exists "Students join classes themselves" on public.class_enrollments;
create policy "Students join classes themselves"
  on public.class_enrollments for insert
  with check (auth.uid() = student_id);

grant select, insert, update, delete on public.class_codes to service_role;
grant select on public.class_codes to authenticated;
grant select, insert, update, delete on public.class_enrollments to service_role;
grant select, insert on public.class_enrollments to authenticated;
