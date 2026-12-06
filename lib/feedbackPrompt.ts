/**
 * Automatic feedback prompts — when the app asks for feedback on its
 * own, without the student hunting for the "Give feedback" button.
 *
 * Two trigger events, both in app/page.tsx:
 *   1. A study guide is generated (prompt once per guide, keyed by
 *      the guide key — a saved row id, or a content hash for a
 *      signed-out guide). Generating the same guide twice never
 *      prompts twice; a new guide is a new event.
 *   2. A focus session ends (FocusTimer's onFocusComplete). One
 *      prompt per completed session — sessions are 25 minutes
 *      apart, so this cannot nag on its own.
 *
 * Anti-nag rules, shared by both events:
 *   - Never while the prompt is already open.
 *   - Never again in this session once the student has successfully
 *     submitted feedback — they have spoken; the "See suggestions"
 *     board and the menu's "Give feedback" stay available.
 *   - Dismissing ("Not now" / X) is NOT a refusal: it only skips
 *     this event. The next new guide, or the next completed focus
 *     session, may prompt again.
 *   - The prompt is a dismissible overlay with a 1.5s delay so the
 *     guide (or the session celebration) lands first; it never
 *     blocks the student's work.
 *
 * Everything here is pure except the tiny sessionStorage wrappers,
 * which take an explicit storage object so tests can inject a fake.
 * Storage is session-scoped on purpose: a new tab is a new study
 * session, and the "already asked for this guide" memory must not
 * leak across days. All storage access is best-effort — a failure
 * (private mode, quota) means "skip the prompt", never a crash.
 *
 * The old rule this replaces (app/page.tsx, pre Wave 9): prompt once
 * per tab session after the FIRST guide, via a single
 * "studysmart-feedback-shown" flag. Dismiss once and the prompt was
 * gone for the whole session; saved guides and focus sessions never
 * prompted at all. That is why the feedback flow felt gone even
 * though the modal, the API, triage, and the board all worked.
 */

export const FEEDBACK_PROMPTED_GUIDES_KEY =
  "studysmart-feedback-prompted-guides";
export const FEEDBACK_SUBMITTED_KEY = "studysmart-feedback-submitted";

/** How long after the trigger event the prompt appears. */
export const FEEDBACK_PROMPT_DELAY_MS = 1500;

/** The smallest storage surface the prompt rules need. */
export type PromptStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

/** sessionStorage when available, null otherwise (SSR, private mode). */
export function sessionPromptStorage(): PromptStorage | null {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Guide keys already prompted for this session. Never throws. */
export function readPromptedGuideKeys(
  storage: PromptStorage | null | undefined
): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(FEEDBACK_PROMPTED_GUIDES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((k): k is string => typeof k === "string");
  } catch {
    // Corrupt or unreadable — treat as "nothing prompted yet".
    return [];
  }
}

/** Remember that this guide already prompted, so it never does twice. */
export function markGuidePrompted(
  guideKey: string,
  storage: PromptStorage | null | undefined
): void {
  if (!storage || !guideKey) return;
  try {
    const keys = readPromptedGuideKeys(storage);
    if (!keys.includes(guideKey)) {
      keys.push(guideKey);
      storage.setItem(FEEDBACK_PROMPTED_GUIDES_KEY, JSON.stringify(keys));
    }
  } catch {
    // Best-effort only — a storage failure must never block studying.
  }
}

/** True once the student has successfully submitted feedback. */
export function hasSubmittedFeedback(
  storage: PromptStorage | null | undefined
): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(FEEDBACK_SUBMITTED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Record a successful submit — stops further automatic prompts. */
export function markFeedbackSubmitted(
  storage: PromptStorage | null | undefined
): void {
  if (!storage) return;
  try {
    storage.setItem(FEEDBACK_SUBMITTED_KEY, "1");
  } catch {
    // Best-effort only.
  }
}

/**
 * Should the guide-generated prompt fire for this guide? One prompt
 * per guide, never while the prompt is open, never after the student
 * has already submitted feedback this session.
 */
export function shouldPromptForGuide(args: {
  guideKey: string;
  promptedGuideKeys: string[];
  submittedThisSession: boolean;
  promptOpen: boolean;
}): boolean {
  if (!args.guideKey) return false;
  if (args.promptOpen) return false;
  if (args.submittedThisSession) return false;
  return !args.promptedGuideKeys.includes(args.guideKey);
}

/**
 * Should the focus-session-ended prompt fire? One prompt per
 * completed session, never while the prompt is open, never after the
 * student has already submitted feedback this session.
 */
export function shouldPromptAfterFocusSession(args: {
  submittedThisSession: boolean;
  promptOpen: boolean;
}): boolean {
  if (args.promptOpen) return false;
  if (args.submittedThisSession) return false;
  return true;
}
