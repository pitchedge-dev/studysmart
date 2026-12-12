import { NextRequest, NextResponse } from "next/server";
import { generateText, type CoreMessage } from "ai";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
  modelLabel,
  OVERLOADED_MESSAGE,
} from "@/lib/gemini";
import { getCached, setCached } from "@/lib/ai/cache";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
  stripModelLabels,
} from "@/lib/ai/run";
import {
  CHAT_TOTAL_BUDGET_MS,
  chatAttemptCapMs,
  classifyChatError,
  summarizeChatAttempts,
  type ChatAttemptRecord,
} from "@/lib/chatFallback";
import {
  buildChatSystemPrompt,
  tutorCacheKeyInput,
} from "@/lib/homeworkTutor";
import { ageTierById, moderateText, type AgeTierId } from "@/lib/ageTier";
// Free-plan enforcement (Dec 5, plans job): server-side usage check
// before serving, usage recorded only after a reply is served.
import { enforcePlanLimit, recordUsageEvent, type PlanContext } from "@/lib/planServer";
import {
  buildImageNote,
  formatTextAttachments,
  hasVisionModel,
  isVisionCapableModel,
  NO_VISION_REPLY,
  normalizeChatAttachments,
  type ChatAttachment,
} from "@/lib/homeworkUploads";

export const maxDuration = 60;

type ChatMessage = { role: "user" | "assistant"; content: string };

/**
 * Build the message list for ONE model in the chain.
 *
 * Attachments ride only on the LAST user message (they were sent
 * with it). Text-file / PDF text is appended as a labelled block
 * for every model — text is text. Images go in as image content
 * ONLY for vision-capable models; for a text-only model the image
 * is stripped and a plain note says it cannot see images, so it
 * says so instead of guessing what the image shows. History
 * messages are unchanged text.
 */
function messagesForModel(
  messages: ChatMessage[],
  attachments: ChatAttachment[],
  seesImages: boolean
): CoreMessage[] {
  const images = attachments.filter((a) => a.kind === "image");
  const textBlock = formatTextAttachments(attachments);
  return messages.map((m, i) => {
    const isLast = i === messages.length - 1;
    if (m.role !== "user" || !isLast || attachments.length === 0) {
      return { role: m.role, content: m.content } as CoreMessage;
    }
    const text =
      m.content +
      textBlock +
      (images.length > 0 && !seesImages
        ? `\n\n${buildImageNote(images.length)}`
        : "");
    if (images.length === 0 || !seesImages) {
      return { role: "user", content: text } as CoreMessage;
    }
    return {
      role: "user",
      content: [
        { type: "text", text },
        ...images.map((img) => ({
          type: "image" as const,
          image: img.dataUrl as string,
        })),
      ],
    } as CoreMessage;
  });
}

/** A body/profile value is a real tier only when it names one of the
 *  five ids in lib/ageTier.ts. ageTierById silently maps anything
 *  else to Middle, so this check is what stops an unknown value
 *  from winning over the profile tier below — and what stops a
 *  stored null from counting as a tier. */
function validTierId(value: unknown): AgeTierId | null {
  if (typeof value !== "string") return null;
  const tier = ageTierById(value);
  return tier.id === value ? tier.id : null;
}

/**
 * Wave 10 — read the signed-in user's age tier from their profile
 * row (profiles.age_tier, migration 0020). Uses the plan gate's
 * already-resolved user + token-scoped client, so no second auth
 * lookup. Null when there is no signed-in user, no tier stored, or
 * the read fails: the caller then falls back to Middle, exactly as
 * before. A failed profile read must never fail a chat reply.
 */
async function profileAgeTier(ctx: PlanContext): Promise<AgeTierId | null> {
  if (!ctx.user || !ctx.sb) return null;
  try {
    const { data } = await ctx.sb
      .from("profiles")
      .select("age_tier")
      .eq("user_id", ctx.user.id)
      .maybeSingle();
    return validTierId((data as { age_tier?: unknown } | null)?.age_tier);
  } catch {
    return null;
  }
}

/**
 * Wave 10 — the tier for this request. A valid tier in the body
 * wins (Homework Help, the Tutor Panel and the guide rewrite all
 * send the profile tier); otherwise the signed-in user's profile
 * tier (the Assignment Builder path sends no tier); otherwise
 * Middle. A body tier of "" or "nonsense" no longer silently
 * becomes Middle while a real profile tier exists.
 */
async function resolveRequestAgeTier(
  bodyTier: unknown,
  ctx: PlanContext
): Promise<AgeTierId> {
  return validTierId(bodyTier) ?? (await profileAgeTier(ctx)) ?? "middle";
}

export async function POST(req: NextRequest) {
  // Per-section AI service (Dec 5): the Tutor AI runs on its own
  // service tier with its own cache, queue and 5-deep fallback
  // chain — a quota failure here never touches another section's
  // budget. The slot is released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const { messages, studyGuide, context, hintMode, homeworkMode, strictHintOnly, ageTier } = body as {
      messages?: ChatMessage[];
      studyGuide?: string;
      context?: string;
      hintMode?: boolean;
      /** Homework Help: strict hint-first mode — never just gives the
       *  answer (see lib/homeworkTutor.ts). Wins over hintMode. */
      homeworkMode?: boolean;
      /** Wave 45 Part 5 — parent-set strict hint-only; only ever
       *  restricts the tutor further. */
      strictHintOnly?: boolean;
      /** Attachments sent with the last user message (images as
       *  resized data URLs, text/PDF as extracted text). */
      attachments?: unknown;
      /** Age & grade tier (Batch 4, B8). */
      ageTier?: string;
    };

    if (!Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json(
        { error: "Provide at least one message." },
        { status: 400 }
      );
    }

    // Validate the attachments before any model is tried: a forged
    // request with a huge data URL or a 4th file is a plain 400,
    // not a chain that burns its budget on it.
    const { attachments, error: attachmentsError } =
      normalizeChatAttachments(body.attachments);
    if (attachmentsError) {
      return NextResponse.json({ error: attachmentsError }, { status: 400 });
    }
    const hasImages = attachments.some((a) => a.kind === "image");

    // The StudySMART Brain routes by task: Homework Help is always
    // Complex; a plain tutor question is Easy when it is short and
    // has no image, Complex when it is long or has an image.
    const totalInputLength =
      messages.reduce((n, m) => n + (m.content?.length ?? 0), 0) +
      (typeof studyGuide === "string" ? studyGuide.length : 0) +
      (typeof context === "string" ? context.length : 0);
    const serviceTier = dispatch({
      serviceId: "tutor-chat",
      taskKind: homeworkMode ? "homework-help" : "tutor-chat",
      inputLength: totalInputLength,
      hasImage: hasImages,
    }).tier;
    const models = serviceModels("tutor-chat", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }

    // Honest no-vision path: the student attached an image, but NO
    // model in the chain can see images. Do not call any provider —
    // a text-only model would have to guess what the image shows.
    // Answer plainly as the tutor instead, and invite the student
    // to describe the problem in words. (Text-only attachments do
    // not need vision, so they never take this path.)
    if (hasImages && !hasVisionModel(models.map((m) => modelLabel(m)))) {
      return NextResponse.json({ reply: NO_VISION_REPLY });
    }

    // Free-plan enforcement (Dec 5, plans job): a signed-in Free user
    // who already sent 4 homework problems today gets a 429 + an
    // honest limit message and NO model call runs. Signed-out users
    // serve as before (client localStorage limits apply); Scholar /
    // school users are unlimited; when the usage table is not applied
    // live yet the route serves and does not pretend it counted.
    // (The no-vision reply above is not a served answer, so it is
    // neither gated nor counted.)
    const planGate = await enforcePlanLimit(req.headers, "homework");
    if (!planGate.allowed) return planGate.response;
    const recordHomeworkUse = async (): Promise<void> => {
      const ctx = planGate.ctx;
      if (ctx.serverEnforced && ctx.user && ctx.sb) {
        await recordUsageEvent(ctx.sb, ctx.user.id, "homework");
      }
    };

    const guideContext =
      typeof studyGuide === "string" && studyGuide.trim().length > 0
        ? `Here is the student's current study guide. Use it as the context for your answers, rewrites, and explanations:\n\n${studyGuide}`
        : "No study guide has been generated yet. Answer from the conversation and any extra context provided.";

    const extraContext =
      typeof context === "string" && context.trim().length > 0
        ? `\n\nAdditional context for this question (for example, the quiz question and the answer the student picked):\n${context}`
        : "";

    // Age & grade tier (Batch 4, B8; Wave 10): a valid body tier
    // wins; otherwise the signed-in user's profile tier; otherwise
    // Middle — never an error.
    const tier: AgeTierId = await resolveRequestAgeTier(ageTier, planGate.ctx);

    // buildChatSystemPrompt (lib/homeworkTutor.ts) carries the tier's
    // promptModifier but not its tutor tone, and that file is outside
    // this job — so the tone rides here, completing the tierGuidance()
    // (promptModifier + tutor tone) in the prompt. The cache key
    // below is built from this system string, so it stays consistent.
    const systemBase = buildChatSystemPrompt({
      guideContext,
      extraContext,
      hintMode,
      homeworkMode,
      strictHintOnly: strictHintOnly === true,
      hasAttachments: attachments.length > 0,
      ageTier: tier,
    });
    const system = `${systemBase} Tutor tone: ${ageTierById(tier).tutorTone}.`;

    // Walk the model fallback chain — each model tried at most once.
    // Caps are PER PROVIDER (see lib/chatFallback.ts): one flat cap
    // cannot fit providers whose serve times differ by 2x.
    // Pollinations needs ~10-12s for a substantive reply, so the
    // old flat 8s cap guaranteed it aborted; Sarvam runs reasoning
    // by default (slow first reply); the Gemini models fail fast on
    // overload, so 8s is plenty for them. Every attempt's cap is
    // clamped to the time left in the 50s budget, so the route
    // always answers before the 60s wall (cold start included).
    //
    // The loop NEVER stops early on an error's shape (see the
    // f499907 note below). Every attempt is recorded — model, ms,
    // failure kind — and the summary goes back in the error body
    // as `retryable` / `retryAfterMs` / `debug.attempts`, so the
    // next failure is attributable WITHOUT Vercel logs (1h
    // retention, dashboard not reachable from here) and the client
    // can decide whether an auto-retry could help. The student
    // still sees only the same honest generic error.
    //
    // 2026-11-29 (f499907): the loop used to break out when the old
    // retry-classifier gate rejected the error — but that classifier
    // matches substrings of the error MESSAGE, and the AI SDK's
    // APICallError keeps the HTTP status in a separate statusCode
    // property that never appears in the message, so a provider
    // 500/502/404 or network failure matched NO pattern and the
    // chain died on the FIRST provider. The shared classifier is
    // left untouched (other routes depend on it); this route
    // classifies with classifyChatError instead, which reads the
    // status off the error object.
    const startedAt = Date.now();
    const attempts: ChatAttemptRecord[] = [];
    let lastErr: unknown = null;
    // Identical tutor questions are served from the Tutor AI's
    // cache — no provider call. P2 FIX (live re-test Dec 5): the key
    // used to be the FULL conversation history, so a repeat question
    // inside a growing conversation could never produce the same key
    // twice and could never hit (the health endpoint's memoryEntries
    // 0 is expected on a fresh Vercel instance and says nothing
    // about this). tutorCacheKeyInput keys on the LATEST user
    // message + the guide/system prompt + the attachments instead,
    // and returns null for short context-dependent follow-ups
    // ("why?", "more"), which always go to the model. A null key
    // means: no cache consult, no cache store. The key includes the
    // attachment data, so two different homework photos never share
    // an answer.
    const cacheInput = tutorCacheKeyInput({
      system,
      messages,
      attachments: attachments.map((a) => ({
        kind: a.kind,
        name: (a as { name?: string }).name ?? "",
        data: (a as { dataUrl?: string; text?: string }).dataUrl ?? (a as { text?: string }).text ?? "",
      })),
    });
    const cacheKeyInput = cacheInput ? JSON.stringify(cacheInput) : null;
    const cachedReply =
      cacheKeyInput !== null
        ? await getCached("tutor-chat", serviceTier, cacheKeyInput)
        : null;
    if (typeof cachedReply === "string" && cachedReply.length > 0) {
      // A cached reply still answers a homework problem — count it.
      await recordHomeworkUse();
      return NextResponse.json({ reply: cachedReply, cached: true });
    }
    slot = await acquireServiceSlot("tutor-chat", serviceTier);
    for (const model of models) {
      const remaining = CHAT_TOTAL_BUDGET_MS - (Date.now() - startedAt);
      if (remaining <= 0) break;
      const label = modelLabel(model);
      // Vision-capable models get the image content; text-only
      // models get the same message with the image stripped and a
      // plain note that they cannot see it (see messagesForModel).
      const seesImages = !hasImages || isVisionCapableModel(label);
      const attemptStartedAt = Date.now();
      try {
        const { text } = await attemptWithService(
          "tutor-chat",
          serviceTier,
          model,
          () =>
            generateText({
              model,
              system,
              messages: messagesForModel(messages, attachments, seesImages),
              maxTokens: 2048,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(
                Math.min(chatAttemptCapMs(label), remaining)
              ),
            }),
          { isRetryable: isRetryableProviderError }
        );
        // Batch 4, B8 — moderation gate on the tutor's reply. A
        // flagged reply is replaced with an honest refusal instead of
        // being shown to the student.
        if (!moderateText(text, tier).ok) {
          return NextResponse.json({
            reply:
              "I can't help with that one — let's pick a different question or topic to work on.",
          });
        }
        if (cacheKeyInput !== null) {
          await setCached("tutor-chat", serviceTier, cacheKeyInput, text);
        }
        // The reply landed — only now is the use counted, so a failed
        // attempt never eats quota.
        await recordHomeworkUse();
        return NextResponse.json({ reply: text });
      } catch (err) {
        lastErr = err;
        const classified = classifyChatError(err, label);
        attempts.push({
          model: label,
          ms: Date.now() - attemptStartedAt,
          kind: classified.kind,
          status: classified.status,
          retryAfterMs: classified.retryAfterMs,
          ...(hasImages ? { vision: seesImages } : {}),
        });
        console.error(
          `[/api/chat] attempt failed (${label}, ${classified.kind}${
            classified.status ? ` ${classified.status}` : ""
          }):`,
          err
        );
      }
    }

    const elapsedMs = Date.now() - startedAt;
    const summary = summarizeChatAttempts(attempts, elapsedMs);
    console.error(
      `[/api/chat] all attempts failed in ${elapsedMs}ms: ${attempts
        .map((a) => `${a.model} ${a.kind}${a.status ? ` ${a.status}` : ""} ${a.ms}ms`)
        .join(" | ")}`
    );
    // The error body carries retry advice + the attempt record for
    // debugging — with provider/model labels stripped (see
    // stripModelLabels): the student sees failure kinds and timing,
    // never a vendor name. The full labels stay in the server log
    // above.
    const failureBody = {
      retryable: summary.retryable,
      retryAfterMs: summary.retryAfterMs,
      debug: { attempts: stripModelLabels(attempts) },
    };

    if (isOverloadedError(lastErr)) {
      return NextResponse.json(
        { error: OVERLOADED_MESSAGE, ...failureBody },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: "The tutor could not respond. Please try again.", ...failureBody },
      { status: 500 }
    );
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    // Unexpected failure before the chain ran (e.g. bad JSON body):
    // no attempts exist, so there is nothing a retry could learn
    // from — report it as not retryable.
    console.error("[/api/chat] error:", err);
    return NextResponse.json(
      {
        error: "The tutor could not respond. Please try again.",
        retryable: false,
        retryAfterMs: 0,
        debug: { attempts: [] },
      },
      { status: 500 }
    );
  } finally {
    slot?.release();
  }
}
