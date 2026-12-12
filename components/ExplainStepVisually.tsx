"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Play, RotateCcw, X } from "lucide-react";
import ExplainerPlayer from "@/components/ExplainerPlayer";
import {
  buildExplainStepRequest,
  compressToExplainStepVideo,
  explainStepCache,
  explainStepCacheKey,
  explainStepFallbackHint,
  type ExplainStepVideo,
  type FlaggedStepContext,
} from "@/lib/explainStepVideo";
import type { ExplainerScene } from "@/lib/videoExplainer";
import type { AgeTierId } from "@/lib/ageTier";

/**
 * "Explain this step visually" (Wave 43 Job P): sits beside the
 * scratchpad checker's hint on the flagged (first wrong) line.
 * One tap makes a ~15-second animated micro-video — hook → teach
 * → recap, Psychology-of-People style, captions on — teaching
 * the exact rule that broke, with the student's own numbers.
 *
 * Generation reuses POST /api/video-explainer (its quick contract
 * is a ~60s script with practice scenes the player waits on, so
 * lib/explainStepVideo.ts compresses the returned script to the
 * 15s budget and rejects it if it never uses the student's
 * numbers). Loading is honest, failure falls back to the
 * checker's text hint, and a repeat tap on the same step is
 * served from the session cache (rule + step pattern + numbers).
 *
 * Narration is ONLY the browser's built-in speechSynthesis voice
 * inside ExplainerPlayer — no recorded voice, no server TTS —
 * and the copy under the player says exactly that.
 */
export default function ExplainStepVisually({
  context,
  ageTier,
}: {
  context: FlaggedStepContext;
  ageTier?: AgeTierId;
}) {
  const [state, setState] = useState<
    "idle" | "loading" | "ready" | "error"
  >("idle");
  const [video, setVideo] = useState<ExplainStepVideo | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Bumped per request / on unmount so a late response can never
   *  set state for a step the student has moved on from. */
  const requestRef = useRef(0);

  useEffect(() => {
    return () => {
      requestRef.current += 1;
    };
  }, []);

  async function explain() {
    const cacheKey = explainStepCacheKey(context);
    const cached = explainStepCache.get(cacheKey);
    if (cached) {
      setVideo(cached);
      setFromCache(true);
      setError(null);
      setState("ready");
      return;
    }
    const request = ++requestRef.current;
    setState("loading");
    setError(null);
    setFromCache(false);
    try {
      const res = await fetch("/api/video-explainer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildExplainStepRequest(context, ageTier)),
      });
      const data = (await res.json().catch(() => ({}))) as {
        title?: string;
        scenes?: ExplainerScene[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(
          typeof data.error === "string" && data.error
            ? data.error
            : "The video generator didn't answer."
        );
      }
      const result = compressToExplainStepVideo(
        data.title ?? "",
        Array.isArray(data.scenes) ? data.scenes : [],
        context
      );
      if (!result.ok) {
        throw new Error(
          "The generated script couldn't be squeezed into an honest 15-second video for this step."
        );
      }
      explainStepCache.set(cacheKey, result.video);
      if (requestRef.current !== request) return;
      setVideo(result.video);
      setState("ready");
    } catch (e) {
      if (requestRef.current !== request) return;
      setError(
        e instanceof Error ? e.message : "Couldn't make the video."
      );
      setState("error");
    }
  }

  if (state === "idle") {
    return (
      <button
        type="button"
        onClick={explain}
        className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-500"
      >
        <Play className="h-3.5 w-3.5" /> Explain this step visually (~15s)
      </button>
    );
  }

  return (
    <span className="mt-2 block">
      {state === "loading" && (
        <span className="flex items-center gap-2 text-sm font-medium text-ink-600">
          <Loader2 className="h-4 w-4 animate-spin" />
          Making your ~15-second video for line {context.lineNumber} —
          this can take a few seconds…
        </span>
      )}
      {state === "error" && (
        <span className="block rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
          <span className="font-bold">
            Couldn&apos;t make the video{error ? `: ${error}` : "."}
          </span>
          <span className="mt-1 block">
            Text hint instead: {explainStepFallbackHint(context)}
          </span>
          <button
            type="button"
            onClick={explain}
            className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-500"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Try the video again
          </button>
        </span>
      )}
      {state === "ready" && video && (
        <span className="block">
          <span className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-ink-600">
              Line {context.lineNumber}, explained — about{" "}
              {video.totalSeconds}s, hook → teach → recap
              {fromCache ? " (saved from earlier this session)" : ""}
            </span>
            <button
              type="button"
              onClick={() => setState("idle")}
              className="inline-flex items-center gap-1 rounded-full bg-ink-100 px-2.5 py-1 text-xs font-bold text-ink-600 hover:bg-ink-200"
              aria-label="Hide the step video"
            >
              <X className="h-3.5 w-3.5" /> Hide
            </button>
          </span>
          <ExplainerPlayer title={video.title} scenes={video.scenes} />
          <span className="mt-1.5 block text-xs text-ink-500">
            Captions are on. Narration is your browser&apos;s built-in
            speechSynthesis voice only — no recorded voice; if this
            device has no voices, the video plays silently and the
            captions carry it.
          </span>
        </span>
      )}
    </span>
  );
}
