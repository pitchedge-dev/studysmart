-- StudySMART — Virtual Ensemble RLS fix (Wave 43.4, Dec 12 2026).
-- FILE ONLY: the parent applies this live, after 0069.
--
-- ROOT CAUSE (preview re-test Dec 12): creating an ensemble failed
-- with `new row violates row-level security policy for table
-- "ensembles"` even though the INSERT payload had
-- teacher_id = auth.uid() (satisfying the 0069 INSERT check).
-- The client used INSERT ... RETURNING (.select("*").single()),
-- and Postgres checks the returned row against the SELECT policy.
-- That policy was ONLY is_ensemble_member(id) — a SECURITY DEFINER
-- subquery back into public.ensembles. Policy subqueries run on
-- the statement snapshot, so they cannot see the row being
-- inserted by that same statement: membership read as false,
-- RETURNING failed the SELECT policy, and the whole insert was
-- reported as an RLS violation.
--
-- FIX: SELECT policies gain direct-column shortcuts
-- (teacher_id / student_id = auth.uid()) that evaluate on the row
-- itself, so RETURNING works; the membership subquery still
-- covers everyone else. Security is unchanged: teacher + assigned
-- members only, no anon. The client also now generates the id and
-- inserts without RETURNING (Wave 43.4), so creation works even
-- before this migration is applied; this makes the policies
-- correct for any RETURNING/upsert caller.
--
-- Parts/takes audited for the same class: their writes reference
-- already-committed ensemble/part rows, so the subqueries see
-- them — but the same direct shortcuts are added so a future
-- INSERT ... RETURNING on parts/takes cannot hit this trap.
-- Storage object policies only ever reference committed rows.
--
-- Idempotent: DROP POLICY IF EXISTS + re-grants. Safe to re-run.

drop policy if exists "Ensemble members can view" on public.ensembles;
create policy "Ensemble members can view"
  on public.ensembles for select
  to authenticated
  using (
    teacher_id = auth.uid()
    or public.is_ensemble_member(id)
  );

drop policy if exists "Ensemble members can view parts" on public.ensemble_parts;
create policy "Ensemble members can view parts"
  on public.ensemble_parts for select
  to authenticated
  using (
    student_id = auth.uid()
    or public.is_ensemble_member(ensemble_id)
  );

drop policy if exists "Ensemble members can view takes" on public.ensemble_takes;
create policy "Ensemble members can view takes"
  on public.ensemble_takes for select
  to authenticated
  using (
    student_id = auth.uid()
    or public.is_ensemble_member(ensemble_id)
  );

-- Re-assert the 0069 grants (the 0054 lesson: new public tables
-- get no auto-grants; a missing grant fails 42501 under RLS).
grant select, insert, update, delete
  on public.ensembles, public.ensemble_parts, public.ensemble_takes
  to authenticated;
grant select, insert, update, delete
  on public.ensembles, public.ensemble_parts, public.ensemble_takes
  to service_role;
grant execute on function public.is_ensemble_teacher(uuid) to authenticated;
grant execute on function public.is_ensemble_member(uuid) to authenticated;

notify pgrst, 'reload schema';
