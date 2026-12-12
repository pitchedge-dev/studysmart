import { NextRequest, NextResponse } from "next/server";
import {
  STUDY_PACT_NOT_SET_UP_MESSAGE,
  crossedGoal,
  isDateKey,
  isMissingStudyPactTable,
  isPlausibleLocalDate,
  isStudyPactGoalKind,
  nextProgressCount,
} from "@/lib/studyPact";
import {
  STUDY_PACTS_TABLE,
  STUDY_PACT_PROGRESS_TABLE,
  authenticatePactCaller,
  insertPactNotification,
  otherParticipant,
  type StudyPactProgressRow,
  type StudyPactRow,
} from "@/lib/studyPactServer";

/**
 * POST /api/study-pact/progress { kind, localDate, accessToken }
 *
 * Records ONE real activity event toward every active pact of
 * the caller's whose goal kind matches:
 *   - "flashcards"   — one graded flashcard review
 *   - "pomodoro"     — one completed 25-min focus session
 *   - "guide_module" — one finished guide module checkpoint
 * The server increments by exactly 1 (the client never sends a
 * count), capped at the goal, so repeat events after completion
 * are idempotent. On the exact event that completes today's
 * goal, the pact friend gets a "finished today's goal"
 * notification in the top banner (dedupe-keyed: once per day).
 *
 * There is deliberately no way to mark a goal done by hand —
 * this route is only called from the real activity hooks, and
 * the local date must be within a day of the server's UTC date
 * (no backdating a missed day to save a streak).
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function fail(message: string, status: number, extra?: object) {
  return NextResponse.json(
    { ok: false, message, ...extra },
    { status, headers: NO_STORE }
  );
}

export async function POST(req: NextRequest) {
  try {
    const body: unknown = await req.json().catch(() => null);
    const record =
      body && typeof body === "object"
        ? (body as Record<string, unknown>)
        : {};
    if (!isStudyPactGoalKind(record.kind)) {
      return fail("Unknown activity type.", 400);
    }
    const kind = record.kind;
    const localDate = isDateKey(record.localDate)
      ? record.localDate
      : new Date().toISOString().slice(0, 10);
    if (!isPlausibleLocalDate(localDate)) {
      return fail(
        "Your device date looks wrong — check it and try again.",
        400
      );
    }

    const caller = await authenticatePactCaller(record.accessToken);
    if (!caller) {
      // Signed-out studying is normal — progress simply is not
      // recorded toward any pact (pacts need an account).
      return fail("Sign in to track Study Pact progress.", 401);
    }
    const { userId, sb } = caller;

    const { data: pactData, error: pactError } = await sb
      .from(STUDY_PACTS_TABLE)
      .select("id, requester_id, addressee_id, goal_kind, goal_count, status, created_at")
      .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`)
      .eq("status", "active")
      .eq("goal_kind", kind);
    if (pactError) {
      if (isMissingStudyPactTable(pactError)) {
        return fail(STUDY_PACT_NOT_SET_UP_MESSAGE, 503, {
          needsMigration: true,
        });
      }
      console.error("[study-pact/progress] pact load failed:", pactError.message);
      return fail("Could not record progress. Try again.", 500);
    }
    const pacts = (pactData ?? []) as StudyPactRow[];
    if (pacts.length === 0) {
      // No active pact tracks this activity — a clean no-op.
      return NextResponse.json(
        { ok: true, recorded: 0 },
        { headers: NO_STORE }
      );
    }

    let recorded = 0;
    for (const pact of pacts) {
      const { data: existingData, error: existingError } = await sb
        .from(STUDY_PACT_PROGRESS_TABLE)
        .select("pact_id, user_id, progress_date, count, completed_at")
        .eq("pact_id", pact.id)
        .eq("user_id", userId)
        .eq("progress_date", localDate)
        .maybeSingle();
      if (existingError) {
        if (isMissingStudyPactTable(existingError)) {
          return fail(STUDY_PACT_NOT_SET_UP_MESSAGE, 503, {
            needsMigration: true,
          });
        }
        console.error(
          "[study-pact/progress] progress load failed:",
          existingError.message
        );
        return fail("Could not record progress. Try again.", 500);
      }
      const existing = existingData as StudyPactProgressRow | null;
      const before = existing?.count ?? 0;
      const after = nextProgressCount(before, pact.goal_count);
      const now = new Date().toISOString();
      const completedNow = crossedGoal(before, after, pact.goal_count);

      if (!existing) {
        const { error } = await sb
          .from(STUDY_PACT_PROGRESS_TABLE)
          .insert({
            pact_id: pact.id,
            user_id: userId,
            progress_date: localDate,
            count: after,
            completed_at: completedNow ? now : null,
            updated_at: now,
          });
        if (error && error.code !== "23505") {
          console.error(
            "[study-pact/progress] insert failed:",
            error.message
          );
          return fail("Could not record progress. Try again.", 500);
        }
        if (error?.code === "23505") {
          // A concurrent event created today's row first — fall
          // through to the update path with a fresh read.
          const { data: fresh } = await sb
            .from(STUDY_PACT_PROGRESS_TABLE)
            .select("count, completed_at")
            .eq("pact_id", pact.id)
            .eq("user_id", userId)
            .eq("progress_date", localDate)
            .maybeSingle();
          const freshCount =
            (fresh as { count?: number } | null)?.count ?? after;
          const freshAfter = nextProgressCount(freshCount, pact.goal_count);
          const freshCrossed = crossedGoal(
            freshCount,
            freshAfter,
            pact.goal_count
          );
          await sb
            .from(STUDY_PACT_PROGRESS_TABLE)
            .update({
              count: freshAfter,
              completed_at:
                (fresh as { completed_at?: string | null } | null)
                  ?.completed_at ?? (freshCrossed ? now : null),
              updated_at: now,
            })
            .eq("pact_id", pact.id)
            .eq("user_id", userId)
            .eq("progress_date", localDate);
          if (freshCrossed) {
            await insertPactNotification(sb, {
              pactId: pact.id,
              recipientId: otherParticipant(pact, userId),
              actorId: userId,
              type: "friend_completed",
              progressDate: localDate,
            });
          }
          recorded += 1;
          continue;
        }
      } else if (after !== before) {
        const { error } = await sb
          .from(STUDY_PACT_PROGRESS_TABLE)
          .update({
            count: after,
            completed_at: existing.completed_at ?? (completedNow ? now : null),
            updated_at: now,
          })
          .eq("pact_id", pact.id)
          .eq("user_id", userId)
          .eq("progress_date", localDate);
        if (error) {
          console.error(
            "[study-pact/progress] update failed:",
            error.message
          );
          return fail("Could not record progress. Try again.", 500);
        }
      }
      // after === before: already complete today — idempotent no-op.

      if (completedNow) {
        await insertPactNotification(sb, {
          pactId: pact.id,
          recipientId: otherParticipant(pact, userId),
          actorId: userId,
          type: "friend_completed",
          progressDate: localDate,
        });
      }
      recorded += 1;
    }

    return NextResponse.json(
      { ok: true, recorded },
      { headers: NO_STORE }
    );
  } catch {
    return fail("Could not record progress. Try again.", 500);
  }
}
