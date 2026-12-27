"use client";
import { getSupabase } from "./supabase";
import { parseExamPlan, type ExamPlan } from "./examCountdown";

/**
 * Wave 80 — exam plan persistence.
 * Signed in: public.exam_plans (migration 0103, RLS own rows).
 * Signed out, or until the migration is applied: localStorage,
 * keyed per account so plans never leak across sign-ins on a
 * shared device. All Supabase calls are best-effort — a missing
 * table must never break Tasks (same pattern as musicProfileStore).
 */

function localKey(userId: string | null): string {
  return `studysmart-exam-plans:${userId ?? "guest"}`;
}

export function loadExamPlansLocal(userId: string | null): ExamPlan[] {
  try {
    const raw = localStorage.getItem(localKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(parseExamPlan)
      .filter((p): p is ExamPlan => p !== null)
      .sort((a, b) => a.testDate.localeCompare(b.testDate));
  } catch {
    return [];
  }
}

export function saveExamPlansLocal(userId: string | null, plans: ExamPlan[]): void {
  try {
    localStorage.setItem(localKey(userId), JSON.stringify(plans));
  } catch {
    /* private mode */
  }
}

type ExamPlanRow = {
  id: string;
  subject: string;
  topic: string;
  test_date: string;
  done_task_ids: unknown;
  created_at: string;
};

function rowToPlan(row: ExamPlanRow): ExamPlan | null {
  return parseExamPlan({
    id: row.id,
    subject: row.subject,
    topic: row.topic,
    testDate: row.test_date,
    doneTaskIds: row.done_task_ids,
    createdAt: row.created_at,
  });
}

/** Account plans, or null when unavailable (signed out / no table yet). */
export async function loadExamPlansFromAccount(
  userId: string | null
): Promise<ExamPlan[] | null> {
  if (!userId) return null;
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from("exam_plans")
      .select("id, subject, topic, test_date, done_task_ids, created_at")
      .eq("user_id", userId)
      .order("test_date", { ascending: true });
    if (error || !data) return null;
    return (data as ExamPlanRow[])
      .map(rowToPlan)
      .filter((p): p is ExamPlan => p !== null);
  } catch {
    return null; // migration 0103 not applied yet
  }
}

export async function upsertExamPlanToAccount(
  userId: string | null,
  plan: ExamPlan
): Promise<void> {
  if (!userId) return;
  const sb = getSupabase();
  if (!sb) return;
  try {
    await sb.from("exam_plans").upsert(
      {
        id: plan.id,
        user_id: userId,
        subject: plan.subject,
        topic: plan.topic,
        test_date: plan.testDate,
        done_task_ids: plan.doneTaskIds,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    );
  } catch {
    /* local copy already saved */
  }
}

export async function deleteExamPlanFromAccount(
  userId: string | null,
  planId: string
): Promise<void> {
  if (!userId) return;
  const sb = getSupabase();
  if (!sb) return;
  try {
    await sb.from("exam_plans").delete().eq("id", planId).eq("user_id", userId);
  } catch {
    /* local copy already removed */
  }
}

/**
 * Load plans: account copy wins when it exists; otherwise the
 * local copy (and guest plans made before sign-in are adopted
 * into the account on first signed-in load).
 */
export async function loadExamPlans(userId: string | null): Promise<ExamPlan[]> {
  const local = loadExamPlansLocal(userId);
  if (!userId) return local;
  const account = await loadExamPlansFromAccount(userId);
  if (account === null) {
    // No table yet: fall back to local, adopting guest plans.
    if (local.length > 0) return local;
    const guest = loadExamPlansLocal(null);
    if (guest.length > 0) saveExamPlansLocal(userId, guest);
    return guest;
  }
  if (account.length > 0) {
    saveExamPlansLocal(userId, account);
    return account;
  }
  const adopt = local.length > 0 ? local : loadExamPlansLocal(null);
  for (const plan of adopt) void upsertExamPlanToAccount(userId, plan);
  if (adopt.length > 0) saveExamPlansLocal(userId, adopt);
  return adopt;
}

export function persistExamPlan(userId: string | null, plans: ExamPlan[], changed: ExamPlan): void {
  saveExamPlansLocal(userId, plans);
  void upsertExamPlanToAccount(userId, changed);
}

export function persistExamPlanDelete(userId: string | null, plans: ExamPlan[], planId: string): void {
  saveExamPlansLocal(userId, plans);
  void deleteExamPlanFromAccount(userId, planId);
}
