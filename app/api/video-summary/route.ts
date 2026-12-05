import { NextRequest, NextResponse } from "next/server";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
  modelLabel,
  OVERLOADED_MESSAGE,
} from "@/lib/providers";
import { getCached, setCached } from "@/lib/ai/cache";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, moderateText, tierGuidance } from "@/lib/ageTier";
import {
  classifyChatError,
  type ChatAttemptRecord,
} from "@/lib/chatFallback";
import {
  isEducationLevel,
  resolveVideoSummaryTopic,
  validateVideoSummary,
  VideoSummarySchema,
  youTubeTitleFor,
  type VideoSummary,
} from "@/lib/videoHub";

export const maxDuration = 60;

/** The route must answer well before the 60s wall (cold start eats
 *  1–3s). Per-attempt caps are clamped to the time left. */
const TOTAL_BUDGET_MS = 45000;
const ATTEMPT_CAP_MS = 12000;
/** A pasted transcript longer than this is truncated (with a note in
 *  the prompt) so the request fits the small models' context. */
const MAX_TRANSCRIPT_CHARS = 12000;

type VideoSummaryBody = {
  videoUrl?: unknown;
  transcript?: unknown;
  educationLevel?: unknown;
  /** The topic, when the student supplied one. Required when there
   *  is no transcript and the video cannot be identified. */
  topic?: unknown;
  /** Name of an uploaded video file, for the summary's source line
   *  only — the file itself is never sent here and is never
   *  transcribed. */
  fileName?: unknown;
  ageTier?: unknown;
};

function buildPrompt(input: {
  /** Null when the topic must be derived from the transcript
   *  (transcript-only input — see resolveVideoSummaryTopic). */
  topic: string | null;
  educationLevel: string;
  transcript: string | null;
  videoTitle: string | null;
  sourceNote: string;
}): string {
  const { topic, educationLevel, transcript, videoTitle, sourceNote } = input;
  const transcriptBlock =
    transcript !== null
      ? `LECTURE TRANSCRIPT (the video's own words — base the summary on this, not on general knowledge):\n\n${transcript}\n\n`
      : "";
  const topicLine =
    topic !== null
      ? `Summarize a video for a student. Topic: ${topic}.`
      : `Summarize a video for a student. Topic: derive a short title (under 10 words) from the transcript below — the title must come from what the transcript actually covers, never a generic title.`;
  const topicFieldLine =
    topic !== null
      ? `- topic: the topic, as a short title (use "${topic}" unless the transcript shows a clearly different topic).`
      : `- topic: the short title you derived from the transcript.`;
  const chaptersRule =
    transcript !== null
      ? `Chapters: ONLY include chapters whose timestamps appear IN THE TRANSCRIPT ABOVE (timestamps look like [MM:SS] or [HH:MM:SS]). Copy each timestamp exactly, converted to seconds. If the transcript has NO timestamps, return chapters: []. Never invent a timestamp.`
      : `Chapters: return chapters: [] — NO transcript was provided, so no timestamps exist. Never invent timestamps.`;
  return [
    topicLine,
    videoTitle ? `The video is titled "${videoTitle}".` : "",
    `Education level: ${educationLevel} — write at the right level for this student.`,
    sourceNote,
    "",
    transcriptBlock,
    `Return a JSON object with exactly these fields:`,
    topicFieldLine,
    `- tldr: a summary in EXACTLY 3 sentences — no more, no fewer. Each sentence ends with a period. This is a hard requirement.`,
    `- ${chaptersRule}`,
    `- takeaways: 4 to 6 core takeaways, each one clear sentence.`,
    `- vocabulary: up to 8 key terms from the video/transcript, each with a short definition in the student's own level. [] if there are no real terms.`,
    `- formulas: ONLY formulas actually stated in the transcript or central to this topic. [] if there are none — never invent a formula.`,
    ``,
    `HONESTY RULES: Only use facts from the transcript when one was provided. Do not invent studies, quotes, numbers, URLs, timestamps, or formulas. If something is not in the transcript, say so by leaving the field empty — never fill it with a guess.`,
  ]
    .filter((line) => line !== "")
    .join("\n");
}

export async function POST(req: NextRequest) {
  // Per-section AI service (Dec 5): Video Summary AI — its own
  // cache, queue and 5-deep chain. The slot is released in the
  // finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = (await req.json()) as VideoSummaryBody;
    const videoUrl =
      typeof body.videoUrl === "string" ? body.videoUrl.trim() : "";
    const transcript =
      typeof body.transcript === "string" ? body.transcript.trim() : "";
    const topicInput =
      typeof body.topic === "string" ? body.topic.trim().slice(0, 200) : "";
    const fileName =
      typeof body.fileName === "string" ? body.fileName.trim() : "";
    const educationLevel =
      typeof body.educationLevel === "string" &&
      isEducationLevel(body.educationLevel)
        ? body.educationLevel
        : "";
    // Age tier (Batch 4, B8): wording instruction + tutor tone.
    // Defaults to Middle when the client sends none.
    const tier = ageTierById(
      typeof body.ageTier === "string" ? body.ageTier : undefined
    );
    const tierNote = tierGuidance(tier.id);

    if (!videoUrl && !transcript && !topicInput) {
      // An uploaded file alone has no content the server can read:
      // video files are not transcribed. The student must also paste
      // a transcript, a link, or the topic.
      if (fileName) {
        return NextResponse.json(
          {
            error:
              "An uploaded video file can't be transcribed — paste the lecture transcript, a video link, or the topic as well.",
          },
          { status: 400 }
        );
      }
      return NextResponse.json(
        {
          error:
            "Paste a video link or a lecture transcript — or type the topic — so there is something to summarize.",
        },
        { status: 400 }
      );
    }
    if (!educationLevel) {
      return NextResponse.json(
        { error: "Choose your education level first." },
        { status: 400 }
      );
    }

    const hasTranscript = transcript.length > 0;
    const truncatedTranscript = hasTranscript
      ? transcript.slice(0, MAX_TRANSCRIPT_CHARS)
      : null;
    const transcriptWasTruncated =
      hasTranscript && transcript.length > MAX_TRANSCRIPT_CHARS;

    // Work out the topic honestly, in this order: the student's own
    // typed topic, then the video's REAL title from oEmbed. The
    // title is resolved whenever a video URL is present — transcript
    // or not: a pasted transcript does not make the title any less
    // real, and a valid URL + transcript + no typed topic used to
    // fail here even though the embed had already resolved the
    // title (live test 2026-12-04). When neither exists but a
    // transcript was supplied, the topic is DERIVED from the
    // transcript by the model (the prompt says so, and
    // validateVideoSummary still requires a real non-empty topic
    // back) — transcript-only no longer fails (live test
    // 2026-12-05). A non-YouTube link with no transcript and no
    // topic cannot be identified — say so instead of guessing what
    // the video is about.
    let videoTitle: string | null = null;
    if (videoUrl) {
      videoTitle = await youTubeTitleFor(videoUrl);
    }
    const topicResolution = resolveVideoSummaryTopic({
      topicInput,
      videoTitle,
      hasTranscript,
    });
    const summarySource: "transcript" | "topic" = hasTranscript
      ? "transcript"
      : "topic";
    if (topicResolution.kind === "missing") {
      return NextResponse.json(
        {
          error:
            "That video link couldn't be identified — type what the video is about so the summary has a real topic.",
        },
        { status: 400 }
      );
    }
    // Null here means "derive from the transcript": the prompt
    // carries that instruction and the returned topic is validated
    // like any other, never trusted blind.
    const topic = topicResolution.kind === "topic" ? topicResolution.topic : null;

    const sourceNote = hasTranscript
      ? transcriptWasTruncated
        ? "Note: the transcript was longer than the limit, so only its first part was used — the summary covers that part only."
        : "The summary below is based on the transcript provided."
      : videoTitle
        ? "No transcript was provided, so this summary covers the video's topic from general knowledge — it is NOT a summary of the video itself, and it has no timestamps."
        : "No transcript was provided, so this summary covers the topic from general knowledge — it is NOT a summary of the video itself, and it has no timestamps.";

    // Video summaries route to the Video Summary AI: small
    // structured output, where schema reliability matters most.
    // Per-attempt caps and error classification follow the /api/chat
    // pattern (lib/chatFallback.ts) — every attempt is recorded,
    // and a response that fails validation is treated as a
    // retryable failure so the chain moves to the next model
    // instead of serving a malformed summary.
    const serviceTier = dispatch({
      serviceId: "video-summary",
      inputLength: (topic?.length ?? 0) + (truncatedTranscript?.length ?? 0),
    }).tier;
    const models = serviceModels("video-summary", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }

    // Identical summary requests are served from the Video Summary
    // AI's cache — no provider call. The metadata (source, title,
    // transcript flag) is recomputed from this request, so a cache
    // hit returns the same shape as a fresh summary.
    const cacheKeyInput = JSON.stringify({
      // A null topic means "derived from the transcript" — the
      // transcript itself is in the key, so different transcripts
      // never share a cached summary.
      topic: topic ?? "transcript-derived",
      educationLevel,
      transcript: truncatedTranscript,
      videoTitle,
      ageTier: tier.id,
    });
    const cached = (await getCached(
      "video-summary",
      serviceTier,
      cacheKeyInput
    )) as VideoSummary | null;
    if (cached) {
      return NextResponse.json({
        summary: cached,
        summarySource,
        videoTitle,
        hasTranscript,
        cached: true,
      });
    }
    slot = await acquireServiceSlot("video-summary", serviceTier);

    const startedAt = Date.now();
    const attempts: ChatAttemptRecord[] = [];
    let lastErr: unknown = null;
    for (const model of models) {
      const remaining = TOTAL_BUDGET_MS - (Date.now() - startedAt);
      if (remaining <= 0) break;
      const label = modelLabel(model);
      const attemptStartedAt = Date.now();
      try {
        const { object } = await attemptWithService(
          "video-summary",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: VideoSummarySchema,
              system:
                `You summarize educational videos for a student. Return ONLY the requested JSON object — no extra text, no markdown. Never invent facts, timestamps, formulas, or sources. ${tierNote}`,
              prompt: buildPrompt({
                topic,
                educationLevel,
                transcript: truncatedTranscript,
                videoTitle,
                sourceNote,
              }),
              maxTokens: 2048,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(
                Math.min(ATTEMPT_CAP_MS, remaining)
              ),
            }),
          { isRetryable: isRetryableProviderError }
        );
        const summary = validateVideoSummary(object, hasTranscript);
        if (!summary) {
          throw new Error(
            "Model response failed validation (TL;DR was not exactly 3 sentences, or the summary was incomplete)"
          );
        }
        // Moderation gate (same pattern as /api/generate): a flagged
        // summary is refused honestly, never shown.
        const check = moderateText(JSON.stringify(summary), tier.id);
        if (!check.ok) {
          return NextResponse.json(
            { error: "That summary was held back: it tripped the age-appropriate content check. Try a different video." },
            { status: 422 }
          );
        }
        const response: {
          summary: VideoSummary;
          summarySource: "transcript" | "topic";
          videoTitle: string | null;
          hasTranscript: boolean;
        } = {
          summary,
          summarySource,
          videoTitle,
          hasTranscript,
        };
        await setCached("video-summary", serviceTier, cacheKeyInput, summary);
        return NextResponse.json(response);
      } catch (err) {
        lastErr = err;
        const classified = classifyChatError(err, label);
        attempts.push({
          model: label,
          ms: Date.now() - attemptStartedAt,
          kind: classified.kind,
          status: classified.status,
          retryAfterMs: classified.retryAfterMs,
        });
        console.error(
          `[/api/video-summary] attempt failed (${label}, ${classified.kind}${
            classified.status ? ` ${classified.status}` : ""
          }):`,
          err
        );
        if (!isRetryableProviderError(err)) break;
      }
    }

    const elapsedMs = Date.now() - startedAt;
    const allTimeouts =
      attempts.length > 0 && attempts.every((a) => a.kind === "timeout");
    console.error(
      `[/api/video-summary] all attempts failed in ${elapsedMs}ms: ${attempts
        .map(
          (a) => `${a.model} ${a.kind}${a.status ? ` ${a.status}` : ""} ${a.ms}ms`
        )
        .join(" | ")}`
    );
    const failureBody = {
      retryable: !allTimeouts && elapsedMs < TOTAL_BUDGET_MS * 0.9,
      debug: { attempts },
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
          "The video could not be summarized right now. Please try again.",
        ...failureBody,
      },
      { status: 500 }
    );
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/video-summary] error:", err);
    return NextResponse.json(
      {
        error:
          "The video could not be summarized right now. Please try again.",
        retryable: false,
        debug: { attempts: [] },
      },
      { status: 500 }
    );
  } finally {
    slot?.release();
  }
}
