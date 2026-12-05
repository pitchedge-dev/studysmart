import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getModelsFor,
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { daysUntil, extractSyllabusDates, mentionsAssessmentWithoutDate } from "@/lib/syllabus";
import { logCostRoute } from "@/lib/costRouter";

export const maxDuration = 60;

/**
 * POST /api/syllabus-scan — Syllabus Scanner (Batch 3, item 3).
 *
 * Body: { text?: string, image?: data URL } — pasted syllabus text,
 * a photo/screenshot, or a PDF's extracted text (the client extracts
 * PDF text in the browser, as it does for guide generation).
 *
 * Image path: a vision model transcribes ONLY the dates and their
 * labels it can actually read; unreadable dates are reported as
 * unreadable, never guessed. Text path: lib/syllabus.ts parses the
 * dates directly. Either way the response lists real dates with a
 * days-until countdown, and says plainly when no date could be read.
 */

const TranscriptionSchema = z.object({
  text: z.string(),
  readable: z.boolean(),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { text, image } = body as { text?: string; image?: string };
    let syllabusText = typeof text === "string" ? text : "";
    let transcribed = false;

    if ((!syllabusText.trim() || syllabusText.trim().length < 20) && typeof image === "string" && image.startsWith("data:image/")) {
      const models = getModelsFor("reasoning");
      if (models.length === 0) {
        return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
      }
      console.log("[/api/syllabus-scan] cost route:", logCostRoute("syllabus-scan"));
      let lastErr: unknown = null;
      for (const model of models.slice(0, 3)) {
        try {
          const { object } = await generateObjectSafe({
            model,
            zodSchema: TranscriptionSchema,
            system:
              "Transcribe the syllabus in the image exactly as written — every date, test, quiz, exam, project and due date, with the words around each date. Transcribe only what you can actually read. If the image is blurry, cropped or unreadable, set readable to false and text to an empty string. Never guess a date.",
            messages: [
              {
                role: "user",
                content: [
                  { type: "text", text: "Transcribe this syllabus, keeping every date and its label." },
                  { type: "image", image },
                ],
              },
            ],
            maxTokens: 2048,
            maxRetries: 0,
            abortSignal: AbortSignal.timeout(25000),
          });
          if (!object.readable || !object.text.trim()) {
            return NextResponse.json({
              dates: [],
              unreadable: true,
              note: "The syllabus photo could not be read — try a clearer photo, or paste the syllabus text instead.",
            });
          }
          syllabusText = object.text;
          transcribed = true;
          break;
        } catch (err) {
          lastErr = err;
          if (isRetryableProviderError(err)) continue;
          break;
        }
      }
      if (!transcribed && !syllabusText.trim()) {
        if (isOverloadedError(lastErr)) {
          return NextResponse.json({ error: "The AI providers are busy right now — try again in a moment." }, { status: 503 });
        }
        return NextResponse.json({ error: "Couldn't read that syllabus photo. Try pasting the text instead." }, { status: 502 });
      }
    }

    if (!syllabusText.trim()) {
      return NextResponse.json({ error: "Paste your syllabus text or upload a photo of it." }, { status: 400 });
    }
    const dates = extractSyllabusDates(syllabusText);
    if (dates.length === 0) {
      return NextResponse.json({
        dates: [],
        unreadable: mentionsAssessmentWithoutDate(syllabusText, dates),
        note: mentionsAssessmentWithoutDate(syllabusText, dates)
          ? "Your syllabus mentions tests or projects, but no date could be read from it — check the dates and type them in."
          : "No quiz, test or project dates were found in this text.",
      });
    }
    return NextResponse.json({
      dates: dates.map((d) => ({ ...d, daysUntil: daysUntil(d.date) })),
      unreadable: false,
      note: dates.some((d) => d.yearAssumed)
        ? "Some dates had no year written, so the next occurrence of that date was used — check them before you rely on them."
        : "Dates read from your syllabus. Check them against the original before test day.",
      transcribed,
    });
  } catch (err) {
    console.error("[/api/syllabus-scan] error:", err);
    return NextResponse.json({ error: "Couldn't scan that syllabus right now." }, { status: 500 });
  }
}
