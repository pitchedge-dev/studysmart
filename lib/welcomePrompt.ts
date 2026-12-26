/**
 * Welcome walkthrough frequency (Wave 60 popup overhaul).
 *
 * Before: once per DEVICE ever, device-wide key, shown instantly
 * on mount — a current account on a shared/fresh device either
 * never saw it (someone else dismissed it) or saw it stacked over
 * whatever else opened.
 *
 * Now (Aarav Dec 26: increase frequency; every popup applies to
 * current accounts too):
 *   - Per-account state (guest key signed-out), like feedback.
 *   - Completed the walkthrough → never auto-show again.
 *   - Dismissed/skipped → re-offer after 30 days, max 3 auto
 *     shows total. Current accounts who saw the old walkthrough
 *     long ago (legacy device key) get ONE re-offer of the new
 *     Wave 55 walkthrough, then the same 30-day/3-cap rules.
 *   - Auto-show only on the hub landing, never stacked on another
 *     popup, never during a test/focus session (page passes
 *     blocked/suppressed). Manual reopen (How it works / Ctrl-K)
 *     is unlimited and untouched.
 */

export const WELCOME_LEGACY_KEY = "studysmart-welcome-seen";
export const WELCOME_STATE_KEY_PREFIX = "studysmart:welcome:";
export const WELCOME_GUEST_KEY = "studysmart:welcome:guest";
export const WELCOME_REOFFER_DAYS = 30;
export const WELCOME_MAX_AUTO_SHOWS = 3;

export type WelcomeState = {
  showCount: number;
  lastShownAt: string | null;
  completed: boolean;
};

export const EMPTY_WELCOME_STATE: WelcomeState = {
  showCount: 0,
  lastShownAt: null,
  completed: false,
};

export type WelcomeStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function welcomeStateKey(userId?: string | null): string {
  const id = typeof userId === "string" ? userId.trim() : "";
  return id ? `${WELCOME_STATE_KEY_PREFIX}${id}` : WELCOME_GUEST_KEY;
}

export function readWelcomeState(
  storage: WelcomeStorage | null | undefined,
  userId?: string | null,
): WelcomeState {
  if (!storage) return { ...EMPTY_WELCOME_STATE };
  try {
    const raw = storage.getItem(welcomeStateKey(userId));
    if (raw) {
      const p = JSON.parse(raw) as Partial<WelcomeState>;
      return {
        showCount:
          typeof p.showCount === "number" && p.showCount > 0
            ? Math.floor(p.showCount)
            : 0,
        lastShownAt: typeof p.lastShownAt === "string" ? p.lastShownAt : null,
        completed: p.completed === true,
      };
    }
    // Legacy device-wide flag: they saw the OLD walkthrough at
    // some unknown time. Count it as one long-ago show so current
    // accounts get exactly one re-offer of the new walkthrough.
    if (storage.getItem(WELCOME_LEGACY_KEY) === "1") {
      return { showCount: 1, lastShownAt: null, completed: false };
    }
  } catch {
    return { ...EMPTY_WELCOME_STATE };
  }
  return { ...EMPTY_WELCOME_STATE };
}

export function writeWelcomeState(
  storage: WelcomeStorage | null | undefined,
  userId: string | null | undefined,
  state: WelcomeState,
): void {
  if (!storage) return;
  try {
    storage.setItem(welcomeStateKey(userId), JSON.stringify(state));
  } catch {
    // Best-effort only.
  }
}

export function shouldAutoShowWelcome(args: {
  state: WelcomeState;
  now: Date;
  blocked: boolean;
  suppressed: boolean;
  onHubLanding: boolean;
}): boolean {
  if (args.state.completed) return false;
  if (args.blocked || args.suppressed || !args.onHubLanding) return false;
  if (args.state.showCount >= WELCOME_MAX_AUTO_SHOWS) return false;
  if (args.state.showCount === 0) return true;
  if (!args.state.lastShownAt) return true; // legacy re-offer
  const last = Date.parse(args.state.lastShownAt);
  if (!Number.isFinite(last)) return true;
  return (
    args.now.getTime() - last >=
    WELCOME_REOFFER_DAYS * 24 * 60 * 60 * 1000
  );
}
