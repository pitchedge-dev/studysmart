import { NextRequest, NextResponse } from "next/server";
import { generateText } from "ai";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
  modelLabel,
} from "@/lib/gemini";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceVisionModels,
} from "@/lib/ai/run";
import { buildImageMessage, imagesForVisionModel, MAX_VISION_ATTEMPTS } from "@/lib/arenaGenerate";
import {
  extractionPrompt,
  validateExtractionChunk,
} from "@/lib/imageBatch100";
import { ageTierById, moderateText } from "@/lib/ageTier";

export const maxDuration = 60;

/**
 * POST /api/extract-images — one chunk of the 100+ image pipeline
 * (Wave 41 Job A).
 *
 * Body: { images: [{ name, dataUrl, thumbUrl? }], purpose,
 *         chunkIndex, chunkCount, ageTier? }
 *
 * Reads at most 8 images (lib/imageBatch100.ts caps) with the
 * existing vision provider chain — the Image Extraction service in
 * lib/ai/services.ts, same routing/fallbacks/breaker as every other
 * section — and returns the transcribed text for exactly those
 * images. The client (lib/extractImagesClient.ts) sends chunk after
 * chunk and feeds the combined text into the final generation, so
 * 100+ photos all contribute without one oversized request.
 *
 * Honesty rules:
 *  - A chunk over the caps is refused plainly, naming the file —
 *    never partially read in silence.
 *  - Pollinations' free tier can only take ONE thumbnail, so it is
 *    only tried for a single-image chunk; using it for a multi-image
 *    chunk would claim images were read that never reached a model.
 *  - When every vision model fails, the error says so plainly with
 *    the image count; the client names each unread file.
 */
export async function POST(req: NextRequest) {
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = (await req.json()) as {
      chunkIndex?: unknown;
      chunkCount?: unknown;
      ageTier?: unknown;
    };
    const { images, purpose, error } = validateExtractionChunk(body);
    if (error) {
      return NextResponse.json({ error }, { status: 400 });
    }
    const chunkIndex =
      typeof body.chunkIndex === "number" && body.chunkIndex >= 0
        ? Math.floor(body.chunkIndex)
        : 0;
    const chunkCount =
      typeof body.chunkCount === "number" && body.chunkCount > chunkIndex
        ? Math.floor(body.chunkCount)
        : chunkIndex + 1;
    const tier = ageTierById(
      typeof body.ageTier === "string" ? body.ageTier : undefined,
    );

    const serviceTier = dispatch({
      serviceId: "image-extraction",
      taskKind: "image-extraction",
      hasImage: true,
      inputLength: 0,
    }).tier;
    const models = serviceVisionModels("image-extraction", serviceTier).slice(
      0,
      MAX_VISION_ATTEMPTS,
    );
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }

    const prompt = extractionPrompt(
      purpose,
      images.map((i) => i.name),
      chunkIndex,
      chunkCount,
    );
    const startedAt = Date.now();
    slot = await acquireServiceSlot("image-extraction", serviceTier);
    let lastErr: unknown = null;
    for (const model of models) {
      if (Date.now() - startedAt > 45_000) break;
      const label = modelLabel(model);
      const imgsForModel = imagesForVisionModel(
        label,
        images.map((i) => i.dataUrl),
        images.map((i) => i.thumbUrl ?? ""),
      );
      // A model that cannot take EVERY image in the chunk must not
      // be the one that "reads" it — the included count would lie.
      if (imgsForModel.length !== images.length) {
        console.error(
          `[/api/extract-images] skipping ${label}: can only take ${imgsForModel.length} of ${images.length} images in this chunk`,
        );
        continue;
      }
      try {
        const { text } = await attemptWithService(
          "image-extraction",
          serviceTier,
          model,
          () =>
            generateText({
              model,
              system:
                "You read photos a student uploaded and transcribe exactly what they show. You never invent content, and you name any photo you cannot read.",
              messages: buildImageMessage(prompt, imgsForModel),
              maxTokens: 4096,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(25_000),
            }),
          { isRetryable: isRetryableProviderError },
        );
        if (!text.trim()) {
          throw new Error("The vision model returned no text.");
        }
        if (!moderateText(text, tier.id).ok) {
          return NextResponse.json(
            {
              error:
                "That reading was held back: it tripped the age-appropriate content check. Try clearer photos of the study material.",
            },
            { status: 422 },
          );
        }
        return NextResponse.json({
          text,
          included: images.map((i) => i.name),
        });
      } catch (err) {
        lastErr = err;
        console.error(`[/api/extract-images] ${label} attempt failed:`, err);
        // Try the next vision model whatever this failure was —
        // the wall-clock guard above is the only stop (same rule
        // as the Arena photo read).
      }
    }
    if (isOverloadedError(lastErr)) {
      return NextResponse.json(
        {
          error: `The helpers are busy right now, so these ${images.length} photo${images.length === 1 ? "" : "s"} could not be read — try again in a moment.`,
        },
        { status: 503 },
      );
    }
    return NextResponse.json(
      {
        error: `These ${images.length} photo${images.length === 1 ? "" : "s"} could not be read right now — try again in a moment, or use clearer photos.`,
      },
      { status: 502 },
    );
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/extract-images] error:", err);
    return NextResponse.json(
      { error: "Those photos couldn't be read right now." },
      { status: 500 },
    );
  } finally {
    slot?.release();
  }
}
