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
import { logCostRoute } from "@/lib/costRouter";

export const maxDuration = 60;

/**
 * POST /api/debate — Debate the AI (Batch 3, item 12).
 *
 * A 3-minute devil's-advocate mode for History & English. The AI
 * takes the OPPOSITE side, challenges the student's weakest point,
 * and asks for evidence from their own notes. When the student asks
 * for a grade, it scores persuasiveness 1–10 with what was strong
 * and what was missing — from the exchange itself, never from a
 * canned rubric score. The conversation history is supplied by the
 * client each round; nothing is stored server-side.
 */

const DebateSchema = z.object({
  challenge: z.string(),
  evidenceAskedFor: z.string(),
  grade: z
    .object({
      score: z.number().min(1).max(10),
      strong: z.string(),
      missing: z.string(),
    })
    .nullable(),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { topic, subject, position, notes, history, gradeMe, ageTier } = body as {
      topic?: string;
      subject?: string;
      position?: string;
      notes?: string;
      history?: Array<{ role: string; text: string }>;
      gradeMe?: boolean;
      ageTier?: string;
    };
    const cleanTopic = typeof topic === "string" ? topic.trim() : "";
    if (!cleanTopic) {
      return NextResponse.json({ error: "Give a topic to debate." }, { status: 400 });
    }
    const cleanSubject = typeof subject === "string" && subject.trim() ? subject.trim() : "History";
    const models = getModelsFor("chat");
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    console.log("[/api/debate] cost route:", logCostRoute("debate"));
    // Age tier (Batch 4, B8): wording instruction + tutor tone.
    // Defaults to Middle when the client sends none.
    const tier = ageTierById(ageTier);
    const tierNote = tierGuidance(tier.id);
    const transcript = (Array.isArray(history) ? history : [])
      .filter((h) => h && typeof h.text === "string")
      .slice(-8)
      .map((h) => `${h.role === "student" ? "Student" : "AI"}: ${h.text}`)
      .join("\n");
    const system =
      `You are a devil's-advocate debate partner for a ${cleanSubject} student. ` +
      `The student's position is: "${typeof position === "string" && position.trim() ? position.trim() : "not stated yet"}". ` +
      `Your job: argue the OPPOSITE side, find the weakest point in what the student just said, and challenge it with one sharp question that asks for EVIDENCE from their notes — a date, a quote, a source, a fact. ` +
      `Be fair but tough, and keep it short: one challenge, one evidence request. Never invent a historical fact or a quote — if you need a fact, ask the student for it. ` +
      (gradeMe
        ? ` The student asked to be graded: score their persuasiveness 1–10 from THIS debate only — how well they used evidence, answered challenges, and stayed consistent — and name one thing that was strong and one thing that was missing.`
        : ` Do not grade yet (grade is null) — just challenge.`) +
      `\nStudent's notes (the only evidence they may draw on):\n${typeof notes === "string" && notes.trim() ? notes.trim().slice(0, 4000) : "(no notes supplied)"}` +
      (transcript ? `\n\nDebate so far:\n${transcript}` : "") +
      `\n${tierNote}`;
    let lastErr: unknown = null;
    for (const model of models.slice(0, 3)) {
      try {
        const { object } = await generateObjectSafe({
          model,
          zodSchema: DebateSchema,
          system,
          messages: [{ role: "user", content: gradeMe ? "Challenge me once more, then grade my persuasiveness." : "Challenge my position." }],
          maxTokens: 1024,
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(20000),
        });
        // Moderation gate (same pattern as /api/generate): a flagged
        // challenge is refused honestly, never shown.
        const check = moderateText(JSON.stringify(object), tier.id);
        if (!check.ok) {
          return NextResponse.json(
            { error: "That challenge was held back: it tripped the age-appropriate content check. Try a different topic." },
            { status: 422 }
          );
        }
        return NextResponse.json({ challenge: object.challenge, evidenceAskedFor: object.evidenceAskedFor, grade: object.grade });
      } catch (err) {
        lastErr = err;
        if (isRetryableProviderError(err)) continue;
        break;
      }
    }
    if (isOverloadedError(lastErr)) {
      return NextResponse.json({ error: "The AI providers are busy right now — try again in a moment." }, { status: 503 });
    }
    console.error("[/api/debate] all attempts failed:", lastErr);
    return NextResponse.json({ error: "Couldn't start the debate right now — the AI providers didn't answer." }, { status: 502 });
  } catch (err) {
    console.error("[/api/debate] error:", err);
    return NextResponse.json({ error: "Couldn't start the debate right now." }, { status: 500 });
  }
}
