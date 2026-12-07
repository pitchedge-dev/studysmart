import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { getCached, setCached } from "@/lib/ai/cache";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { AGE_TIERS, ageTierById, moderateText, tierGuidance, type AgeTierId } from "@/lib/ageTier";
import { getMyProfile, getSupabaseWithToken } from "@/lib/supabase";

export const maxDuration = 60;

/**
 * Age tier for this request, in priority order (Wave 10 — same
 * pattern as /api/teach-back):
 * 1. a valid tier the client sent in the body — the app sends the
 *    signed-in student's profile.age_tier;
 * 2. the signed-in caller's profile tier, read from their Supabase
 *    access token when the body sent none;
 * 3. "middle" (the ageTierById default) only when neither is
 *    available. A missing tier is never an error.
 */
function validTierId(value: unknown): AgeTierId | null {
  return typeof value === "string" && AGE_TIERS.some((t) => t.id === value)
    ? (value as AgeTierId)
    : null;
}

/** Read the caller's profile tier from their Supabase access token
 *  (same Bearer <redacted> as /api/classes/mine). Null when there is
 *  no token, the token is not a signed-in user, or the profile has
 *  no tier — the request then falls back to "middle". Never throws. */
async function profileAgeTier(req: NextRequest): Promise<string | null> {
  try {
    const token =
      /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]?.trim() ?? null;
    if (!token) return null;
    const sb = getSupabaseWithToken(token);
    if (!sb) return null;
    const { data, error } = await sb.auth.getUser(token);
    const user = !error ? data?.user ?? null : null;
    if (!user) return null;
    const profile = await getMyProfile(user.id).catch(() => null);
    const tier = profile?.age_tier;
    return typeof tier === "string" && tier.trim() ? tier.trim() : null;
  } catch {
    return null;
  }
}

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
  // Per-section AI service (Dec 5): Step Checker AI — its own cache,
  // queue and 5-deep chain. The slot is released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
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
    const numbered = cleanLines.map((l, i) => `Line ${i + 1}: ${l}`).join("\n");
    // The StudySMART Brain decides the tier: a single-line check
    // is a small job (Easy), a full page of working is multi-step
    // reasoning (Complex).
    const serviceTier = dispatch({
      serviceId: "check-lines",
      taskKind: cleanLines.length === 1 ? "single-question-check" : undefined,
      inputLength: numbered.length,
      needsMultiStep: cleanLines.length > 1,
    }).tier;
    const models = serviceModels("check-lines", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    // Age tier (Batch 4, B8; Wave 10): wording instruction + tutor
    // tone. Body first, then the signed-in caller's profile tier —
    // "middle" only when neither is available. The profile lookup
    // runs only when the body sent no valid tier.
    const tier = ageTierById(
      validTierId(ageTier) ?? validTierId(await profileAgeTier(req))
    );
    const tierNote = tierGuidance(tier.id);
    const system =
      `You check a student's maths working line by line. ` +
      (typeof problem === "string" && problem.trim() ? `The problem: "${problem}". ` : "") +
      `Check each line IN ORDER against the line(s) before it. The FIRST line that is wrong gets verdict "wrong" with a note saying exactly what is wrong there (wrong arithmetic, wrong rule, a sign error, a dropped term — name it). Every line after the first wrong one gets verdict "unchecked" with an empty note, because it rests on the broken step. Lines before the first error get "ok" with a one-sentence note confirming the step. ` +
      `Return the same number of lines, in the same order, with the original line text. correctAnswer is the right final answer when the working reaches one, otherwise null. ` +
      `Never just give the final answer without checking the lines — the point is finding WHERE the working broke. ` +
      `${tierNote}`;
    // Identical check requests are served from the Step Checker AI's
    // cache — no provider call.
    const cacheKeyInput = JSON.stringify({
      problem: typeof problem === "string" ? problem.trim() : "",
      lines: cleanLines,
      ageTier: tier.id,
    });
    const cached = (await getCached(
      "check-lines",
      serviceTier,
      cacheKeyInput
    )) as Record<string, unknown> | null;
    if (cached) {
      return NextResponse.json({ ...cached, cached: true });
    }
    slot = await acquireServiceSlot("check-lines", serviceTier);
    let lastErr: unknown = null;
    for (const model of models) {
      try {
        const { object } = await attemptWithService(
          "check-lines",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: CheckLinesSchema,
              system,
              messages: [{ role: "user", content: `Check my working:\n${numbered}` }],
              maxTokens: 2048,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(15000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        // Moderation gate (same pattern as /api/generate): a flagged
        // check is refused honestly, never shown.
        const check = moderateText(JSON.stringify(object), tier.id);
        if (!check.ok) {
          return NextResponse.json(
            { error: "That feedback was held back: it tripped the age-appropriate content check. Try writing your working again." },
            { status: 422 }
          );
        }
        const payload = { lines: object.lines, correctAnswer: object.correctAnswer };
        await setCached("check-lines", serviceTier, cacheKeyInput, payload);
        return NextResponse.json(payload);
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
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/check-lines] error:", err);
    return NextResponse.json({ error: "Couldn't check your working right now." }, { status: 500 });
  } finally {
    slot?.release();
  }
}
