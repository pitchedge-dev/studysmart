import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getModelsFor,
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { moderateText, scrubPrompt } from "@/lib/ageTier";

export const maxDuration = 60;

const BodySchema = z.object({
  text: z.string().min(1).max(8000),
  subject: z.string().max(100).optional(),
  state: z.string().max(100).optional(),
});

const StandardsSchema = z.object({
  standards: z
    .array(
      z.object({
        code: z.string(),
        description: z.string(),
        source: z.string(),
      })
    )
    .min(1)
    .max(8),
});

/**
 * Curriculum Standards Tagger (Batch 4, B5) — suggest Common Core /
 * NGSS / state standards for a kit or quiz, from the text the teacher
 * actually pastes. The model may only tag standards that genuinely
 * match the material; every suggestion is a SUGGESTION the teacher
 * confirms in the UI — nothing is applied or stored automatically,
 * and the reply is moderation-checked before it goes back.
 */
export async function POST(req: NextRequest) {
  try {
    const raw = (await req.json()) as unknown;
    const parsed = BodySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Paste the kit or quiz text to tag." }, { status: 400 });
    }
    const { text, subject, state } = parsed.data;
    const cleanText = scrubPrompt(text);
    const models = getModelsFor("guides");
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    const system = [
      "You tag school material with curriculum standards.",
      "Only suggest a standard when the supplied material genuinely teaches or assesses it — never guess a code, and never invent a standard that does not exist.",
      "Prefer Common Core (CCSS) for maths/ELA and NGSS for science; add the teacher's state standards only when you are sure of the code.",
      "Each standard: its code (e.g. CCSS.MATH.CONTENT.8.EE.A.1 or NGSS MS-PS1-1), one plain sentence saying what it covers, and the source (Common Core, NGSS, or the state name).",
      "Return { \"standards\": [{ \"code\", \"description\", \"source\" }] }.",
    ].join(" ");
    const user = [
      subject ? `Subject: ${subject}` : "",
      state ? `State: ${state}` : "",
      `Material to tag:\n${cleanText}`,
    ]
      .filter(Boolean)
      .join("\n");
    let lastErr: unknown = null;
    for (const model of models.slice(0, 3)) {
      try {
        const { object } = await generateObjectSafe({
          model,
          zodSchema: StandardsSchema,
          system,
          messages: [{ role: "user", content: user }],
          maxTokens: 1024,
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(20000),
        });
        const flat = JSON.stringify(object);
        const check = moderateText(flat, "high");
        if (!check.ok) {
          return NextResponse.json(
            { error: `That reply was held back: it tripped the content check (${check.reason}).` },
            { status: 422 }
          );
        }
        return NextResponse.json(object);
      } catch (err) {
        lastErr = err;
        if (isOverloadedError(err) || isRetryableProviderError(err)) continue;
        break;
      }
    }
    const message = lastErr instanceof Error ? lastErr.message : "The generator could not respond.";
    return NextResponse.json({ error: message }, { status: 502 });
  } catch {
    return NextResponse.json({ error: "Could not read that request." }, { status: 400 });
  }
}
