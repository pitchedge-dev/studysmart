import { NextRequest, NextResponse } from "next/server";
import { mergeGuides, weakestGuides, type MergeGuideInput } from "@/lib/panic";
import {
  MAX_CUMULATIVE_TOPICS,
  MAX_FINAL_TEST_QUESTIONS,
  cumulativeTestQuestionCount,
} from "@/lib/finalTest";

/**
 * POST /api/mega-merge — Semester/Finals Mega-Merge (Batch 3, item 20).
 *
 * Body: { guides: [{ title, accuracy, questions[] }] } — 2–10 past
 * guides, supplied by the client from the student's own saved guides.
 * Returns the merged cumulative question pool (de-duplicated) and
 * the weakest guides first, for the weak-spot review kit.
 *
 * Sizing (user correction Dec 11 2026, Wave 36 Job A): a cumulative
 * test is 10 * topics - 5 questions — 2 guides -> 15, 3 -> 25,
 * 7 -> 65, 10 -> 95 — capped at 10 guides. More than 10 guides is
 * refused plainly instead of silently building a different count.
 * The response names the target and the exact shortfall when the
 * guides hold fewer questions than the formula asks for.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const guides = (Array.isArray(body?.guides) ? body.guides : []) as MergeGuideInput[];
    if (guides.length < 2) {
      return NextResponse.json({ error: "Mega-Merge needs at least 2 past guides." }, { status: 400 });
    }
    if (guides.length > MAX_CUMULATIVE_TOPICS) {
      return NextResponse.json(
        {
          error: `Mega-Merge is limited to ${MAX_CUMULATIVE_TOPICS} guides (a ${MAX_FINAL_TEST_QUESTIONS}-question cumulative test) — pick ${MAX_CUMULATIVE_TOPICS} or fewer.`,
        },
        { status: 400 }
      );
    }
    // Wave 35 Job A: round-robin across ALL guides (lib/panic.ts),
    // sized by the cumulative formula (7 guides -> 65), not a
    // front-loaded pool from the first guides.
    const target = cumulativeTestQuestionCount(guides.length);
    const questions = mergeGuides(guides, target);
    const weakest = weakestGuides(guides).map((g) => ({ title: g.title, accuracy: g.accuracy }));
    return NextResponse.json({
      questions,
      questionCount: questions.length,
      target,
      shortfall: Math.max(0, target - questions.length),
      weakest,
    });
  } catch {
    return NextResponse.json({ error: "Couldn't merge those guides." }, { status: 500 });
  }
}
