import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { logCostRoute, type CostTaskKind } from "@/lib/costRouter";
import { getCached, setCached } from "@/lib/ai/cache";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";
import type { ExplainerScene, ExplainerStyle } from "@/lib/videoExplainer";
import {
  capVideoScenesForStyle,
  ensurePracticeAfterEachConcept,
  HUMAN_NARRATION_TONE_INSTRUCTION,
  humanizeExplainerScenes,
} from "@/lib/videoExplainer";
import { ensureScriptStructure } from "@/lib/videoStyle";
import { moderateText, type AgeTierId } from "@/lib/ageTier";
import {
  buildVideoExplainerSystemPrompt,
  resolveAgeTierId,
} from "@/lib/wave10-age-tier-c";
import { enforcePlanLimit, recordUsageEvent } from "@/lib/planServer";
export const maxDuration = 60;

/**
 * POST /api/video-explainer — AI Video Explainer script (Batch 3, item 10).
 *
 * Live provider chain only; no custom video model is built here (the
 * dual-track rule: live APIs now, custom model in background only).
 * The route writes the SCRIPT — scenes with narration, on-screen
 * text and a visual direction — from the student's own notes / topic
 * / PDF text. The client renders the scenes as an animated,
 * narrated explainer (Canvas-style slides + browser speech
 * synthesis) and captures it with MediaRecorder where the browser
 * allows it. Nothing here invents facts beyond the supplied notes:
 * when no notes are supplied, the script is built from the topic
 * alone and the response says so.
 */

const SceneSchema = z.object({
  title: z.string(),
  narration: z.string(),
  onScreenText: z.string(),
  visual: z.string(),
  /** "concept" teaches one idea; "practice" is the small check
   *  after it (Wave 11 Job 3). Absent means "concept". */
  kind: z.enum(["concept", "practice"]).optional(),
  /** Script-shape role (Wave 41): hook first, teach scenes, recap,
   *  closing question last. Absent means "teach". */
  role: z.enum(["hook", "teach", "recap", "closing"]).optional(),
  /** One visual-gag direction tied to the scene's idea (Wave 41
   *  FUN RULE) — what the character does that gets a laugh. */
  gag: z.string().optional(),
  /** Which concept this scene belongs to ("concept-1", …). A
   *  practice scene's conceptId must match the concept scene
   *  right before it. */
  conceptId: z.string().optional(),
  /** Practice scenes only: the question, about the concept just
   *  learned — never about a different concept. */
  question: z.string().optional(),
  options: z.array(z.string()).optional(),
  correctAnswer: z.string().optional(),
  explanation: z.string().optional(),
  pauseSeconds: z.number().optional(),
});

const ExplainerSchema = z.object({
  title: z.string(),
  // Hook + teach scenes (each with a practice scene after it) +
  // recap + closing — a deep-dive is 5–6 teach scenes, so up to
  // 6 + 6 + 3 = 15 scenes; 16 leaves one spare.
  scenes: z.array(SceneSchema).min(2).max(16),
});

export async function POST(req: NextRequest) {
  // Per-section AI service (Dec 5): the Video Explainer AI runs on
  // its own service tier with its own cache, queue and 5-deep
  // fallback chain — a quota failure here never touches another
  // section's budget. The slot is released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const { topic, notes, educationLevel, style, ageTier } = body as {
      topic?: string;
      notes?: string;
      educationLevel?: string;
      style?: ExplainerStyle;
      /** Age & grade tier (Batch 4, B8) — shapes narration tone. */
      ageTier?: string;
    };
    const cleanTopic = typeof topic === "string" ? topic.trim() : "";
    const cleanNotes = typeof notes === "string" ? notes.trim() : "";
    if (!cleanTopic && !cleanNotes) {
      return NextResponse.json({ error: "Give a topic or some notes to explain." }, { status: 400 });
    }
    // Wave 45: Free = 1 lifetime Video Studio preview (server
    // enforced for signed-in users; signed-out/pre-migration
    // degrade is documented in lib/planServer.ts).
    const planGate = await enforcePlanLimit(req.headers, "video");
    if (!planGate.allowed) return planGate.response;
    const chosenStyle: ExplainerStyle =
      style === "quick" || style === "deep-dive" || style === "story" ? style : "quick";
    // The StudySMART Brain routes video scripts to the Complex tier
    // (video-explainer is an always-complex service: multimodal,
    // multi-scene generation).
    const serviceTier = dispatch({
      serviceId: "video-explainer",
      taskKind: "video-script",
      inputLength: cleanTopic.length + cleanNotes.length,
      needsMultiStep: true,
    }).tier;
    const models = serviceModels("video-explainer", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    const task: CostTaskKind = "video-script";
    console.log("[/api/video-explainer] cost route:", logCostRoute(task));
    const level = typeof educationLevel === "string" && educationLevel.trim() ? educationLevel.trim() : "general";
    // Age & grade tier (Batch 4, B8; Wave 10): body first, then the
    // signed-in caller's profile tier — "middle" only when neither
    // is available. See lib/wave10-age-tier-c.ts.
    const tier: AgeTierId = await resolveAgeTierId(ageTier, req.headers);
    const system = buildVideoExplainerSystemPrompt({
      level,
      style: chosenStyle,
      topic: cleanTopic,
      notes: cleanNotes,
      tierId: tier,
    }) +
      // Wave 17 Job 2 — the narration must sound like a tutor
      // talking to one student, not a textbook page read aloud.
      // The instruction keeps the age-tier vocabulary and changes
      // only the tone; humanizeExplainerScenes below is the
      // deterministic backstop for scripts where the model
      // ignored it (and for cached scripts written before it).
      ` ${HUMAN_NARRATION_TONE_INSTRUCTION}`;
    let lastErr: unknown = null;
    // Identical script requests (600 students, same topic) are
    // served from the Video Explainer AI's cache — no provider call.
    // popstyle-v1 (Wave 41): scripts cached before the
    // hook/teach/recap/closing shape must not be served as the
    // new style — the version prefix orphans them.
    const cacheKeyInput = `popstyle-v1 style=${chosenStyle} level=${level} ageTier=${tier} topic=${cleanTopic} notes=${cleanNotes}`;
    const cached = await getCached("video-explainer", serviceTier, cacheKeyInput);
    if (cached) {
      const cachedScenes = capVideoScenesForStyle(
        humanizeExplainerScenes(
          ensurePracticeAfterEachConcept(
            ensureScriptStructure(
              (cached as { title: string; scenes: ExplainerScene[] }).scenes ?? []
            )
          )
        ),
        chosenStyle
      );
      if (planGate.ctx.serverEnforced && planGate.ctx.user && planGate.ctx.sb) {
        await recordUsageEvent(planGate.ctx.sb, planGate.ctx.user.id, "video");
      }
      return NextResponse.json({
        ...(cached as { title: string; scenes: unknown[] }),
        scenes: cachedScenes,
        style: chosenStyle,
        notesOnly: !cleanNotes,
        cached: true,
      });
    }
    // No cache hit — take a queue slot before calling any provider.
    slot = await acquireServiceSlot("video-explainer", serviceTier);
    for (const model of models) {
      try {
        const { object } = await attemptWithService(
          "video-explainer",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: ExplainerSchema,
              system,
              messages: [{ role: "user", content: "Write the explainer video script." }],
              maxTokens: 6000,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(25000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        // Batch 4, B8 — moderation gate on the script before it is
        // returned: a flagged script is refused honestly instead of
        // being shown to the student.
        //
        // Wave 11 Job 3 — practice safety net: guarantee a small
        // practice problem after EVERY concept scene, tied to that
        // same concept (a dropped or wrong-concept practice is
        // repaired from the concept's own words — never invented).
        // Wave 17 Job 2 — humanise the narration (contractions,
        // no stiff openers) before moderation and caching, so the
        // cached script already speaks human.
        // Wave 41 — script shape: hook → teach → recap → closing,
        // guaranteed even when the model drops a framing scene
        // (built only from the teach scenes' own words — see
        // lib/videoStyle.ts ensureScriptStructure).
        // Wave 42 — the length option constrains the video: a
        // "quick" script is capped to ~60s (teach count, narration
        // words, practice pause) whatever the model returned.
        const scenes = capVideoScenesForStyle(
          humanizeExplainerScenes(
            ensurePracticeAfterEachConcept(ensureScriptStructure(object.scenes))
          ),
          chosenStyle
        );
        if (!moderateText(JSON.stringify({ title: object.title, scenes }), tier).ok) {
          return NextResponse.json(
            { error: "This explainer couldn't be written as asked — please try a different topic or wording." },
            { status: 422 }
          );
        }
        const response = {
          title: object.title,
          style: chosenStyle,
          scenes,
          notesOnly: !cleanNotes,
        };
        await setCached("video-explainer", serviceTier, cacheKeyInput, {
          title: object.title,
          scenes,
        });
        if (planGate.ctx.serverEnforced && planGate.ctx.user && planGate.ctx.sb) {
          await recordUsageEvent(planGate.ctx.sb, planGate.ctx.user.id, "video");
        }
        return NextResponse.json(response);
      } catch (err) {
        lastErr = err;
        if (isRetryableProviderError(err)) continue;
        break;
      }
    }
    if (isOverloadedError(lastErr)) {
      return NextResponse.json({ error: "The AI providers are busy right now — try again in a moment." }, { status: 503 });
    }
    console.error("[/api/video-explainer] all attempts failed:", lastErr);
    return NextResponse.json({ error: "Couldn't write that explainer right now — the AI providers didn't answer." }, { status: 502 });
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/video-explainer] error:", err);
    return NextResponse.json({ error: "Couldn't write that explainer right now." }, { status: 500 });
  } finally {
    slot?.release();
  }
}
