/**
 * Client transport for the /api/generate progress stream (see
 * lib/generationProgress.ts).
 *
 * The route streams Server-Sent Events while it works, then ends
 * with a `done` event carrying the finished guide (or an `error`
 * event carrying the same plain message the old JSON route
 * returned). This helper reads that stream and hands each progress
 * event to `onProgress` as it arrives — the popup's bar moves only
 * on those real events, never on elapsed time.
 *
 * Fallbacks, in order:
 *  1. The route answers plain JSON instead of a stream (validation
 *     failure, or no models configured): the error is thrown exactly
 *     as the old fetch code threw it, so the existing error UI is
 *     unchanged.
 *  2. The stream ends with no `done` and no `error` (the connection
 *     dropped mid-generation): a plain "connection dropped" error —
 *     the guide may or may not have finished server-side, so the
 *     student retries instead of seeing a half-state.
 *  3. A malformed event line: ignored with a console warning. One
 *     bad frame must never fail a healthy generation.
 *
 * Hiding the popup never cancels this request: there is no abort
 * signal here on purpose — the fetch runs to completion in the
 * background and the guide appears when it lands, exactly as before.
 */

import type { GenerationProgressEvent } from "./generationProgress";
import { authedFetch } from "./authedFetch";

/**
 * Pure SSE framing: pull every complete `data: {...}` payload out of
 * a text buffer, and return the unparsed remainder. Split chunks,
 * blank lines and non-data lines (comments, `:ping`) are all handled
 * — a chunk that ends mid-event stays in `rest` until the rest of it
 * arrives. Pure so the framing is logic-testable without a fetch.
 */
export function parseProgressChunk(buffer: string): {
  events: GenerationProgressEvent[];
  rest: string;
} {
  const events: GenerationProgressEvent[] = [];
  let rest = buffer;
  let sep = rest.indexOf("\n\n");
  while (sep !== -1) {
    const frame = rest.slice(0, sep);
    rest = rest.slice(sep + 2);
    for (const line of frame.split("\n")) {
      if (!line.startsWith("data: ")) continue;
      const payload = line.slice("data: ".length);
      try {
        events.push(JSON.parse(payload) as GenerationProgressEvent);
      } catch {
        // One malformed frame must never fail the generation —
        // skip it and keep reading.
        console.warn("[generate] ignoring malformed progress event");
      }
    }
    sep = rest.indexOf("\n\n");
  }
  return { events, rest };
}

/** True when an error thrown by streamGenerate is a Free-plan limit refusal (HTTP 429). */
export function isLimitError(e: unknown): boolean {
  return (
    typeof e === "object" &&
    e !== null &&
    (e as { limitReached?: unknown }).limitReached === true
  );
}

/** The request body /api/generate expects — same fields as before. */
export type GenerateRequestBody = {
  text?: string;
  images?: string[];
  files?: unknown;
  includeQuiz?: boolean;
  extractConcepts?: boolean;
  educationLevel?: string;
  testTiming?: string;
  studyHours?: string;
  /** Age & grade tier (Batch 4, B8) — shapes wording, examples,
   *  difficulty and tutor tone; defaults to Middle server-side. */
  ageTier?: string;
};

/**
 * Stream one generation. Resolves with the finished guide (the
 * `done` event's payload) or throws the route's plain error message.
 * Calls `onProgress` for every progress event, in arrival order —
 * INCLUDING the `done` event, before resolving: the popup's reducer
 * (lib/generationProgress.ts) reads the `done` event's `cache` field
 * to say "loaded from your saved guide" on a hit instead of "built
 * fresh" (Wave 23 Job A). Before this, the loop returned on `done`
 * without calling onProgress, so the reducer's `done` case was dead
 * code on the live path and the Wave 22 `cache` field never reached
 * the UI — the whole reason the Dec 9 re-test saw "built fresh"
 * on a repeat that completed in seconds.
 */
export async function streamGenerate(args: {
  body: GenerateRequestBody;
  onProgress: (event: GenerationProgressEvent) => void;
  /** Staged delivery (Wave 43 Job R): called with the sanitized
   *  core guide as soon as it lands, before repair/top-up finish,
   *  so Module 1 is readable early. The resolved final guide
   *  replaces it. */
  onPartial?: (guide: unknown) => void;
}): Promise<unknown> {
  // Signed-in users send their session token so the route can resolve
  // the plan and count server-side usage (see lib/authedFetch.ts);
  // signed-out users get a plain fetch and the old localStorage limits.
  const res = await authedFetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args.body),
  });
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream")) {
    // Not a stream: a pre-stream failure answered as plain JSON
    // (validation error, or no models configured). Throw exactly as
    // the old code did, so the error UI is unchanged.
    const data = (await res.json()) as { error?: string; detail?: string; upgrade?: string };
    if (!res.ok) {
      const message = data.detail
        ? `${data.error || "Failed to generate study material."} (${data.detail})`
        : data.error || "Failed to generate study material.";
      const err = new Error(message);
      // Free-plan limit refusals (HTTP 429, upgrade: "scholar") carry
      // a marker so the Hub can offer the Scholar upgrade button next
      // to the message instead of a bare error.
      if (data.upgrade === "scholar") {
        (err as Error & { limitReached?: boolean }).limitReached = true;
      }
      throw err;
    }
    return data;
  }
  if (!res.body) {
    const data = await res.json();
    return data;
  }
  let partialGuide: unknown = null;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseProgressChunk(buffer);
      buffer = parsed.rest;
      for (const event of parsed.events) {
        if (event.type === "done") {
          // Hand the done event to onProgress BEFORE returning:
          // it carries the cache outcome (see
          // lib/generationProgress.ts) and the popup + guide view
          // read it to report a hit. Returning first would swallow
          // it — that is exactly what hid every cache hit before
          // Wave 23 Job A.
          args.onProgress(event);
          return event.guide;
        }
        if (event.type === "partial-guide") {
          partialGuide = event.guide;
          args.onPartial?.(event.guide);
        }
        if (event.type === "error") {
          // Honest error + retry keeping generated sections: the
          // partial guide rides on the error so the UI can keep
          // showing what was actually built.
          const err = new Error(event.message) as Error & { partialGuide?: unknown };
          if (partialGuide) err.partialGuide = partialGuide;
          throw err;
        }
        args.onProgress(event);
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Already released — nothing to do.
    }
  }
  // Stream ended with no done and no error event — the connection
  // dropped mid-generation.
  const dropped = new Error(
    "The connection dropped while your guide was building. Please try again."
  ) as Error & { partialGuide?: unknown };
  if (partialGuide) dropped.partialGuide = partialGuide;
  throw dropped;
}
