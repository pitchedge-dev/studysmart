import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  requireFamilyAuth,
  loadFamilyForUser,
  loadProfileNames,
} from "@/lib/familyServer";
import { isParentOfChild, linkedChildren } from "@/lib/familyPortal";
import {
  buildParentWeeklyReport,
  renderWeeklyReportHtml,
  renderWeeklyReportText,
  weeklyReportSubject,
  type ParentWeeklyReport,
} from "@/lib/parentWeeklyReport";
import { parentEmailReadiness } from "@/lib/wave108Ideas";

export const maxDuration = 30;

/**
 * Wave 65 — Parent weekly report.
 *
 * GET  /api/family/weekly-report?childId=…  → this week's report
 *      (JSON + rendered email HTML/text) for ONE linked child.
 * POST /api/family/weekly-report {childId} → same, plus queue the
 *      rendered email as a draft row in parent_report_queue
 *      (migration 0092).
 *
 * Privacy: caller must be a parent seat in the child's family
 * (isParentOfChild) — a parent can never read another family's
 * child, and a child account gets nothing here.
 *
 * SENDING IS OFF: no sender email exists yet (Aarav names the
 * from-address after buying the domain email). POST only queues a
 * draft (status='queued'); nothing is emailed. When a sender is
 * configured, a Sunday worker drains the queue. If migration 0092
 * is not applied yet, POST returns queued:false honestly and the
 * in-app report still works.
 */
async function loadReport(
  req: NextRequest,
  childId: string | null
): Promise<
  | { ok: true; report: ParentWeeklyReport; childId: string; parentId: string; parentEmail: string | null; db: SupabaseClient }
  | { ok: false; status: number; message: string }
> {
  const auth = await requireFamilyAuth(req);
  if (!auth.ok) return { ok: false, status: auth.status, message: auth.message };
  const { live, family } = await loadFamilyForUser(auth.db, auth.userId);
  if (!live || !family) {
    return {
      ok: false,
      status: 409,
      message: live
        ? "This account is not linked to a family yet."
        : "Family tables are not live yet.",
    };
  }
  const children = linkedChildren(family);
  const targetId = childId ?? children[0]?.userId ?? null;
  if (!targetId || !isParentOfChild(family, auth.userId, targetId)) {
    return {
      ok: false,
      status: 403,
      message: "Weekly reports are only for a parent linked to that child.",
    };
  }

  const now = new Date();
  const since60 = new Date(now.getTime() - 60 * 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);
  const [names, activityRes, guidesRes, arenaRes, errorsRes] =
    await Promise.all([
      loadProfileNames(auth.db, [targetId]),
      auth.db
        .from("study_activity")
        .select(
          "activity_date, xp, questions_answered, questions_correct, guides_generated, sections_completed, concepts_mastered, arena_games"
        )
        .eq("user_id", targetId)
        .gte("activity_date", since60),
      auth.db
        .from("study_guides")
        .select("topic, kind, subject_tag, created_at")
        .eq("user_id", targetId)
        .order("created_at", { ascending: false })
        .limit(60),
      auth.db
        .from("arena_scores")
        .select("topic, correct, answered, played_at")
        .eq("user_id", targetId)
        .order("played_at", { ascending: false })
        .limit(60),
      auth.db
        .from("guide_errors")
        .select(
          "guide_key, concept_title, module_title, misses, correct_streak, total_attempts, updated_at"
        )
        .eq("user_id", targetId)
        .limit(500),
    ]);

  const report = buildParentWeeklyReport({
    childName: names.get(targetId) ?? "Your child",
    activityRows: activityRes.data ?? [],
    guideRows: guidesRes.data ?? [],
    arenaRows: arenaRes.data ?? [],
    errorRows: errorsRes.data ?? [],
    now,
  });
  return {
    ok: true,
    report,
    childId: targetId,
    parentId: auth.userId,
    parentEmail: auth.email,
    db: auth.db,
  };
}

export async function GET(req: NextRequest) {
  const childId = req.nextUrl.searchParams.get("childId");
  const loaded = await loadReport(req, childId);
  if (!loaded.ok)
    return NextResponse.json(
      { ok: false, message: loaded.message },
      { status: loaded.status }
    );
  return NextResponse.json({
    ok: true,
    childId: loaded.childId,
    report: loaded.report,
    subject: weeklyReportSubject(loaded.report),
    html: renderWeeklyReportHtml(loaded.report),
    text: renderWeeklyReportText(loaded.report),
    sending: parentEmailReadiness(process.env).note,
    senderReady: parentEmailReadiness(process.env).ready,
  });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as {
    childId?: string;
  } | null;
  const loaded = await loadReport(req, body?.childId ?? null);
  if (!loaded.ok)
    return NextResponse.json(
      { ok: false, message: loaded.message },
      { status: loaded.status }
    );
  const subject = weeklyReportSubject(loaded.report);
  const html = renderWeeklyReportHtml(loaded.report);
  const text = renderWeeklyReportText(loaded.report);

  // Queue as draft only — never send from here.
  const { error } = await loaded.db.from("parent_report_queue").insert({
    parent_user_id: loaded.parentId,
    child_user_id: loaded.childId,
    parent_email: loaded.parentEmail,
    week_start: loaded.report.weekStart,
    week_end: loaded.report.weekEnd,
    subject,
    html,
    text_body: text,
    status: "queued",
  });
  return NextResponse.json({
    ok: true,
    childId: loaded.childId,
    report: loaded.report,
    subject,
    queued: !error,
    queueNote: error
      ? "Report built, but the draft queue table is not applied yet (migration 0092) — nothing was emailed."
      : parentEmailReadiness(process.env).ready
        ? "Draft queued — sender configured, Sunday worker will send it."
        : "Draft queued. Nothing is emailed until a sender address is configured.",
  });
}
