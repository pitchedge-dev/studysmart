import { NextRequest, NextResponse } from "next/server";
import { generateText, type CoreMessage } from "ai";
import {
  MISSING_KEY_MESSAGE,
  OVERLOADED_MESSAGE,
  modelLabel,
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
import { moderateText } from "@/lib/ageTier";
import { resolveAgeTierId } from "@/lib/wave10-age-tier-c";
import { parseSuggestedPartsJson } from "@/lib/virtualEnsemble";

export const maxDuration = 60;

/**
 * POST /api/ensemble/parts — AI-INFERRED part suggestions from the
 * teacher's conductor score (Wave 43 Job L).
 *
 * Same Music AI service chain + attachment handling as
 * /api/music-part. The model is asked for strict JSON
 * { parts: [{ name, instrument }] } naming the staves/parts it can
 * see in the score photo / PDF text. The reply is validated with
 * parseSuggestedPartsJson; an unparseable or empty reply is a failed
 * attempt, never a fabricated part list. The client labels these
 * "AI inference — check against the score" and the teacher edits /
 * confirms before anything is saved or assigned; naming parts by
 * hand always works without this route.
 */

const SYSTEM = `You read a conductor's score for a school music teacher and list the instrumental/vocal parts (staves) in it.
Reply with STRICT JSON only, no prose, no markdown fences:
{"parts":[{"name":"Violin 1","instrument":"Violin"}]}
Rules: name each part exactly as labelled in the score when you can read the label; number repeated parts (Violin 1, Violin 2). At most 40 parts. If you cannot read any part labels, reply {"parts":[]}. Never invent parts that are not in the score.`;

export async function POST(req: NextRequest) {
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const title =
      typeof body?.title === "string" && body.title.trim().length > 0
        ? body.title.trim().slice(0, 200)
        : "Untitled piece";
    const { attachments, error: attachmentsError } = normalizeChatAttachments(
      body?.attachments
    );
    if (attachmentsError) {
      return NextResponse.json({ error: attachmentsError }, { status: 400 });
    }
    if (attachments.length === 0) {
      return NextResponse.json(
        {
          error:
            "Add the conductor score first — a photo or PDF — or name the parts yourself.",
        },
        { status: 400 }
      );
    }
    const hasImages = attachments.some((a) => a.kind === "image");
    const hasText = attachments.some(
      (a) => (a.kind === "text" || a.kind === "pdf") && a.text
    );

    const serviceTier = dispatch({
      serviceId: "music",
      hasImage: hasImages,
      hasAudio: false,
    }).tier;
    const models = serviceModels("music", {
      tier: serviceTier,
      needsVision: hasImages,
    });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    if (hasImages && !hasVisionModel(models.map((m) => modelLabel(m)))) {
      return NextResponse.json(
        {
          error:
            "I can't see the score photo right now — none of the helpers available can read images. Name the parts yourself from the conductor score instead.",
        },
        { status: 422 }
      );
    }

    const sourceLines: string[] = [];
    if (hasText) sourceLines.push(formatTextAttachments(attachments));
    if (!hasText && hasImages) {
      sourceLines.push(
        "\n\n[The teacher attached a photo of the conductor score — read the part/staff labels from the image.]"
      );
    }
    const userText = `List the parts in the conductor score for "${title}".${sourceLines.join("")}`;
    const tier = await resolveAgeTierId(body?.ageTier, req.headers);

    slot = await acquireServiceSlot("music", serviceTier);
    const startedAt = Date.now();
    const attempts: ChatAttemptRecord[] = [];
    for (const model of models) {
      const remaining = CHAT_TOTAL_BUDGET_MS - (Date.now() - startedAt);
      if (remaining <= 0) break;
      const label = modelLabel(model);
      const seesImages = !hasImages || isVisionCapableModel(label);
      const attemptStartedAt = Date.now();
      try {
        const messages = buildMessages(userText, attachments, seesImages, hasImages);
        const { text } = await attemptWithService("music", serviceTier, model, () =>
          generateText({
            model,
            system: SYSTEM,
            messages,
            maxTokens: 1024,
            maxRetries: 0,
            abortSignal: AbortSignal.timeout(
              Math.min(chatAttemptCapMs(label), remaining)
            ),
          })
        );
        const { parts, error } = parseSuggestedPartsJson(text);
        if (error || parts.length === 0) {
          throw new Error(error ?? "The suggestion had no parts in it.");
        }
        const check = moderateText(JSON.stringify(parts), tier);
        if (!check.ok) {
          return NextResponse.json(
            {
              error:
                "That suggestion was held back: it tripped the age-appropriate content check. Name the parts yourself instead.",
            },
            { status: 422 }
          );
        }
        return NextResponse.json({
          parts,
          source: "ai-suggested",
          service: getService("music").name,
        });
      } catch (err) {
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
          `[/api/ensemble/parts] attempt failed (${label}, ${classified.kind}):`,
          err
        );
      }
    }
    const summary = summarizeChatAttempts(attempts, Date.now() - startedAt);
    return NextResponse.json(
      {
        error:
          "The AI could not read parts from that score. Name the parts yourself from the conductor score — that always works.",
        retryable: summary.retryable,
        retryAfterMs: summary.retryAfterMs,
        debug: { attempts: stripModelLabels(attempts) },
      },
      { status: 500 }
    );
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/ensemble/parts] error:", err);
    return NextResponse.json(
      { error: OVERLOADED_MESSAGE, retryable: true, retryAfterMs: 0 },
      { status: 500 }
    );
  } finally {
    slot?.release();
  }
}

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
