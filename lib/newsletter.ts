/**
 * Newsletter (Wave 60, Dec 26 2026 — Aarav's order).
 *
 * "Set up another pop-up that asks you to choose [join the
 * newsletter]… It'll go out every week, about how the site's
 * doing… what major stuff has happened that week. It'll also come
 * out if special milestones happened… and every single time a new
 * feature goes public. All these pop-ups… also apply to current
 * customers… I'll tell you what email to send it from in the
 * future because when I buy the domain I'm gonna buy the email,
 * but for now just set this up."
 *
 * So: signup + storage + template + draft generation are built and
 * running; SENDING IS OFF until the founder domain email exists.
 * Issues are draft/queued only. Nothing in this module sends mail.
 *
 * This file is the pure core: email validation, the popup
 * frequency rules, and issue-type metadata. Rendering lives in
 * lib/newsletterTemplate.ts; server stats/draft creation in
 * lib/newsletterServer.ts; the popup UI in
 * components/NewsletterPopup.tsx.
 *
 * Popup frequency (documented judgment, Aarav: increase how often
 * popups pop up, new AND current accounts):
 *   - Audience: everyone — signed-out visitors, brand-new
 *     accounts, and current/existing accounts alike. There is no
 *     new-account-only gate anywhere in this flow.
 *   - First show: after 45s of engaged time on the site in a
 *     session (the component counts only while the tab is
 *     visible), OR on the second distinct section view if that
 *     comes first after at least 20s — engaged, not drive-by.
 *   - Dismissed ("Not now" / X / backdrop): re-show after 7 days.
 *     Not forever, not every visit.
 *   - Subscribed: never show again (per account + per browser).
 *   - Never during a test/exam/focus session (the page passes
 *     `suppressed`), never stacked on another popup (the page
 *     passes `blocked` while any other popup/modal is open; the
 *     newsletter waits its turn — one at a time, queued).
 *   - State: localStorage per account (signed-in) / guest key
 *     (signed-out), same per-account pattern as feedbackPrompt.
 */

export type NewsletterIssueType = "weekly" | "milestone" | "feature";

export const NEWSLETTER_ISSUE_TYPES: Record<
  NewsletterIssueType,
  { label: string; eyebrow: string; accent: string }
> = {
  weekly: {
    label: "Weekly digest",
    eyebrow: "The Weekly Update",
    accent: "#4f46e5",
  },
  milestone: {
    label: "Milestone special",
    eyebrow: "Milestone",
    accent: "#f59e0b",
  },
  feature: {
    label: "New feature",
    eyebrow: "New on StudySMART",
    accent: "#0d9488",
  },
};

/** Engaged seconds before the first automatic show. */
export const NEWSLETTER_FIRST_SHOW_SECONDS = 45;
/** Minimum engaged seconds before a second-section view can trigger. */
export const NEWSLETTER_SECTION_TRIGGER_MIN_SECONDS = 20;
/** Days after a dismissal before it may show again. */
export const NEWSLETTER_DISMISS_COOLDOWN_DAYS = 7;

export const NEWSLETTER_STATE_KEY_PREFIX = "studysmart:newsletter:";
export const NEWSLETTER_GUEST_KEY = "studysmart:newsletter:guest";

export function newsletterStateKey(userId?: string | null): string {
  const id = typeof userId === "string" ? userId.trim() : "";
  return id ? `${NEWSLETTER_STATE_KEY_PREFIX}${id}` : NEWSLETTER_GUEST_KEY;
}

export type NewsletterPopupState = {
  /** ISO timestamp of the last dismissal, or null. */
  dismissedAt: string | null;
  /** True once this account/browser subscribed — never show again. */
  subscribed: boolean;
  /** How many times the popup has auto-shown. */
  showCount: number;
};

export const EMPTY_NEWSLETTER_STATE: NewsletterPopupState = {
  dismissedAt: null,
  subscribed: false,
  showCount: 0,
};

export type NewsletterStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function readNewsletterState(
  storage: NewsletterStorage | null | undefined,
  userId?: string | null,
): NewsletterPopupState {
  if (!storage) return { ...EMPTY_NEWSLETTER_STATE };
  try {
    const raw = storage.getItem(newsletterStateKey(userId));
    if (!raw) return { ...EMPTY_NEWSLETTER_STATE };
    const parsed = JSON.parse(raw) as Partial<NewsletterPopupState>;
    return {
      dismissedAt:
        typeof parsed.dismissedAt === "string" ? parsed.dismissedAt : null,
      subscribed: parsed.subscribed === true,
      showCount:
        typeof parsed.showCount === "number" && parsed.showCount > 0
          ? Math.floor(parsed.showCount)
          : 0,
    };
  } catch {
    return { ...EMPTY_NEWSLETTER_STATE };
  }
}

export function writeNewsletterState(
  storage: NewsletterStorage | null | undefined,
  userId: string | null | undefined,
  state: NewsletterPopupState,
): void {
  if (!storage) return;
  try {
    storage.setItem(newsletterStateKey(userId), JSON.stringify(state));
  } catch {
    // Best-effort only — storage failure must never break the page.
  }
}

/**
 * May the newsletter popup auto-show right now? Pure decision; the
 * component supplies engaged time / section views / blockers.
 */
export function shouldShowNewsletterPopup(args: {
  state: NewsletterPopupState;
  now: Date;
  engagedSeconds: number;
  distinctSectionsViewed: number;
  /** Another popup/modal is open — wait, never stack. */
  blocked: boolean;
  /** Test/exam/focus session in progress — never interrupt. */
  suppressed: boolean;
}): boolean {
  if (args.state.subscribed) return false;
  if (args.blocked || args.suppressed) return false;
  if (args.state.dismissedAt) {
    const dismissed = Date.parse(args.state.dismissedAt);
    if (Number.isFinite(dismissed)) {
      const cooldownMs =
        NEWSLETTER_DISMISS_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
      if (args.now.getTime() - dismissed < cooldownMs) return false;
    }
  }
  if (args.engagedSeconds >= NEWSLETTER_FIRST_SHOW_SECONDS) return true;
  if (
    args.distinctSectionsViewed >= 2 &&
    args.engagedSeconds >= NEWSLETTER_SECTION_TRIGGER_MIN_SECONDS
  ) {
    return true;
  }
  return false;
}

/**
 * Email validation shared by the popup and the API route so they
 * can never disagree. Deliberately plain: one @, a dotted domain,
 * no spaces, sane length. Returns the normalised (trimmed,
 * lower-cased) address or null.
 */
export function normalizeNewsletterEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (email.length < 5 || email.length > 254) return null;
  if (/\s/.test(email)) return null;
  const at = email.indexOf("@");
  if (at < 1 || at !== email.lastIndexOf("@")) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > 64 || local.startsWith(".") || local.endsWith(".")) {
    return null;
  }
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return null;
  if (!domain.includes(".")) return null;
  const labels = domain.split(".");
  if (labels.some((l) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(l))) {
    return null;
  }
  if (labels[labels.length - 1].length < 2) return null;
  return email;
}

/** True for a Postgres "relation does not exist" style error —
 *  migration 0087 not applied yet. The API answers honestly
 *  ("not set up yet") instead of crashing, and the popup stays
 *  dismissible. Same pattern as lib/feedback.ts. */
export function isMissingNewsletterTable(error: {
  code?: string;
  message?: string;
} | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  const msg = (error.message ?? "").toLowerCase();
  return (
    msg.includes("newsletter_subscribers") ||
    msg.includes("newsletter_issues")
  ) && (msg.includes("does not exist") || msg.includes("not find") || msg.includes("schema cache"));
}
