import { NextRequest, NextResponse } from "next/server";
import { enforcePlanLimit, recordUsageEvent } from "@/lib/planServer";
import { generateText, type CoreMessage } from "ai";
import {
  isOverloadedError,
  MISSING_KEY_MESSAGE,
  modelLabel,
  OVERLOADED_MESSAGE,
} from "@/lib/providers";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
  stripModelLabels,
} from "@/lib/ai/run";
import { getService } from "@/lib/ai/services";
import {
  CHAT_TOTAL_BUDGET_MS,
  chatAttemptCapMs,
  classifyChatError,
  summarizeChatAttempts,
  type ChatAttemptRecord,
} from "@/lib/chatFallback";
import {
  buildImageNote,
  formatTextAttachments,
  hasVisionModel,
  isVisionCapableModel,
  normalizeChatAttachments,
  type ChatAttachment,
} from "@/lib/homeworkUploads";
import {
  isMusicInstrument,
  isMusicPart,
  parseMusicPartJson,
} from "@/lib/musicStudio";
import { moderateText } from "@/lib/ageTier";
import {
  buildMusicPartSystem,
  resolveAgeTierId,
} from "@/lib/wave10-age-tier-c";
import {
  isExperienceLevel, isMusicGoal, musicTeacherGuidance,
} from "@/lib/musicProfile";
export const maxDuration = 60;

const NO_VISION_MUSIC_REPLY =
  "I can't see the sheet-music photo you attached — none of the helpers available right now can read images. Type out the notes, or paste the lyrics or tab text, and I'll break down the part from that instead.";

/**
 * Break one part of a piece down note by note, for one instrument.
 *
 * Per-section AI service (Dec 5): Music AI — its own queue and
 * 5-deep chain (vision models first when a sheet-music photo is
 * attached). The call pattern (chatFallback budgets, vision
 * handling) is unchanged from /api/chat.
 *
 * The AI is asked for strict JSON only — { notes: [{ note, letter,
 * durationBeats, fingeringHint }] } — and the reply is validated
 * with parseMusicPartJson. A reply that is not parseable counts as
 * a failed attempt and the chain moves on; the route never
 * fabricates notes to fill a gap.
 *
 * An audio/YouTube URL is a reference link only: the audio itself
 * is never analysed. When one is supplied the model is told so
 * plainly and works from the pasted text (or its knowledge of the
 * named piece) instead.
 */
export async function POST(req: NextRequest) {
  // Per-section AI service (Dec 5): Music AI — its own queue and
  // 5-deep chain. The slot is released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const { instrument, part, title, audioUrl, ageTier,
      experienceLevel, musicGoal } = body as {
      instrument?: unknown;
      part?: unknown;
      title?: unknown;
      audioUrl?: unknown;
      ageTier?: string;
      experienceLevel?: unknown;
      musicGoal?: unknown;
    };

    if (!isMusicInstrument(instrument)) {
      return NextResponse.json(
        { error: "Choose an instrument first." },
        { status: 400 }
      );
    }
    if (!isMusicPart(part)) {
      return NextResponse.json(
        { error: "Choose which part to break down first." },
        { status: 400 }
      );
    }
    // Wave 45: Free = 1 lifetime Music Studio preview (server
    // enforced for signed-in users; see lib/planServer.ts).
    const planGate = await enforcePlanLimit(req.headers, "music");
    if (!planGate.allowed) return planGate.response;
    const cleanTitle =
      typeof title === "string" && title.trim().length > 0
        ? title.trim().slice(0, 200)
        : "Untitled piece";
    const cleanAudioUrl =
      typeof audioUrl === "string" && audioUrl.trim().length > 0
        ? audioUrl.trim().slice(0, 1000)
        : null;
    if (cleanAudioUrl !== null) {
      try {
        const parsed = new URL(cleanAudioUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return NextResponse.json(
            { error: "That audio link doesn't look like a web link." },
            { status: 400 }
          );
        }
      } catch {
        return NextResponse.json(
          { error: "That audio link doesn't look like a web link." },
          { status: 400 }
        );
      }
    }

    // Same attachment validation as /api/chat (images resized
    // client-side, PDF/text extracted client-side).
    const { attachments, error: attachmentsError } = normalizeChatAttachments(
      body.attachments
    );
    if (attachmentsError) {
      return NextResponse.json({ error: attachmentsError }, { status: 400 });
    }
    const hasImages = attachments.some((a) => a.kind === "image");
    const hasText = attachments.some(
      (a) => (a.kind === "text" || a.kind === "pdf") && a.text
    );
    if (attachments.length === 0 && cleanAudioUrl === null) {
      return NextResponse.json(
        {
          error:
            "Add something to break down first — a photo of the sheet music, a PDF, pasted notes or lyrics, or an audio link.",
        },
        { status: 400 }
      );
    }

    // Vision models when a photo is attached (same honest rule as
    // /api/chat: a text-only model must never guess what the image
    // shows), otherwise the chat chain. Music AI is always Complex
    // — part breakdowns are vision/multimodal work.
    const serviceTier = dispatch({
      serviceId: "music",
      hasImage: hasImages,
      hasAudio: cleanAudioUrl !== null,
    }).tier;
    const models = serviceModels("music", {
      tier: serviceTier,
      needsVision: hasImages,
    });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    if (hasImages && !hasVisionModel(models.map((m) => modelLabel(m)))) {
      return NextResponse.json({ error: NO_VISION_MUSIC_REPLY }, { status: 422 });
    }

    const sourceLines: string[] = [];
    if (hasText) sourceLines.push(formatTextAttachments(attachments));
    if (cleanAudioUrl !== null) {
      sourceLines.push(
        `\n\n[Reference audio link (NOT analysed — the audio itself was not listened to): ${cleanAudioUrl}. Work from the pasted text above, or from your knowledge of the named piece "${cleanTitle}", and say in the breakdown only what that supports.]`
      );
    }
    if (!hasText && cleanAudioUrl === null && hasImages) {
      sourceLines.push(
        "\n\n[The student attached a photo of the sheet music — read the notes from the image.]"
      );
    }

    // Age tier (Batch 4, B8; Wave 10) — resolved once, used for
    // the prompt guidance below and the moderation gate on the
    // reply. Body first, then the signed-in caller's profile tier —
    // "middle" only when neither is available.
    // See lib/wave10-age-tier-c.ts.
    const tier = await resolveAgeTierId(ageTier, req.headers);
    // Wave 59: AI teacher adapts to the saved onboarding profile
    // (instrument + experience + goal) when the client sends it.
    const system = buildMusicPartSystem({
      instrument,
      part,
      title: cleanTitle,
      tierId: tier,
    }) + (isExperienceLevel(experienceLevel)
      ? musicTeacherGuidance(instrument, experienceLevel,
          isMusicGoal(musicGoal) ? musicGoal : "just-for-fun")
      : "");

    const userText = `Break down the ${part} part of "${cleanTitle}" for ${instrument}, note by note.${sourceLines.join("")}`;

    slot = await acquireServiceSlot("music", serviceTier);
    const startedAt = Date.now();
    const attempts: ChatAttemptRecord[] = [];
    let lastErr: unknown = null;
    for (const model of models) {
      const remaining = CHAT_TOTAL_BUDGET_MS - (Date.now() - startedAt);
      if (remaining <= 0) break;
      const label = modelLabel(model);
      const seesImages = !hasImages || isVisionCapableModel(label);
      const attemptStartedAt = Date.now();
      try {
        const messages = buildMessages(
          userText,
          attachments,
          seesImages,
          hasImages
        );
        // Only the provider call is wrapped: a reply that parses to
        // no notes is a model-quality failure, not a provider
        // failure, so it must not cool a healthy model.
        const { text } = await attemptWithService(
          "music",
          serviceTier,
          model,
          () =>
            generateText({
              model,
              system,
              messages,
              maxTokens: 2048,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(
                Math.min(chatAttemptCapMs(label), remaining)
              ),
            })
        );
        const { notes, error } = parseMusicPartJson(text);
        if (error || notes.length === 0) {
          throw new Error(error ?? "The breakdown had no notes in it.");
        }
        // Moderation gate (same pattern as /api/generate): check the
        // fingering hints before they reach the student. A flagged
        // breakdown is refused honestly, never shown.
        const check = moderateText(JSON.stringify(notes), tier);
        if (!check.ok) {
          return NextResponse.json(
            { error: "That breakdown was held back: it tripped the age-appropriate content check. Try different notes or lyrics." },
            { status: 422 }
          );
        }
        // The success response names the SERVICE that served it
        // ("Music AI"), never the provider/model that answered —
        // no client reads a model label here.
        if (planGate.ctx.serverEnforced && planGate.ctx.user && planGate.ctx.sb) {
          await recordUsageEvent(planGate.ctx.sb, planGate.ctx.user.id, "music");
        }
        return NextResponse.json({ notes, service: getService("music").name });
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
          `[/api/music-part] attempt failed (${label}, ${classified.kind}${
            classified.status ? ` ${classified.status}` : ""
          }):`,
          err
        );
      }
    }

    const elapsedMs = Date.now() - startedAt;
    const summary = summarizeChatAttempts(attempts, elapsedMs);
    console.error(
      `[/api/music-part] all attempts failed in ${elapsedMs}ms: ${attempts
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
      {
        error:
          "The part breakdown could not be generated. Please try again.",
        ...failureBody,
      },
      { status: 500 }
    );
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/music-part] error:", err);
    return NextResponse.json(
      {
        error: "The part breakdown could not be generated. Please try again.",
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

/** Same image handling as /api/chat: images ride as image content
 *  only for vision-capable models; text-only models get a plain
 *  note that they cannot see them. */
function buildMessages(
  userText: string,
  attachments: ChatAttachment[],
  seesImages: boolean,
  hasImages: boolean
): CoreMessage[] {
  const images = attachments.filter((a) => a.kind === "image");
  const text =
    userText +
    (images.length > 0 && !seesImages
      ? `\n\n${buildImageNote(images.length)}`
      : "");
  if (images.length === 0 || !seesImages) {
    return [{ role: "user", content: text }];
  }
  return [
    {
      role: "user",
      content: [
        { type: "text", text },
        ...images.map((img) => ({
          type: "image" as const,
          image: img.dataUrl as string,
        })),
      ],
    },
  ];
}
