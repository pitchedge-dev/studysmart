import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getModelsFor,
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, moderateText, tierGuidance } from "@/lib/ageTier";

export const maxDuration = 60;

/**
 * Math scratchpad line-checking (Dec 1–3 mega-spec, item 20):
 * the student types or pastes their working, one step per line, and
 * the model checks EACH line in order, flags the first wrong step,
 * and says what went wrong there — it does not just say "wrong" and
 * it never re-solves the whole problem without showing where the
 * working broke. Lines after the first error are reported as
 * "not checked — fix the step above first", because they rest on a
 * broken step.
 */

const CheckLinesSchema = z.object({
  lines: z
    .array(
      z.object({
        line: z.string(),
        /** "ok" | "wrong" | "unchecked" (rests on an earlier wrong step). */
        verdict: z.enum(["ok", "wrong", "unchecked"]),
        /** One or two sentences: what is right/wrong about this step. Empty for unchecked lines. */
        note: z.string(),
      })
    )
    .min(1)
    .max(30),
  /** The correct final answer, when the working reaches one (null when it does not). */
  correctAnswer: z.string().nullable(),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { problem, lines, ageTier } = body as { problem?: string; lines?: string[]; ageTier?: string };
    const cleanLines = (Array.isArray(lines) ? lines : [])
      .map((l) => (typeof l === "string" ? l.trim() : ""))
      .filter((l) => l.length > 0)
      .slice(0, 30);
    if (cleanLines.length === 0) {
      return NextResponse.json({ error: "Write your working, one step per line." }, { status: 400 });
    }
    const models = getModelsFor("guides");
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    const numbered = cleanLines.map((l, i) => `Line ${i + 1}: ${l}`).join("\n");
    // Age tier (Batch 4, B8): wording instruction + tutor tone.
    // Defaults to Middle when the client sends none.
    const tier = ageTierById(ageTier);
    const tierNote = tierGuidance(tier.id);
    const system =
      `You check a student's maths working line by line. ` +
      (typeof problem === "string" && problem.trim() ? `The problem: "${problem}". ` : "") +
      `Check each line IN ORDER against the line(s) before it. The FIRST line that is wrong gets verdict "wrong" with a note saying exactly what is wrong there (wrong arithmetic, wrong rule, a sign error, a dropped term — name it). Every line after the first wrong one gets verdict "unchecked" with an empty note, because it rests on the broken step. Lines before the first error get "ok" with a one-sentence note confirming the step. ` +
      `Return the same number of lines, in the same order, with the original line text. correctAnswer is the right final answer when the working reaches one, otherwise null. ` +
      `Never just give the final answer without checking the lines — the point is finding WHERE the working broke. ` +
      `${tierNote}`;
    let lastErr: unknown = null;
    for (const model of models.slice(0, 3)) {
      try {
        const { object } = await generateObjectSafe({
          model,
          zodSchema: CheckLinesSchema,
          system,
          messages: [{ role: "user", content: `Check my working:\n${numbered}` }],
          maxTokens: 2048,
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(15000),
        });
        // Moderation gate (same pattern as /api/generate): a flagged
        // check is refused honestly, never shown.
        const check = moderateText(JSON.stringify(object), tier.id);
        if (!check.ok) {
          return NextResponse.json(
            { error: "That feedback was held back: it tripped the age-appropriate content check. Try writing your working again." },
            { status: 422 }
          );
        }
        return NextResponse.json({ lines: object.lines, correctAnswer: object.correctAnswer });
      } catch (err) {
        lastErr = err;
        if (isOverloadedError(err) || isRetryableProviderError(err)) continue;
        break;
      }
    }
    console.error("[/api/check-lines] all attempts failed:", lastErr);
    return NextResponse.json(
      { error: "Couldn't check your working right now — the AI providers didn't answer. Try again in a moment." },
      { status: 502 }
    );
  } catch (err) {
    console.error("[/api/check-lines] error:", err);
    return NextResponse.json({ error: "Couldn't check your working right now." }, { status: 500 });
  }
}
