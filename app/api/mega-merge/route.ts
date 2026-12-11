import { NextRequest, NextResponse } from "next/server";
import { mergeGuides, weakestGuides, type MergeGuideInput } from "@/lib/panic";
import { testQuestionCountForTopics } from "@/lib/finalTest";

/**
 * POST /api/mega-merge — Semester/Finals Mega-Merge (Batch 3, item 20).
 *
 * Body: { guides: [{ title, accuracy, questions[] }] } — 2–10 past
 * guides, supplied by the client from the student's own saved guides.
 * Returns the merged cumulative question pool (de-duplicated) and
 * the weakest guides first, for the weak-spot review kit.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const guides = (Array.isArray(body?.guides) ? body.guides : []) as MergeGuideInput[];
    if (guides.length < 2) {
      return NextResponse.json({ error: "Mega-Merge needs at least 2 past guides." }, { status: 400 });
    }
    // Wave 35 Job A: round-robin across ALL guides (lib/panic.ts),
    // sized by the topics scaling rule (7 guides -> 56), not a
    // front-loaded 50 from the first guides.
    const questions = mergeGuides(guides, testQuestionCountForTopics(guides.length));
    const weakest = weakestGuides(guides).map((g) => ({ title: g.title, accuracy: g.accuracy }));
    return NextResponse.json({ questions, questionCount: questions.length, weakest });
  } catch {
    return NextResponse.json({ error: "Couldn't merge those guides." }, { status: 500 });
  }
}
