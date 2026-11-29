/**
 * Feedback — the "what should we improve" suggestions.
 *
 * Feedback used to live in localStorage only, so it never reached
 * anyone. Now a suggestion is POSTed to /api/feedback, stored in the
 * `feedback` table (migration 0012), triaged by the AI
 * (lib/feedbackTriage.ts), and reviewed by Muse — nothing
 * auto-implements. localStorage is kept ONLY as a fallback when the
 * post fails, and the UI says so honestly instead of pretending the
 * suggestion was sent.
 *
 * The public shape below never carries user_id: the queue is public
 * (the Suggestions board shows what was asked and what happened to
 * it), and who wrote a suggestion is nobody else's business.
 */

import { getSupabase } from "./supabase";

export type FeedbackStatus =
  | "pending"
  | "approved"
  | "declined"
  | "implemented";

export type TriageVerdict =
  | "worth_doing"
  | "not_worth_doing"
  | "needs_more_info";

/** One row of the public queue — exactly what GET /api/feedback returns. */
export type FeedbackRow = {
  id: string;
  rating: number;
  text: string;
  topic: string | null;
  status: FeedbackStatus;
  triage_verdict: TriageVerdict | null;
  triage_reasoning: string | null;
  triage_implementation: string | null;
  triage_serious: boolean | null;
  triage_fits_purpose: boolean | null;
  triaged_at: string | null;
  created_at: string;
};

export const MAX_FEEDBACK_TEXT = 2000;

/** The user's own words, kept close — shown where people write feedback. */
export const FEEDBACK_NOTICE =
  "Your suggestions will actually be implemented, so please be clear and specific — don't jump around.";

export const FEEDBACK_STORAGE_KEY = "studysmart-feedback";

export type FeedbackEntry = {
  date: string;
  rating: number;
  text: string;
  topic?: string;
};

/**
 * localStorage fallback ONLY: when the server post fails, the
 * suggestion is saved on this device and the UI says so. Never the
 * destination — the server is.
 */
export function saveFeedbackLocal(entry: FeedbackEntry): void {
  try {
    const raw = window.localStorage.getItem(FEEDBACK_STORAGE_KEY);
    const list: FeedbackEntry[] = raw ? JSON.parse(raw) : [];
    list.push(entry);
    window.localStorage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // localStorage unavailable (private mode, etc.) — feedback is
    // best-effort only; never block the user.
  }
}

// ---------------------------------------------------------------------------
// Pure rules — no network, fully unit-testable.
// ---------------------------------------------------------------------------

/** What the board shows for each review status, in plain words. */
export function publicStatusLabel(status: FeedbackStatus): string {
  switch (status) {
    case "pending":
      return "Under review";
    case "approved":
      return "Planned";
    case "implemented":
      return "Done";
    case "declined":
      return "Considered — not planned";
  }
}

/** What the board shows for each triage verdict, in plain words. */
export function triageVerdictLabel(verdict: TriageVerdict): string {
  switch (verdict) {
    case "worth_doing":
      return "Worth doing";
    case "not_worth_doing":
      return "Not worth doing";
    case "needs_more_info":
      return "Needs more detail";
  }
}

/**
 * The only status moves Muse makes, in order. Implemented and
 * declined are terminal — a done or declined suggestion is never
 * reopened by moving it back.
 */
export function isValidStatusTransition(
  from: FeedbackStatus,
  to: FeedbackStatus
): boolean {
  if (from === to) return false;
  if (from === "pending") return to === "approved" || to === "declined";
  if (from === "approved") return to === "implemented" || to === "declined";
  return false;
}

/** A suggestion with no text is a rating only — nothing to triage. */
export function isRatingOnly(text: string): boolean {
  return text.trim().length === 0;
}

/** Validate a submission before it is sent. Returns an error or null. */
export function validateFeedbackInput(args: {
  rating: number;
  text: string;
  topic?: string;
}): string | null {
  if (!Number.isInteger(args.rating) || args.rating < 1 || args.rating > 5) {
    return "Pick a star rating first.";
  }
  if (args.text.trim().length > MAX_FEEDBACK_TEXT) {
    return `Keep your suggestion under ${MAX_FEEDBACK_TEXT} characters.`;
  }
  if (args.topic !== undefined && args.topic.trim().length > 200) {
    return "Keep the topic under 200 characters.";
  }
  return null;
}

/**
 * Is this database error just "the feedback table is not visible to the
 * API yet"? Two shapes count:
 *   - 42P01 / 'relation "public.feedback" does not exist' — the table
 *     genuinely is not there (migration 0012 not applied).
 *   - PGRST205 / 'Could not find the table ... in the schema cache' —
 *     the table EXISTS in Postgres but PostgREST's schema cache has not
 *     picked it up yet (migration 0013 ends with NOTIFY pgrst to force
 *     the reload). The old check missed this shape, so a stale cache
 *     showed up as the red "Could not load suggestions." error instead
 *     of the honest "not ready yet" state. Every other error (wrong
 *     column, permission problem, network) is NOT a missing table.
 */
export function isMissingFeedbackTable(error: {
  code?: string;
  message?: string;
} | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  const message = error.message ?? "";
  return (
    /relation .* does not exist/i.test(message) ||
    /could not find the table .* in the schema cache/i.test(message)
  );
}

export type FeedbackBoardState =
  | { kind: "loading" }
  | { kind: "not_ready" }
  | { kind: "error"; message: string }
  | { kind: "empty" }
  | { kind: "ready"; rows: FeedbackRow[] };

/**
 * Map a list fetch onto what the board shows. The board never
 * invents rows: an empty list is an honest empty state, and a
 * missing table is an honest "not ready yet" state.
 */
export function boardStateFromFetch(args: {
  loading: boolean;
  needsMigration?: boolean;
  error?: string | null;
  rows?: FeedbackRow[];
}): FeedbackBoardState {
  if (args.loading) return { kind: "loading" };
  if (args.needsMigration) return { kind: "not_ready" };
  if (args.error) return { kind: "error", message: args.error };
  const rows = args.rows ?? [];
  if (rows.length === 0) return { kind: "empty" };
  return { kind: "ready", rows };
}

// ---------------------------------------------------------------------------
// Client helpers — talk to the API routes, never straight to Supabase.
// ---------------------------------------------------------------------------

export type SubmitFeedbackResult =
  | { ok: true; id: string }
  | { ok: false; needsMigration: true }
  | { ok: false; message: string };

/** Send one suggestion to the server. Never throws. */
export async function submitFeedback(args: {
  rating: number;
  text: string;
  topic?: string;
  userId?: string | null;
}): Promise<SubmitFeedbackResult> {
  const validation = validateFeedbackInput(args);
  if (validation) return { ok: false, message: validation };
  // Attach the student's session token when signed in, so the server
  // inserts the row AS them (the insert policy only allows a user to
  // attach their own id). Anonymous feedback sends no token and
  // stores user_id NULL.
  let accessToken: string | undefined;
  try {
    const session = await getSupabase()?.auth.getSession();
    accessToken = session?.data.session?.access_token ?? undefined;
  } catch {
    accessToken = undefined;
  }
  try {
    const res = await fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rating: args.rating,
        text: args.text.trim(),
        topic: args.topic?.trim() ? args.topic.trim() : undefined,
        userId: args.userId ?? undefined,
        accessToken,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      error?: string;
      needsMigration?: boolean;
    };
    if (res.ok && typeof data.id === "string") return { ok: true, id: data.id };
    if (data.needsMigration) return { ok: false, needsMigration: true };
    return {
      ok: false,
      message:
        typeof data.error === "string" && data.error
          ? data.error
          : "Could not send your suggestion. Try again.",
    };
  } catch {
    return {
      ok: false,
      message: "Could not reach StudySMART. Check your connection and try again.",
    };
  }
}

/**
 * Ask the server to triage one suggestion. Fire-and-forget: the caller
 * never awaits this (the modal closes right after sending), and a
 * failure just leaves the row untriaged — visible in the queue as
 * "awaiting triage", never silently lost.
 */
export function requestTriage(id: string): void {
  void fetch("/api/feedback/triage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  }).catch(() => {
    // Triage runs in the background; a failure here changes nothing
    // the student sees — the row is saved and still in the queue.
  });
}

export type ListFeedbackResult =
  | { ok: true; rows: FeedbackRow[] }
  | { ok: false; needsMigration: true }
  | { ok: false; message: string };

/** Read the public queue. Never throws. */
export async function listFeedback(): Promise<ListFeedbackResult> {
  try {
    const res = await fetch("/api/feedback");
    const data = (await res.json().catch(() => ({}))) as {
      feedback?: FeedbackRow[];
      error?: string;
      needsMigration?: boolean;
    };
    if (res.ok && Array.isArray(data.feedback)) {
      return { ok: true, rows: data.feedback };
    }
    if (data.needsMigration) return { ok: false, needsMigration: true };
    return {
      ok: false,
      message:
        typeof data.error === "string" && data.error
          ? data.error
          : "Could not load suggestions.",
    };
  } catch {
    return {
      ok: false,
      message: "Could not reach StudySMART. Check your connection and try again.",
    };
  }
}
