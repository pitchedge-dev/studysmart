/**
 * Wave 72 — global popup pacing coordinator (Aarav, Dec 26 night).
 *
 * "I want the pop-ups to pop up frequently... they shouldn't just
 * pop up right after each other and then not pop up again. There
 * should be like a five-minute spacing period between every
 * pop-up, and they shouldn't just pop up right after you make an
 * account."
 *
 * Before this, every popup kept its own cadence (Wave 60 made them
 * frequent) but nothing spaced them against EACH OTHER, so a fresh
 * account could get welcome → quiz → free-welcome → newsletter in
 * one burst and then silence for weeks. Now every AUTOMATIC popup
 * must claim a slot here before it opens:
 *
 *   - Minimum 5 minutes between any two auto popups, measured
 *     from when the previous one closed (or opened, if it never
 *     reported closing). Dismissing a popup does not block the
 *     others beyond that spacing — each popup keeps its own
 *     Wave 60 cadence and simply queues for the next slot.
 *   - No auto popup in the first 5 minutes after account
 *     creation. The guided tour is onboarding, not a popup: it
 *     may claim with `exemptFromSignupGrace` (but it still
 *     records its slot, so the next popup waits 5 minutes after
 *     the tour). Account age comes from the profile row's
 *     created_at, which the page registers via
 *     setPopupAccountContext; a just-created account registers
 *     "now". Signed-out visitors have no grace.
 *   - Never during a test/exam/generating: callers pass
 *     `suppressed` from their own surface knowledge; a suppressed
 *     claim is denied and the caller retries later.
 *   - One auto popup open at a time (in-memory open slot), and a
 *     priority queue for simultaneous eligibility: pollers
 *     register an intent each tick they are eligible, and a
 *     lower-priority claim defers while a fresh higher-priority
 *     intent exists (the higher one claims within its own poll
 *     interval, then spacing takes over).
 *   - User-invoked modals are exempt — they always open — but
 *     they record their slot, so an auto popup does not ambush
 *     the user 10 seconds after they close something they opened
 *     on purpose.
 *
 * State is localStorage (survives reloads/tabs on this browser)
 * plus an in-memory open/intent registry. No migration: pacing
 * is a per-browser courtesy, not account data. All storage is
 * best-effort; a storage failure means "allow", never a crash.
 *
 * The pure decision (decidePopupClaim) is unit-tested in
 * lib/popupCoordinator.test.ts; components call claimAutoPopup /
 * notePopupClosed.
 */

export type AutoPopupId =
  | "spotlight-tour"
  | "welcome"
  | "personalization-quiz"
  | "free-welcome"
  | "newsletter"
  | "feedback"
  | "help-us-decide"
  | "invite-friend"
  | "upgrade"
  | "color-choice"
  | "review"
  | "pet-choice"
  | "whats-new";

/** Higher wins when several popups become eligible at once.
 *  Onboarding-ish first, sales last. */
export const POPUP_PRIORITIES: Record<AutoPopupId, number> = {
  "spotlight-tour": 90,
  welcome: 80,
  "personalization-quiz": 70,
  "free-welcome": 60,
  newsletter: 50,
  feedback: 40,
  "help-us-decide": 30,
  "invite-friend": 35,
  upgrade: 20,
  "color-choice": 65,
  review: 45,
  "pet-choice": 75,
  "whats-new": 35,
};

/** Minimum gap between any two automatic popups. */
export const POPUP_SPACING_MS = 5 * 60 * 1000;
/** No automatic popup this soon after account creation. */
export const POPUP_SIGNUP_GRACE_MS = 5 * 60 * 1000;
/** A registered intent counts as "waiting" for this long. */
export const POPUP_INTENT_FRESH_MS = 2500;

export const POPUP_COORDINATOR_KEY = "studysmart:popup-coordinator:v1";

export type PopupCoordinatorState = {
  lastPopupId: AutoPopupId | null;
  lastShownAt: number | null;
  lastClosedAt: number | null;
  /** userId -> profile created_at (ms), registered by the page. */
  accountCreatedAt: Record<string, number>;
};

export const EMPTY_POPUP_STATE: PopupCoordinatorState = {
  lastPopupId: null,
  lastShownAt: null,
  lastClosedAt: null,
  accountCreatedAt: {},
};

export type PopupStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function readPopupState(
  storage: PopupStorage | null | undefined,
): PopupCoordinatorState {
  if (!storage) return { ...EMPTY_POPUP_STATE, accountCreatedAt: {} };
  try {
    const raw = storage.getItem(POPUP_COORDINATOR_KEY);
    if (!raw) return { ...EMPTY_POPUP_STATE, accountCreatedAt: {} };
    const p = JSON.parse(raw) as Partial<PopupCoordinatorState>;
    const num = (v: unknown) =>
      typeof v === "number" && Number.isFinite(v) ? v : null;
    const created: Record<string, number> = {};
    if (p.accountCreatedAt && typeof p.accountCreatedAt === "object") {
      for (const [k, v] of Object.entries(p.accountCreatedAt)) {
        const n = num(v);
        if (n !== null) created[k] = n;
      }
    }
    return {
      lastPopupId:
        typeof p.lastPopupId === "string" &&
        p.lastPopupId in POPUP_PRIORITIES
          ? (p.lastPopupId as AutoPopupId)
          : null,
      lastShownAt: num(p.lastShownAt),
      lastClosedAt: num(p.lastClosedAt),
      accountCreatedAt: created,
    };
  } catch {
    return { ...EMPTY_POPUP_STATE, accountCreatedAt: {} };
  }
}

export function writePopupState(
  storage: PopupStorage | null | undefined,
  state: PopupCoordinatorState,
): void {
  if (!storage) return;
  try {
    storage.setItem(POPUP_COORDINATOR_KEY, JSON.stringify(state));
  } catch {
    // Best-effort pacing only.
  }
}

export type PopupClaimDecision =
  | { granted: true }
  | {
      granted: false;
      reason:
        | "spacing"
        | "signup-grace"
        | "suppressed"
        | "already-open"
        | "queued";
      retryAfterMs: number;
    };

/**
 * The pure pacing decision. `openPopupId` is the in-memory open
 * slot; `freshIntents` are other popups that registered eligible
 * intent within POPUP_INTENT_FRESH_MS.
 */
export function decidePopupClaim(args: {
  id: AutoPopupId;
  now: number;
  state: PopupCoordinatorState;
  openPopupId: AutoPopupId | null;
  freshIntents: AutoPopupId[];
  /** Account creation time (ms) for the signed-in user, if known. */
  accountCreatedAt?: number | null;
  /** Test/exam/generating surface — never interrupt. */
  suppressed?: boolean;
  /** The guided tour: onboarding, exempt from signup grace. */
  exemptFromSignupGrace?: boolean;
  /** Opened by the user's own tap: always allowed. */
  userInvoked?: boolean;
}): PopupClaimDecision {
  if (args.userInvoked) return { granted: true };
  if (args.suppressed) {
    return { granted: false, reason: "suppressed", retryAfterMs: 30_000 };
  }
  if (args.openPopupId !== null && args.openPopupId !== args.id) {
    return { granted: false, reason: "already-open", retryAfterMs: 15_000 };
  }
  if (
    !args.exemptFromSignupGrace &&
    typeof args.accountCreatedAt === "number" &&
    Number.isFinite(args.accountCreatedAt)
  ) {
    const age = args.now - args.accountCreatedAt;
    if (age >= 0 && age < POPUP_SIGNUP_GRACE_MS) {
      return {
        granted: false,
        reason: "signup-grace",
        retryAfterMs: POPUP_SIGNUP_GRACE_MS - age,
      };
    }
  }
  const lastAt = Math.max(
    args.state.lastShownAt ?? 0,
    args.state.lastClosedAt ?? 0,
  );
  if (lastAt > 0) {
    // Wave 96: same-id is NOT exempt. The old exemption let a
    // popup reopen seconds after closing (pollers re-claiming),
    // which read as "no grace period at all".
    const since = args.now - lastAt;
    if (since < POPUP_SPACING_MS) {
      return {
        granted: false,
        reason: "spacing",
        retryAfterMs: POPUP_SPACING_MS - since,
      };
    }
  }
  const myPriority = POPUP_PRIORITIES[args.id];
  const higherWaiting = args.freshIntents.some(
    (other) =>
      other !== args.id && POPUP_PRIORITIES[other] > myPriority,
  );
  if (higherWaiting) {
    return { granted: false, reason: "queued", retryAfterMs: 2_000 };
  }
  return { granted: true };
}

// ---------------------------------------------------------------------------
// Browser singleton: in-memory open slot + intent registry, localStorage state.
// ---------------------------------------------------------------------------

let openPopupId: AutoPopupId | null = null;
const intents = new Map<AutoPopupId, number>();
let currentUserId: string | null = null;
/** Wave 96: when a signed-in user's account age is still unknown
 *  (profile not loaded yet), grace runs from first sight this
 *  session instead of being skipped — the registration race was
 *  a root cause of popups firing right after signup. Cleared
 *  once the real created_at registers. */
let unknownAgeSince: number | null = null;

function browserStorage(): PopupStorage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * The page registers who is signed in and when their account was
 * created (profile created_at; "now" for a just-created account),
 * so every popup component can apply the signup grace without
 * each one fetching the profile. Pass nulls on sign-out.
 */
export function setPopupAccountContext(
  userId: string | null,
  accountCreatedAtMs: number | null,
): void {
  currentUserId = userId;
  if (!userId) { unknownAgeSince = null; return; }
  if (accountCreatedAtMs === null) {
    if (unknownAgeSince === null) unknownAgeSince = Date.now();
    return;
  }
  unknownAgeSince = null;
  const storage = browserStorage();
  const state = readPopupState(storage);
  if (state.accountCreatedAt[userId] !== accountCreatedAtMs) {
    state.accountCreatedAt[userId] = accountCreatedAtMs;
    writePopupState(storage, state);
  }
}

/** A poller that is eligible right now announces itself, so a
 *  simultaneous lower-priority claim queues behind it. */
export function registerPopupIntent(id: AutoPopupId): void {
  intents.set(id, Date.now());
}

function freshIntentIds(now: number): AutoPopupId[] {
  const out: AutoPopupId[] = [];
  for (const [id, at] of intents) {
    if (now - at <= POPUP_INTENT_FRESH_MS) out.push(id);
    else intents.delete(id);
  }
  return out;
}

/**
 * Claim the right to auto-open popup `id` now. On grant the slot
 * is recorded immediately (spacing runs from here, and again
 * from notePopupClosed). On denial the caller waits retryAfterMs
 * (pollers just re-check on their next tick).
 */
export function claimAutoPopup(
  id: AutoPopupId,
  opts: {
    suppressed?: boolean;
    exemptFromSignupGrace?: boolean;
    userInvoked?: boolean;
  } = {},
): PopupClaimDecision {
  const now = Date.now();
  const storage = browserStorage();
  const state = readPopupState(storage);
  const decision = decidePopupClaim({
    id,
    now,
    state,
    openPopupId,
    freshIntents: freshIntentIds(now),
    accountCreatedAt:
      currentUserId !== null
        ? (state.accountCreatedAt[currentUserId] ?? unknownAgeSince)
        : null,
    suppressed: opts.suppressed,
    exemptFromSignupGrace: opts.exemptFromSignupGrace,
    userInvoked: opts.userInvoked,
  });
  if (decision.granted) {
    openPopupId = id;
    intents.delete(id);
    writePopupState(storage, {
      ...state,
      lastPopupId: id,
      lastShownAt: now,
      lastClosedAt: null,
    });
  }
  return decision;
}

/** Report that popup `id` closed: frees the open slot and
 *  restarts the 5-minute spacing from the close, so the next
 *  popup never lands right on top of a dismissal. Safe to call
 *  for a popup that never claimed (manual opens record too). */
export function notePopupClosed(id: AutoPopupId): void {
  const now = Date.now();
  if (openPopupId === id) openPopupId = null;
  const storage = browserStorage();
  const state = readPopupState(storage);
  writePopupState(storage, {
    ...state,
    lastPopupId: id,
    lastShownAt: state.lastPopupId === id ? state.lastShownAt : now,
    lastClosedAt: now,
  });
}

/** Milliseconds until the next auto popup may open (0 = now).
 *  For scheduling retries without claiming. */
export function popupRetryAfterMs(now: number = Date.now()): number {
  const state = readPopupState(browserStorage());
  const lastAt = Math.max(state.lastShownAt ?? 0, state.lastClosedAt ?? 0);
  if (lastAt === 0) return 0;
  return Math.max(0, POPUP_SPACING_MS - (now - lastAt));
}
