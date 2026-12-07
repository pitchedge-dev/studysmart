import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, moderateText, scrubPrompt, tierGuidance, type AgeTierId } from "@/lib/ageTier";
import { getCached, setCached } from "@/lib/ai/cache";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";

export const maxDuration = 60;

const BodySchema = z.object({
  text: z.string().min(1).max(8000),
  subject: z.string().max(100).optional(),
  state: z.string().max(100).optional(),
  /** The students' age tier (Batch 4, B8 — Wave 10): standards are
   *  grade-banded, so the tier tells the tagger which grade band the
   *  material is for and how plain the descriptions should read.
   *  Optional — defaults to Middle when the client sends none. */
  ageTier: z.string().max(50).optional(),
});

/** System prompt for the tagger (Wave 10): the tier guidance is in
 *  the prompt, not just the moderation gate — the tagger only
 *  suggests standards that match this age/grade band, and each
 *  description is written in language a student at that level can
 *  read (very simple words for K–2, precise academic language for
 *  9–12/18+). */
function tagStandardsSystemPrompt(tierId: AgeTierId): string {
  return [
    "You tag school material with curriculum standards.",
    "Only suggest a standard when the supplied material genuinely teaches or assesses it — never guess a code, and never invent a standard that does not exist.",
    "Prefer Common Core (CCSS) for maths/ELA and NGSS for science; add the teacher's state standards only when you are sure of the code.",
    "Each standard: its code (e.g. CCSS.MATH.CONTENT.8.EE.A.1 or NGSS MS-PS1-1), one plain sentence saying what it covers, and the source (Common Core, NGSS, or the state name).",
    "Return { \"standards\": [{ \"code\", \"description\", \"source\" }] }.",
    `The material is for students at this level — only suggest standards for this age/grade band, and write each description in language those students can read: ${tierGuidance(tierId)}`,
  ].join(" ");
}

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
  // Per-section AI service (Dec 5): Standards Tagger AI — its own
  // cache, queue and 5-deep chain. Slot released in the finally.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const raw = (await req.json()) as unknown;
    const parsed = BodySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Paste the kit or quiz text to tag." }, { status: 400 });
    }
    const { text, subject, state, ageTier } = parsed.data;
    const cleanText = scrubPrompt(text);
    // Age tier (Batch 4, B8 — Wave 10): the tagger's prompt AND its
    // moderation gate both run at the students' tier. Was hardcoded
    // "high" for moderation with no tier in the prompt at all.
    const tier = ageTierById(ageTier);
    // Teacher material is always Complex per the Brain's rules.
    const serviceTier = dispatch({
      serviceId: "teacher-material",
      taskKind: "tag-standards",
      inputLength: cleanText.length,
    }).tier;
    const models = serviceModels("teacher-material", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    const system = tagStandardsSystemPrompt(tier.id);
    const user = [
      subject ? `Subject: ${subject}` : "",
      state ? `State: ${state}` : "",
      `Material to tag:\n${cleanText}`,
    ]
      .filter(Boolean)
      .join("\n");
    let lastErr: unknown = null;
    // Identical tagging requests are served from the Teacher AI's
    // cache — no provider call.
    const cacheKeyInput = `subject=${subject ?? ""} state=${state ?? ""} ageTier=${tier.id} text=${cleanText}`;
    const cached = await getCached("teacher-material", serviceTier, cacheKeyInput);
    if (cached) {
      return NextResponse.json({ ...(cached as Record<string, unknown>), cached: true });
    }
    slot = await acquireServiceSlot("teacher-material", serviceTier);
    for (const model of models) {
      try {
        const { object } = await attemptWithService(
          "teacher-material",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: StandardsSchema,
              system,
              messages: [{ role: "user", content: user }],
              maxTokens: 1024,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(20000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        const flat = JSON.stringify(object);
        const check = moderateText(flat, tier.id);
        if (!check.ok) {
          return NextResponse.json(
            { error: `That reply was held back: it tripped the content check (${check.reason}).` },
            { status: 422 }
          );
        }
        await setCached("teacher-material", serviceTier, cacheKeyInput, object);
        return NextResponse.json(object);
      } catch (err) {
        lastErr = err;
        if (isOverloadedError(err) || isRetryableProviderError(err)) continue;
        break;
      }
    }
    const message = lastErr instanceof Error ? lastErr.message : "The generator could not respond.";
    return NextResponse.json({ error: message }, { status: 502 });
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    return NextResponse.json({ error: "Could not read that request." }, { status: 400 });
  } finally {
    slot?.release();
  }
}
