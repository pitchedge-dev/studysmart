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
 * Anti-nag rules, shared by both events (Wave 18 Job D — the Dec 8
 * re-test showed the per-guide rule alone IS nagging: every
 * generation mints a fresh guide key, so every generation prompted
 * 1.5s later, and dismissing was explicitly "not now, not never",
 * so the next guide prompted again. Only submitting silenced it.
 * The per-guide rule is kept, but it no longer stands alone):
 *   - At most ONE automatic prompt per day, PER ACCOUNT, across
 *     both triggers — the first auto-prompt of the day marks the
 *     day, and no further automatic prompt fires until tomorrow,
 *     whether the student submitted or dismissed ("Not now" / X).
 *     The menu's "Give feedback" button and the Suggestions board
 *     stay available any time — this cap only throttles the
 *     automatic pop-up, never the feature itself.
 *     (Wave 21 Job C: the cap used to be profile-wide — one
 *     localStorage key shared by every account on the browser —
 *     so on a shared device the first student to get the prompt
 *     consumed the day for every other student, and a brand-new
 *     account (Dec 8 re-test: signup26, signup27) never saw the
 *     toast on its first guide. The stamp now lives under a
 *     per-account key — feedbackLastPromptDayKey(userId) — so a
 *     different account gets its own prompt. A signed-out guest
 *     keeps the original un-suffixed key, exactly as before.)
 *     (Wave 33 Job E: the same profile-wide hole lived in the
 *     "submitted" flag below — one sessionStorage key shared by
 *     every account in the tab — so when an earlier account in
 *     the same tab submitted feedback (the manual "Give
 *     feedback" path sets it), every later account in that tab
 *     got no automatic prompt for the rest of the session. The
 *     Dec 10 re-test's fresh signup72 saw no toast after its
 *     first guide (Photosynthesis) or its second, on a browser
 *     profile where earlier accounts had already used the
 *     feedback flow. The flag now lives under a per-account key
 *     too — feedbackSubmittedKey(userId) — so a submit silences
 *     only the account that submitted. A guest keeps the
 *     original un-suffixed key, exactly as before.)
 *     (Wave 23 Job D: the stamp is made the moment the toast
 *     actually OPENS, not when the prompt is scheduled — a
 *     scheduled prompt that never opens (the prompt was already
 *     open when its timer fired, or the student signed out in
 *     between) used to consume the day anyway, so the rest of
 *     the session showed no toast at all. And while auth is
 *     unsettled the event is retried briefly instead of dropped:
 *     see decideAutomaticPrompt below.)
 *     (Wave 22 Job C — caller contract: the userId passed here
 *     must be the LIVE account id at prompt time, never a stale
 *     closure's user. app/page.tsx reads userIdRef — written by
 *     refreshAuth the moment the session is read — and skips the
 *     prompt while auth is unsettled (authSettledRef). A null id
 *     means "confirmed signed-out guest", never "auth still
 *     loading": a prompt stamped under a null id does NOT cap
 *     the account, so a guide generated seconds after sign-in
 *     stamped the guest key and the next guide prompted again —
 *     the Dec 9 re-test's twice-in-one-day toast for account B.)
 *   - Never twice for the same guide (the per-guide list below).
 *   - Never while the prompt is already open.
 *   - Never again in this session once the student has
 *     successfully submitted feedback for this account — they
 *     have spoken. (Wave 33 Job E: the flag is per-account —
 *     see feedbackSubmittedKey — so one account's submit never
 *     silences another account in the same tab.)
 *   - The automatic prompt is a small toast pinned to the corner
 *     (FeedbackModal variant="toast"), not the full-screen modal:
 *     it never covers actionable buttons, and any click outside it
 *     dismisses it. The full modal is only for a prompt the student
 *     opened on purpose (menu / command palette).
 *
 * Everything here is pure except the tiny storage wrappers, which
 * take an explicit storage object so tests can inject a fake.
 * The per-guide list and the submitted flag are session-scoped on
 * purpose: a new tab is a new study session. The once-per-day cap
 * is localStorage-scoped on purpose: it must survive a reload and
 * a new tab, or a student generating guides across tabs would get
 * prompted once per tab. All storage access is best-effort — a
 * failure (private mode, quota) means "skip the prompt", never a
 * crash.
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

/**
 * The storage key for an account's "submitted feedback" flag
 * (Wave 33 Job E — the Wave 21 per-account fix, extended). The
 * flag used to be one session-wide key shared by every account
 * in the tab, so one account's submit silenced the automatic
 * prompt for every later account that session (the Dec 10
 * re-test: fresh signup72, no toast after either guide). A
 * signed-in account now gets its own key — the base key plus
 * ":<user id>" — so a submit silences only the account that
 * submitted. A signed-out guest (null / empty id) uses the base
 * key, unchanged, exactly like feedbackLastPromptDayKey above.
 */
export function feedbackSubmittedKey(
  userId?: string | null
): string {
  const id = typeof userId === "string" ? userId.trim() : "";
  return id ? `${FEEDBACK_SUBMITTED_KEY}:${id}` : FEEDBACK_SUBMITTED_KEY;
}
/** localStorage key for the once-per-day automatic-prompt cap: the
 *  local calendar day (YYYY-MM-DD) the last automatic prompt fired.
 *  This is the GUEST key — a signed-out student has no account id,
 *  so the stamp lives here exactly as before Wave 21 (a guest's own
 *  day stamp is never wiped or moved). A signed-in account's stamp
 *  lives under feedbackLastPromptDayKey(userId) instead, so one
 *  account's prompt never consumes another account's day. */
export const FEEDBACK_LAST_PROMPT_DAY_KEY =
  "studysmart-feedback-last-prompted-day";

/**
 * The storage key for an account's once-per-day cap stamp (Wave 21
 * Job C). A signed-in account gets its own key — the base key plus
 * ":<user id>" — so a different account on the same browser (a
 * shared device, or a fresh account in the same profile) gets its
 * own prompt instead of inheriting the first account's day. A
 * signed-out guest (null / empty id) uses the base key, unchanged.
 * The id is used verbatim — Supabase user ids are UUIDs, so they
 * carry no characters that would break a storage key — and an
 * empty/blank id falls back to the guest key rather than minting a
 * key for nobody.
 */
export function feedbackLastPromptDayKey(
  userId?: string | null
): string {
  const id = typeof userId === "string" ? userId.trim() : "";
  return id ? `${FEEDBACK_LAST_PROMPT_DAY_KEY}:${id}` : FEEDBACK_LAST_PROMPT_DAY_KEY;
}

/** How long after the focus-session trigger the prompt appears.
 *  Wave 72: the guide trigger no longer uses this — guide
 *  feedback asks after 4 minutes of using the guide
 *  (lib/guideFeedback.ts + components/GuideFeedbackSection.tsx),
 *  never seconds after generation. */
export const FEEDBACK_PROMPT_DELAY_MS = 12000;

/** Wave 60 frequency increase: at most TWO automatic prompts per
 *  day per account (was one), at least 4 hours apart, so a
 *  dismissed morning prompt can ask once more later — never a
 *  nag loop. Manual "Give feedback" is untouched. */
export const FEEDBACK_MAX_PROMPTS_PER_DAY = 2;
export const FEEDBACK_MIN_GAP_MS = 4 * 60 * 60 * 1000;
export const FEEDBACK_PROMPT_TIMES_KEY_PREFIX =
  "studysmart-feedback-prompt-times";

export function feedbackPromptTimesKey(userId?: string | null): string {
  const id = typeof userId === "string" ? userId.trim() : "";
  return id
    ? `${FEEDBACK_PROMPT_TIMES_KEY_PREFIX}:${id}`
    : FEEDBACK_PROMPT_TIMES_KEY_PREFIX;
}

export function readPromptTimes(
  storage: PromptStorage | null | undefined,
  userId?: string | null,
): number[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(feedbackPromptTimesKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (n): n is number => typeof n === "number" && Number.isFinite(n),
    );
  } catch {
    return [];
  }
}

/** True when the Wave 60 cap blocks another automatic prompt:
 *  already 2 today, or the last one was under 4 hours ago.
 *  Legacy day-stamp-only state (pre-Wave-60) counts as one prompt
 *  today with unknown time — one more is allowed. */
export function feedbackCapReached(
  storage: PromptStorage | null | undefined,
  now: Date = new Date(),
  userId?: string | null,
): boolean {
  const times = readPromptTimes(storage, userId).filter(
    (t) => dayStringFor(new Date(t)) === dayStringFor(now),
  );
  if (times.length >= FEEDBACK_MAX_PROMPTS_PER_DAY) return true;
  if (times.length === 0) {
    // No timestamps: fall back to the legacy day stamp only if it
    // is somehow ahead (defensive; markPromptedToday writes both).
    return false;
  }
  const last = Math.max(...times);
  return now.getTime() - last < FEEDBACK_MIN_GAP_MS;
}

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

/** localStorage when available, null otherwise (SSR, private mode). */
export function localPromptStorage(): PromptStorage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Local calendar day as YYYY-MM-DD — the once-per-day cap's unit. */
export function dayStringFor(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** The day the last automatic prompt fired for this account (or
 *  guest), or null. Never throws. `userId` is the signed-in
 *  account's id, or null for a signed-out guest — see
 *  feedbackLastPromptDayKey. */
export function readLastPromptDay(
  storage: PromptStorage | null | undefined,
  userId?: string | null
): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(feedbackLastPromptDayKey(userId));
    return typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw)
      ? raw
      : null;
  } catch {
    return null;
  }
}

/** True when an automatic prompt already fired today for this
 *  account (or guest). Never throws. */
export function hasPromptedToday(
  storage: PromptStorage | null | undefined,
  now: Date = new Date(),
  userId?: string | null
): boolean {
  const last = readLastPromptDay(storage, userId);
  return last !== null && last === dayStringFor(now);
}

/** Record that an automatic prompt fired today for this account
 *  (or guest). Never throws. */
export function markPromptedToday(
  storage: PromptStorage | null | undefined,
  now: Date = new Date(),
  userId?: string | null
): void {
  if (!storage) return;
  try {
    storage.setItem(feedbackLastPromptDayKey(userId), dayStringFor(now));
    const times = readPromptTimes(storage, userId)
      .filter((t) => dayStringFor(new Date(t)) === dayStringFor(now))
      .slice(-(FEEDBACK_MAX_PROMPTS_PER_DAY - 1));
    times.push(now.getTime());
    storage.setItem(feedbackPromptTimesKey(userId), JSON.stringify(times));
  } catch {
    // Best-effort only.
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

/** True once the student has successfully submitted feedback
 *  (this account — see feedbackSubmittedKey; a guest reads the
 *  base key, unchanged). */
export function hasSubmittedFeedback(
  storage: PromptStorage | null | undefined,
  userId?: string | null
): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(feedbackSubmittedKey(userId)) === "1";
  } catch {
    return false;
  }
}

/** Record a successful submit — stops further automatic prompts
 *  for this account. */
export function markFeedbackSubmitted(
  storage: PromptStorage | null | undefined,
  userId?: string | null
): void {
  if (!storage) return;
  try {
    storage.setItem(feedbackSubmittedKey(userId), "1");
  } catch {
    // Best-effort only.
  }
}

/**
 * Should the guide-generated prompt fire for this guide? One prompt
 * per guide, never while the prompt is open, never after the student
 * has already submitted feedback this session — and never when an
 * automatic prompt already fired today (the once-per-day cap: the
 * per-guide rule alone prompted after EVERY generation, because
 * every generation mints a fresh guide key).
 */
export function shouldPromptForGuide(args: {
  guideKey: string;
  promptedGuideKeys: string[];
  submittedThisSession: boolean;
  promptOpen: boolean;
  promptedToday: boolean;
}): boolean {
  if (!args.guideKey) return false;
  if (args.promptOpen) return false;
  if (args.submittedThisSession) return false;
  if (args.promptedToday) return false;
  return !args.promptedGuideKeys.includes(args.guideKey);
}

/**
 * Should the focus-session-ended prompt fire? One prompt per
 * completed session, never while the prompt is open, never after the
 * student has already submitted feedback this session — and never
 * when an automatic prompt already fired today (the daily cap is
 * shared across both triggers: one automatic prompt per day total).
 */
export function shouldPromptAfterFocusSession(args: {
  submittedThisSession: boolean;
  promptOpen: boolean;
  promptedToday: boolean;
}): boolean {
  if (args.promptOpen) return false;
  if (args.submittedThisSession) return false;
  if (args.promptedToday) return false;
  return true;
}

/**
 * Wave 23 Job D — the automatic-prompt scheduler's pure decision
 * (app/page.tsx: scheduleAutomaticFeedback). One place pins the
 * three outcomes, so the caller can never drift from them:
 *
 *   - "defer": auth has not settled yet — the session read has
 *     not returned, so the account id is unknown. The event is
 *     RETRIED shortly, never fired under a guessed identity and
 *     never dropped outright. (Wave 22 Job C dropped it: a guide
 *     generated in the first seconds after sign-in, or a focus
 *     session ending while refreshAuth was still awaiting, lost
 *     its only prompt event — the Dec 9 re-test's toast never
 *     fired at all.)
 *   - "skip": the gates say no (same guide already prompted,
 *     prompt already open, feedback submitted this session, or an
 *     automatic prompt already fired today for this account).
 *   - "fire": open the toast AND stamp the day at the same
 *     moment. The stamp used to happen at schedule time, 1.5s
 *     before the toast opened — if the prompt was already open
 *     when the timer fired (or the student signed out in
 *     between), the day was consumed with no toast ever shown,
 *     and every later guide that day correctly suppressed: a
 *     session with no toast at all. Stamping on show means a
 *     toast that never opens never consumes the day.
 */
export type AutoPromptDecision = "fire" | "defer" | "skip";

export function decideAutomaticPrompt(args: {
  authSettled: boolean;
  /** Null for the focus-session trigger, which has no per-guide rule. */
  guideKey: string | null;
  promptedGuideKeys: string[];
  submittedThisSession: boolean;
  promptOpen: boolean;
  promptedToday: boolean;
}): AutoPromptDecision {
  if (!args.authSettled) return "defer";
  if (args.guideKey === null) {
    return shouldPromptAfterFocusSession({
      submittedThisSession: args.submittedThisSession,
      promptOpen: args.promptOpen,
      promptedToday: args.promptedToday,
    })
      ? "fire"
      : "skip";
  }
  return shouldPromptForGuide({
    guideKey: args.guideKey,
    promptedGuideKeys: args.promptedGuideKeys,
    submittedThisSession: args.submittedThisSession,
    promptOpen: args.promptOpen,
    promptedToday: args.promptedToday,
  })
    ? "fire"
    : "skip";
}
