/**
 * Real progress for guide generation — server-sent events from
 * /api/generate, reduced to a bar the student can trust.
 *
 * THE PROBLEM (2026-11-28): components/GeneratingPopup.tsx showed
 * stages ("Trying AI providers" → "Checking your guide" → "Adding
 * finishing sections") plus an elapsed-seconds counter. That is NOT
 * progress — the frontend fired one non-streaming fetch and could not
 * see what was happening inside it. A bar driven by elapsed time or
 * an animation would be fake progress, so this file exists to make
 * the bar driven by REAL server-side events only.
 *
 * THE MECHANISM: /api/generate streams Server-Sent Events while it
 * works (see createProgressStream). Every event names something that
 * actually happened on the server: an attempt started, an attempt
 * failed, an attempt succeeded (with whether the guide had to be
 * salvaged from a cut-off reply), the self-check running, a repair
 * starting/finishing, and the final done/error. The client reduces
 * those events into a progress state with applyProgressEvent — a pure
 * function, so the mapping is logic-testable without running a
 * generation.
 *
 * WHAT A % MEANS HERE (read this before "improving" it): the true
 * finish time is unknowable — a run can succeed on attempt 1 in 4s
 * or fail through six attempts in 50s. So the % is NOT "share of the
 * time elapsed" and NOT "share of the expected duration". It is
 * "share of the KNOWN work that is complete":
 *   - The chain phase is 0–80%. The number of models in the resolved
 *     chain IS known when the request starts (totalAttempts), so each
 *     completed attempt is worth 80 / totalAttempts. An attempt that
 *     FAILED still counts — that provider was tried and ruled out,
 *     and the chain has moved past it.
 *   - Checking is 85%, repair start 90%, repair done 95%, done 100%.
 * The bar therefore advances ONLY when a real step completes. Two
 * cases that must stay honest (both logic-tested):
 *   - FAST SUCCESS (4s preview, 11s live): attempt 1 succeeds, so
 *     the bar jumps 0 → 80 → 85 → 100 in the last second. It is
 *     never stuck at a low % — a fast run finishes fast.
 *   - SLOW HANG (a provider silent for ~25s on attempt 1): no event
 *     arrives, so the bar stays at 0% with the label "Guide AI is
 *     building your guide (attempt 1 of 6)…". That looks stuck, and
 *     it IS the truth: nothing has completed yet. Fake-advancing it
 *     would lie about work that has not happened. The elapsed
 *     counter and the spinner keep moving so the popup does not
 *     look dead; the BAR does not move until a real step completes.
 * Percent is also MONOTONIC: the reducer never lets it decrease,
 * even if events arrive out of order.
 *
 * WHAT THE BAR CANNOT KNOW (do not paper over these):
 *   - How long the CURRENT attempt will take. A provider can hang
 *     for its full 25s cap, or answer in 2s. The bar shows which
 *     attempt is running and how many tries are left — never a
 *     countdown or an ETA.
 *   - Anything about /api/enrich. The finishing sections run in the
 *     background AFTER the core guide lands (see lib/enrichGuide.ts)
 *     and keep their own inline status in the guide view. This bar
 *     covers the /api/generate stream only; when it hits 100% the
 *     core guide is ready and the popup closes, exactly as before.
 *   - External providers. The label names OUR service (Guide AI)
 *     and what it is doing — never an external provider name
 *     (Gemini, Pollinations, Cohere, Sarvam, Groq, …). The events
 *     still carry a `model` field with the internal provider/model
 *     key for server logs and debugging — that field is transport,
 *     never rendered text, and the reducer below never reads it for
 *     a label. Provider names live only in server logs and lib/ai
 *     internals, never in anything a student reads.
 *
 * WAVE 23 JOB A — THE CACHE OUTCOME IS PART OF THE PROGRESS
 * STATE: a cache hit emits ONLY the `done` event (no attempt
 * events), so the popup's opening copy must be true whether the
 * guide is built fresh or served from the cache — the old opening
 * detail ("Your guide is built fresh, just for you.") lied on
 * every hit. The `done` event's `cache` field (Wave 22) is now
 * consumed here: `cacheHit` records which key served the guide
 * (null = built fresh), and the done label/detail say "loaded
 * from your saved guide" on a hit. lib/generationStream.ts
 * forwards the `done` event to onProgress so this case actually
 * runs — before, the transport returned on `done` without ever
 * calling onProgress, so this reducer's `done` case was dead
 * code on the live path and the Wave 22 `cache` field never
 * reached the UI. app/page.tsx also reads the same event to
 * show the "Loaded from your saved guide" chip under the title.
 */

import type { ReadableStreamDefaultController } from "stream/web";

/** One real step in a generation, as the server reports it. */
export type GenerationProgressEvent =
  | {
      type: "attempt-start";
      /** 1-based index of the model in the resolved chain. */
      attempt: number;
      /** Models in the resolved chain — known when the request starts. */
      totalAttempts: number;
      /** "provider/model-id" label, as in the server logs. */
      model: string;
      /** Full-shape, or the smaller shape after a non-timeout failure. */
      shape: "full" | "simplified";
    }
  | {
      type: "attempt-failed";
      attempt: number;
      totalAttempts: number;
      model: string;
      /** Why it failed, in one of three buckets — never raw provider text. */
      reason: "timeout" | "overloaded" | "error";
    }
  | {
      type: "attempt-succeeded";
      attempt: number;
      totalAttempts: number;
      model: string;
      /** True when the guide came from the salvage net (the model's
       *  reply was cut off mid-JSON and repaired from what arrived). */
      salvaged: boolean;
    }
  | { type: "checking" }
  | {
      type: "partial-guide";
      /** Staged delivery (Wave 43 Job R): the sanitized core guide
       *  as soon as it lands, BEFORE repair/top-up finish, so
       *  Module 1 is readable while questions are still being
       *  generated. Real generated sections only — the final
       *  `done` guide replaces it. */
      guide: unknown;
      /** Real counts in this partial guide. */
      modules: number;
      questions: number;
    }
  | {
      type: "repair-start";
      model: string;
    }
  | {
      type: "repair-done";
      /** True when the rebuilt guide had strictly fewer problems. */
      improved: boolean;
    }
  | {
      type: "topup-start";
      model: string;
      /** Real question count before this batch (Wave 43 Job R). */
      questionsSoFar?: number;
    }
  | {
      type: "topup-done";
      /** How many fresh questions the top-up pass actually added. */
      added: number;
      /** Real question count after this batch. */
      questionsSoFar?: number;
    }
  | {
      type: "done";
      /** The finished guide — the same object /api/generate used to
       *  return as plain JSON. */
      guide: unknown;
      /**
       * Wave 22 Job A — what the cache did for this request, so a
       * re-test can prove the hit/miss from the browser (network
       * tab) without Vercel log access. `hit` is the key kind that
       * served the guide, null when it was freshly generated.
       * `sharedTier` is the shared (Supabase) tier's outcome for
       * this request: "served" when the guide came from the cache,
       * otherwise the exact-key store's result ("stored" when the
       * fresh guide reached the shared tier — the only tier another
       * serverless instance can read).
       */
      cache?: {
        hit: "exact" | "topic" | null;
        sharedTier:
          | "stored"
          | "served"
          | "unavailable"
          | "write-failed"
          | "not-configured"
          | "not-cacheable";
      };
    }
  | {
      type: "error";
      /** The same plain message the JSON route used to return — never
       *  a provider's raw error. */
      message: string;
    };

/** What the popup renders: a % and the current step, in plain words. */
export interface GenerationProgressState {
  /** 0–100. Advances only on a real event, never on elapsed time. */
  percent: number;
  /** Current step, e.g. "Guide AI is building your guide (attempt 1 of 6)…". */
  label: string;
  /** One supporting sentence for the current step. */
  detail: string;
  /** Current attempt index (0 = no attempt started yet). */
  attempt: number;
  /** Tries in the resolved chain (0 = not yet known). */
  totalAttempts: number;
  /** True once a done or error event arrived. */
  done: boolean;
  /**
   * Wave 23 Job A — how this guide arrived, from the `done`
   * event's `cache` field (Wave 22): "exact" / "topic" when the
   * guide was served from the cache, null when it was built fresh
   * (or before the done event arrived). The popup and the guide
   * view read this — never a guess — to say "loaded from your
   * saved guide" instead of "built fresh".
   */
  cacheHit: "exact" | "topic" | null;
}

/** Share of the bar owned by the chain walk (attempts). */
export const CHAIN_PERCENT = 80;
/** Bar position once the core guide landed and is being checked. */
export const CHECKING_PERCENT = 85;
/** Bar position when a repair attempt starts. */
export const REPAIR_START_PERCENT = 90;
/** Bar position when a repair attempt finishes (either way). */
export const REPAIR_DONE_PERCENT = 95;
/** Bar position when the question top-up pass starts. */
export const TOPUP_START_PERCENT = 96;
/** Bar position when the question top-up pass finishes. */
export const TOPUP_DONE_PERCENT = 98;
/** Bar position when the guide is ready. */
export const DONE_PERCENT = 100;

/** The StudySMART service whose work the popup narrates. Guide
 *  generation is the only flow that streams progress, so its
 *  service name is the default; pass another service's name when a
 *  future flow streams its own progress. The label NEVER names an
 *  external provider — the work is presented as our own AI service,
 *  which is what it is: our routing, prompts, tiers, fallback
 *  chains and caching around hosted providers (see lib/ai).
 *  Provider names live only in server logs and lib/ai internals. */
export const PROGRESS_SERVICE_NAME = "Guide AI";

/** State before the first server event: the request is in flight,
 *  nothing has completed, the bar is honestly at 0. The detail is
 *  deliberately neutral about fresh-vs-cached: a cache hit emits
 *  ONLY the `done` event (no attempt events), so this opening copy
 *  is all the student sees for the whole run on a hit — the old
 *  "Your guide is built fresh, just for you." lied on every hit
 *  (Wave 23 Job A). The cache lookup genuinely runs first
 *  server-side, so "checking for a saved copy" is the truth for
 *  both paths; the done event then says which one it was. */
export function initialProgressState(): GenerationProgressState {
  return {
    percent: 0,
    label: "Sending your topic…",
    detail:
      "Checking for a saved copy of this guide — building it fresh if there isn't one.",
    attempt: 0,
    totalAttempts: 0,
    done: false,
    cacheHit: null,
  };
}

function plural(n: number, singular: string, pluralForm?: string): string {
  return n === 1 ? singular : (pluralForm ?? `${singular}s`);
}

/**
 * Pure event → state mapping. Percent never decreases, even for
 * out-of-order events. No time input anywhere in this function —
 * that is the whole point: elapsed time cannot move the bar.
 *
 * `serviceName` is the StudySMART service doing the work (default
 * Guide AI). The event's `model` field (an internal provider/model
 * key) is deliberately never read here: no label or detail may
 * contain an external provider name. Pinned by
 * lib/ai/presentation.test.ts.
 */
export function applyProgressEvent(
  prev: GenerationProgressState,
  event: GenerationProgressEvent,
  serviceName: string = PROGRESS_SERVICE_NAME
): GenerationProgressState {
  // Monotonic guard: a late or out-of-order event never pulls the
  // bar backwards.
  const atLeast = (percent: number): number =>
    Math.max(prev.percent, Math.min(DONE_PERCENT, percent));

  switch (event.type) {
    case "attempt-start": {
      const percent = Math.floor(
        ((event.attempt - 1) / event.totalAttempts) * CHAIN_PERCENT
      );
      return {
        percent: atLeast(percent),
        label:
          event.shape === "simplified"
            ? `${serviceName} is building a shorter guide (attempt ${event.attempt} of ${event.totalAttempts})…`
            : `${serviceName} is building modules (attempt ${event.attempt} of ${event.totalAttempts})…`,
        detail:
          event.attempt <= 1
            ? "Sending your topic and waiting for the first reply."
            : `${event.attempt - 1} ${plural(event.attempt - 1, "try", "tries")} didn't answer — trying the next one.`,
        attempt: event.attempt,
        totalAttempts: event.totalAttempts,
        done: false,
        cacheHit: prev.cacheHit,
      };
    }
    case "attempt-failed": {
      const percent = Math.floor(
        (event.attempt / event.totalAttempts) * CHAIN_PERCENT
      );
      const reasonText =
        event.reason === "timeout"
          ? "didn't answer in time"
          : event.reason === "overloaded"
            ? "was too busy right now"
            : "couldn't answer";
      return {
        percent: atLeast(percent),
        label: `${serviceName}'s last try ${reasonText} — trying the next one…`,
        detail:
          event.reason === "timeout"
            ? "It didn't answer in time, so we move on — your guide is not lost."
            : event.reason === "overloaded"
              ? "It was too busy right now, so we move on to the next try."
              : "It couldn't answer, so we move on to the next try.",
        attempt: event.attempt,
        totalAttempts: event.totalAttempts,
        done: false,
        cacheHit: prev.cacheHit,
      };
    }
    case "attempt-succeeded": {
      return {
        percent: atLeast(CHAIN_PERCENT),
        label: event.salvaged
          ? "Got your guide — fixing the cut-off ending…"
          : "Got your guide — checking it now…",
        detail: event.salvaged
          ? "The reply was cut off mid-sentence, so we repaired the ending from what already arrived."
          : "One try answered — now we check the guide before showing it.",
        attempt: event.attempt,
        totalAttempts: event.totalAttempts,
        done: false,
        cacheHit: prev.cacheHit,
      };
    }
    case "checking": {
      return {
        ...prev,
        percent: atLeast(CHECKING_PERCENT),
        label: `${serviceName} is checking your guide…`,
        detail:
          "Structure, practice questions and worked examples — making sure they're solid.",
        done: false,
      };
    }
    case "partial-guide": {
      return {
        ...prev,
        percent: atLeast(CHECKING_PERCENT),
        label: "Module 1 is ready — building the rest of your guide…",
        detail: `${event.modules} module${event.modules === 1 ? "" : "s"} and ${event.questions} questions so far. Start reading while the remaining questions are generated.`,
        done: false,
      };
    }
    case "repair-start": {
      return {
        ...prev,
        percent: atLeast(REPAIR_START_PERCENT),
        label: `Your guide came back thin — ${serviceName} is rebuilding it…`,
        detail:
          "A fuller guide is worth one more try before we show you anything.",
        done: false,
      };
    }
    case "repair-done": {
      return {
        ...prev,
        percent: atLeast(REPAIR_DONE_PERCENT),
        label: event.improved
          ? "The rebuild helped — finishing the last checks…"
          : "The rebuild didn't help — keeping the first guide…",
        detail: event.improved
          ? "The rebuilt guide covers more of your topic."
          : "The first guide stands — nothing was made worse.",
        done: false,
      };
    }
    case "topup-start": {
      return {
        ...prev,
        percent: atLeast(TOPUP_START_PERCENT),
        label: `${serviceName} is generating 20+ questions…`,
        detail:
          typeof event.questionsSoFar === "number"
            ? `${event.questionsSoFar} questions so far — writing the missing ones from the same material.`
            : "Your guide came back with fewer than 20 questions, so we are writing the missing ones from the same material.",
        done: false,
      };
    }
    case "topup-done": {
      return {
        ...prev,
        percent: atLeast(TOPUP_DONE_PERCENT),
        label:
          event.added > 0
            ? `Added ${event.added} more practice question${event.added === 1 ? "" : "s"}${typeof event.questionsSoFar === "number" ? ` (${event.questionsSoFar} so far)` : ""} — finishing up…`
            : "No extra questions landed — finishing up…",
        detail:
          event.added > 0
            ? "The new questions cover the same concepts as the rest of the guide."
            : "The guide stands as generated — use “Generate more practice” on any concept to add questions.",
        done: false,
        cacheHit: prev.cacheHit,
      };
    }
    case "done": {
      // Wave 23 Job A — the copy is driven by the ACTUAL cache
      // outcome in the event, never hardcoded to the fresh-build
      // text. A hit says so plainly ("loaded from your saved
      // guide"); a fresh build keeps the old "your guide is
      // ready." A thin cache hit keeps its cacheHit through the
      // held top-up (heldTopUpProgressState spreads prev), so the
      // guide view's chip still shows after the top-up finishes.
      const cacheHit = event.cache?.hit ?? null;
      return {
        ...prev,
        percent: DONE_PERCENT,
        label: cacheHit
          ? "Done — loaded from your saved guide."
          : "Done — your guide is ready.",
        detail: cacheHit
          ? "This guide was already built, so it loaded in seconds instead of being rebuilt."
          : "",
        cacheHit,
        done: true,
      };
    }
    case "error": {
      // The popup closes on failure and the existing error message
      // shows instead — the bar simply stops where it was.
      return { ...prev, done: true };
    }
  }
}

/**
 * Wave 18 Job C — progress state while a THIN guide is held behind
 * the "Generating" popup for its question top-up (the first render
 * must not show a guide under the 20-question floor). The stream's
 * "done" event already pushed the bar to 100% with "your guide is
 * ready" — but a thin guide is NOT ready to show yet, so this
 * deliberately steps the bar back to the top-up position (96%) with
 * the live count in the detail. That dip is honest, not a glitch:
 * a new phase of real work started, driven by the top-up's own
 * onProgress reports (one per server call that lands). The label
 * never names a provider — Guide AI is doing the work.
 */
export function heldTopUpProgressState(
  prev: GenerationProgressState,
  total: number,
  target: number
): GenerationProgressState {
  return {
    ...prev,
    percent: TOPUP_START_PERCENT,
    label: `${PROGRESS_SERVICE_NAME} is adding more practice questions…`,
    detail: `${total} of ${target} practice questions so far — your guide appears once it has all ${target}.`,
    done: false,
  };
}

/**
 * Server-side SSE stream for /api/generate. `emit` writes one
 * `data: {...}\n\n` frame per real step; `close` ends the stream.
 * Emitting after the client went away throws inside enqueue — that
 * is swallowed, because a disconnected client must never fail the
 * generation itself.
 */
export function createProgressStream(): {
  stream: ReadableStream<Uint8Array>;
  emit: (event: GenerationProgressEvent) => void;
  close: () => void;
} {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  const emit = (event: GenerationProgressEvent) => {
    if (!controller) return;
    try {
      controller.enqueue(
        encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
      );
    } catch {
      // Client disconnected mid-stream — ignore; the generation
      // continues and its result is simply unread.
    }
  };
  const close = () => {
    if (!controller) return;
    try {
      controller.close();
    } catch {
      // Already closed — nothing to do.
    }
    controller = null;
  };
  return { stream, emit, close };
}
