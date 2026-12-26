/**
 * Free-plan welcome popup (Wave 30 Job B, Dec 9 2026).
 *
 * After a user signs up and lands on the Free plan — onboarding
 * done (or skipped) as an individual learner — the home page
 * shows a welcome popup with two paths: upgrade to Scholar
 * ($5.99/month, the existing ScholarCheckoutButton checkout) or
 * join their school with a code. The join section has FIVE
 * separate code entries, one per role the user asked for: Admin,
 * Principal, Teacher, Student, Tech. There is no separate
 * Principal role in the codebase — a principal is the school's
 * administrator — so the Principal section sends role
 * "administration" and its codes carry the PRINCIPAL word
 * (lib/roleCodes.ts: parseRoleCode maps PRINCIPAL →
 * "administration"; migration 0053 seeds TEST-PRINCIPAL-1005
 * with role 'administration', kind 'principal').
 *
 * The gate lives in this ONE pure module so the Hub and the tests
 * can never disagree. It is deliberately strict:
 *   - signed in (a user id is known);
 *   - onboarding resolved — completed, OR skipped locally
 *     ("Skip for now" still counts: the popup must appear AFTER
 *     onboarding completes OR is skipped, never on top of the
 *     wizard, and the wizard gate hides it while it is open);
 *   - an individual learner — no onboarding school, no approved
 *     school membership, no school-domain match. Anyone who
 *     joined via a school code has an onboarding school id (or a
 *     membership) and never sees this popup;
 *   - Free — isScholar === false. null (the subscription read
 *     has not resolved yet) hides the popup, so a Scholar never
 *     sees it flash;
 *   - not seen before, per account — the dismissal is remembered
 *     in localStorage under a per-account key, following the
 *     per-account pattern in lib/onboarding.ts
 *     (studysmart:onboarding-skipped:<userId>). A session-only
 *     dismissal flag (the page's own state) covers the gap
 *     between closing the popup and the next render.
 *
 * Code entry reuses the wizard's own path, never a new code
 * system: each section calls enterSchoolRoleCode
 * (lib/roleCodeEntry.ts) with the section's role, and on success
 * the caller routes to roleRoute(role) — the same portal the
 * wizard sends that role to.
 *
 * No network here: the gate and the section table are pure, so
 * lib/w30-job-b.test.ts proves every branch with fakes. The
 * component (components/FreeWelcomePopup.tsx) supplies the real
 * fetch/authedFetch/joinSchool implementations, copied from the
 * Your Account modal's role-code entry (components/AuthModal.tsx).
 */

import type { OnboardingChoiceStorage } from "./onboarding";
import { SCHOLAR_PRICE_MONTHLY } from "./pricing";
import {
  ROLE_CODE_EXAMPLES,
  roleRoute,
  type OnboardingRole,
} from "./roleCodes";

/** Per-account dismissal key — the same shape as the onboarding
 *  skip key (studysmart:onboarding-skipped:<userId>). Never a
 *  bare global key: a second account on this device must get its
 *  own welcome. */
export const FREE_WELCOME_POPUP_KEY_PREFIX =
  "studysmart:free-welcome-seen:";

export function freeWelcomePopupKey(userId: string): string {
  return `${FREE_WELCOME_POPUP_KEY_PREFIX}${userId}`;
}

/** True when this account already saw (or dismissed) the popup on
 *  this device. A missing user id reads as seen — the gate only
 *  ever shows the popup for a known account, never for a stranger.
 *  A missing store reads as NOT seen (the onboarding skip
 *  precedent): a storage failure must never hide the popup
 *  forever — the session flag still hides it this visit. */
/** Wave 60: dismissal is timestamped + counted. Re-show to
 *  current Free accounts at most once per 30 days, max 3 shows
 *  total (was once per account ever). Legacy "1" = one show long
 *  ago, so current Free accounts get one re-offer. */
export const FREE_WELCOME_REOFFER_DAYS = 30;
export const FREE_WELCOME_MAX_SHOWS = 3;

export type FreeWelcomeState = { count: number; lastAt: string | null };

export function readFreeWelcomeState(
  storage: OnboardingChoiceStorage | null,
  userId: string | null | undefined,
): FreeWelcomeState {
  if (!storage || !userId) return { count: 0, lastAt: null };
  try {
    const raw = storage.getItem(freeWelcomePopupKey(userId));
    if (!raw) return { count: 0, lastAt: null };
    if (raw === "1") return { count: 1, lastAt: null };
    const p = JSON.parse(raw) as Partial<FreeWelcomeState>;
    return {
      count: typeof p.count === "number" && p.count > 0 ? Math.floor(p.count) : 0,
      lastAt: typeof p.lastAt === "string" ? p.lastAt : null,
    };
  } catch {
    return { count: 0, lastAt: null };
  }
}

export function hasSeenFreeWelcomePopup(
  storage: OnboardingChoiceStorage | null,
  userId: string | null | undefined,
): boolean {
  if (!userId) return true;
  if (!storage) return false;
  return readFreeWelcomeState(storage, userId).count > 0;
}

/** Gate input for app/page.tsx: true = treat as seen (suppress).
 *  False when never shown, or a 30-day re-offer is due. */
export function freeWelcomeSeenForGate(
  storage: OnboardingChoiceStorage | null,
  userId: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!userId) return true;
  if (!storage) return false;
  const state = readFreeWelcomeState(storage, userId);
  if (state.count === 0) return false;
  if (state.count >= FREE_WELCOME_MAX_SHOWS) return true;
  if (!state.lastAt) return false; // legacy: one re-offer due
  const last = Date.parse(state.lastAt);
  if (!Number.isFinite(last)) return false;
  return now.getTime() - last < FREE_WELCOME_REOFFER_DAYS * 24 * 60 * 60 * 1000;
}

/** Remember the dismissal for this account on this device.
 *  Called on close / skip, on a successful code join, and when
 *  the user taps Upgrade — every exit path, so the popup shows
 *  once per account and never again on this device. Never throws. */
export function markFreeWelcomePopupSeen(
  storage: OnboardingChoiceStorage | null,
  userId: string | null | undefined,
  now: Date = new Date(),
): void {
  if (!storage || !userId) return;
  try {
    const state = readFreeWelcomeState(storage, userId);
    storage.setItem(
      freeWelcomePopupKey(userId),
      JSON.stringify({ count: state.count + 1, lastAt: now.toISOString() }),
    );
  } catch {
    // Private mode / full storage: the popup may show again next
    // visit — the session flag still hides it this visit.
  }
}

/** Everything the show-gate needs. `onboardingResolved` is true
 *  once the user finished onboarding OR skipped it ("Skip for
 *  now") — both are "after onboarding" for this popup; an account
 *  that still owes the wizard an answer is never shown it. */
export type FreeWelcomePopupInput = {
  userId: string | null;
  onboardingResolved: boolean;
  onboardingSchoolId: string | null;
  hasSchoolMembership: boolean;
  schoolMatched: boolean;
  /** null while the subscription read is still resolving — the
   *  popup stays hidden, so a Scholar never sees it flash. */
  isScholar: boolean | null;
  /** The onboarding wizard is currently open — the popup must
   *  never sit on top of it (Wave 29 modal-over-wizard rule). */
  wizardOpen: boolean;
  /** The generic first-visit welcome modal is open — the two
   *  modals must never stack. */
  welcomeOpen: boolean;
  /** This account already saw / dismissed the popup on this
   *  device (hasSeenFreeWelcomePopup above). */
  seen: boolean;
  /** Closed this session (the page's own state — covers the gap
   *  between closing and the next render / reload). */
  dismissedThisSession: boolean;
};

/**
 * True only for a signed-in Free individual learner whose
 * onboarding is resolved, who has not seen the popup yet, and
 * while no other modal (wizard, generic welcome) is open. Every
 * other account stays quiet: school-code signups (an onboarding
 * school id or a membership), Scholars, signed-out visitors, and
 * accounts that still owe the wizard an answer.
 */
export function shouldShowFreeWelcomePopup(
  input: FreeWelcomePopupInput,
): boolean {
  if (!input) return false;
  if (!input.userId) return false;
  if (!input.onboardingResolved) return false;
  if (input.onboardingSchoolId) return false;
  if (input.hasSchoolMembership) return false;
  if (input.schoolMatched) return false;
  if (input.isScholar !== false) return false;
  if (input.wizardOpen) return false;
  if (input.welcomeOpen) return false;
  if (input.seen) return false;
  if (input.dismissedThisSession) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Upgrade entry point — the EXISTING Scholar upgrade, not a new
// checkout. The popup renders ScholarCheckoutButton with this
// label; the button POSTs /api/checkout { plan: "scholar" } and
// redirects to the Stripe Checkout session (Stripe stays in test
// mode; checkout stays off until the user says so — same as every
// other upgrade CTA). The constants below pin the contract so the
// tests can prove the popup points at the real entry point.
// ---------------------------------------------------------------------------

/** The plan the Upgrade button buys — the Scholar plan. */
export const FREE_WELCOME_UPGRADE_PLAN = "scholar";

/** The Upgrade button's label, built from the same price constant
 *  the checkout button and the Scholar page use, so the three can
 *  never drift apart. */
export const FREE_WELCOME_UPGRADE_LABEL =
  `Upgrade to Scholar — $${SCHOLAR_PRICE_MONTHLY}/month`;

// ---------------------------------------------------------------------------
// The five code sections, in the order the user asked for them:
// Admin, Principal, Teacher, Student, Tech. Each section shows
// which role it unlocks, accepts that role's code through the
// existing role-code path, and routes to roleRoute(role) — the
// same portal the wizard sends that role to. The Principal
// section's role is "administration": a principal IS the school's
// administrator, and a PRINCIPAL code grants that role.
// Placeholders are MENLO-style examples (lib/roleCodes.ts
// ROLE_CODE_EXAMPLES) — never a real code, and never a TEST-
// code: the live test codes stay out of the UI.
// ---------------------------------------------------------------------------

export type WelcomeCodeSectionId =
  | "admin"
  | "principal"
  | "teacher"
  | "student"
  | "tech";

export type WelcomeCodeSection = {
  id: WelcomeCodeSectionId;
  /** The role this section's code grants. Principal maps to
   *  "administration" — there is no separate Principal role. */
  role: OnboardingRole;
  /** The section heading, as the user sees it. */
  title: string;
  /** What the code unlocks — one plain line under the heading. */
  unlocks: string;
  /** Code-input placeholder: a MENLO-style example, never a real
   *  code. */
  placeholder: string;
  /** Where a successful code in this section lands:
   *  roleRoute(role), the wizard's own portal for the role. */
  portalRoute: string;
};

export const WELCOME_CODE_SECTIONS: WelcomeCodeSection[] = [
  {
    id: "admin",
    role: "administration",
    title: "Admin",
    unlocks:
      "Unlocks the Executive portal — school analytics, accounts & school settings.",
    placeholder: ROLE_CODE_EXAMPLES.administration,
    portalRoute: roleRoute("administration"),
  },
  {
    id: "principal",
    role: "administration",
    title: "Principal",
    unlocks:
      "Unlocks the Executive portal — you're your school's administrator.",
    placeholder: "MENLO-PRINCIPAL-1234",
    portalRoute: roleRoute("administration"),
  },
  {
    id: "teacher",
    role: "teacher",
    title: "Teacher",
    unlocks:
      "Unlocks the Teacher portal — classes, assignments & your roster.",
    placeholder: ROLE_CODE_EXAMPLES.teacher,
    portalRoute: roleRoute("teacher"),
  },
  {
    id: "student",
    role: "student",
    title: "Student",
    unlocks:
      "Unlocks your school's Study Hub — classes, assignments & tasks from your teachers.",
    placeholder: ROLE_CODE_EXAMPLES.student,
    portalRoute: roleRoute("student"),
  },
  {
    id: "tech",
    role: "tech_department",
    title: "Tech",
    unlocks:
      "Unlocks the Tech portal — settings, audit log & usage for your school.",
    placeholder: ROLE_CODE_EXAMPLES.tech_department,
    portalRoute: roleRoute("tech_department"),
  },
];
