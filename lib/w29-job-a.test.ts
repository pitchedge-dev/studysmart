/**
 * Logic tests for Wave 29 Job A — the Account modal must never
 * cover the onboarding wizard after a fresh sign-up, on any role
 * path (lib/onboarding.ts: shouldCloseAuthModalForNewAccount).
 *
 * Run: npx tsx lib/w29-job-a.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered — the Dec 9 re-test's HARD FAIL (Wave 27 re-test at
 * 1e9e5b7, 5:55–6:28 PM EST): after creating fresh accounts
 * signup48 (teacher, via TEST-TEACHER-1002) and signup50 (free
 * individual), the Account modal auto-opened on top of the
 * onboarding wizard; signup49 (student, via TEST-STUDENT-1001)
 * was the exception, its wizard visible immediately.
 *
 * Root cause, replayed below: the Wave 27 `wizardPending` effect
 * gates the close on the admin-route flag, but that flag is set at
 * EVERY genuine sign-in and is consumed only by the school-
 * detection round trip, after the /api/school/detect fetch
 * resolves — and on the normal success path the consume and the
 * settle land in the same React batch, so `wizardPending` becomes
 * true in the exact same render as `showOnboardingWizard`. The
 * Wave 27 effect therefore never fires earlier than the Wave 26
 * effect, and the modal stays open for the whole detection round
 * trip (seconds warm, up to ~60s on a cold preview deployment).
 * The student run happened to have a fast detection (or a
 * fetch-failure fallback, whose awaits DO let a render through
 * between consume and settle); the teacher and individual runs
 * did not, so the tester closed the modal by hand.
 *
 * Fix: a one-shot early close scoped to an account THIS modal
 * session just created (AuthModal's onSignUpSuccess): as soon as
 * the profile + onboarding load and the wizard is pending, the
 * modal closes — without waiting for detection or the flag. The
 * harness below replays the page's state sequence for each role
 * (fresh account, modal open from sign-up, detection settling)
 * and applies the page's three close rules in order:
 *   (1) the new just-signed-up rule (Wave 29),
 *   (2) the flag-gated wizardPending rule (Wave 27),
 *   (3) the wizard-mount rule (Wave 26 backstop).
 * The skip-for-now and returning-member sequences pin the Wave 19
 * behaviour the fix must not break.
 */

import assert from "node:assert";
import {
  shouldCloseAuthModalForNewAccount,
  shouldShowOnboarding,
} from "./onboarding";

// ---------------------------------------------------------------------------
// The helper, directly — every conjunct.
// ---------------------------------------------------------------------------

function baseInput(): Parameters<
  typeof shouldCloseAuthModalForNewAccount
>[0] {
  return {
    signedUpUserId: "u-teacher",
    userId: "u-teacher",
    profileLoaded: true,
    onboardingCompleted: false,
    hasSchoolMembership: false,
    adminRouteTaken: false,
    onboardingDismissed: false,
    forceShowOnboarding: false,
    onboardingSkippedLocally: false,
  };
}

assert.equal(
  shouldCloseAuthModalForNewAccount(baseInput()),
  true,
  "w29: a just-created account with the wizard pending closes the modal",
);
assert.equal(
  shouldCloseAuthModalForNewAccount({ ...baseInput(), signedUpUserId: null }),
  false,
  "w29: no just-signed-up id — a returning sign-in never triggers the rule",
);
assert.equal(
  shouldCloseAuthModalForNewAccount({
    ...baseInput(),
    signedUpUserId: "u-other",
  }),
  false,
  "w29: a just-signed-up id for a different user never closes this user's modal",
);
assert.equal(
  shouldCloseAuthModalForNewAccount({ ...baseInput(), userId: null }),
  false,
  "w29: signed out — nothing to close",
);
assert.equal(
  shouldCloseAuthModalForNewAccount({
    ...baseInput(),
    profileLoaded: false,
  }),
  false,
  "w29: profile not loaded yet — the wizard cannot be pending, so no close",
);
assert.equal(
  shouldCloseAuthModalForNewAccount({
    ...baseInput(),
    onboardingCompleted: true,
  }),
  false,
  "w29: onboarding already completed — no wizard, no close",
);
assert.equal(
  shouldCloseAuthModalForNewAccount({
    ...baseInput(),
    hasSchoolMembership: true,
  }),
  false,
  "w29: approved membership already known — no wizard, no close",
);
assert.equal(
  shouldCloseAuthModalForNewAccount({
    ...baseInput(),
    adminRouteTaken: true,
  }),
  false,
  "w29: admin redirect taken — the page navigates away, the rule stays out of it",
);
assert.equal(
  shouldCloseAuthModalForNewAccount({
    ...baseInput(),
    onboardingDismissed: true,
  }),
  false,
  "w29: wizard dismissed this session — no close",
);
assert.equal(
  shouldCloseAuthModalForNewAccount({
    ...baseInput(),
    onboardingSkippedLocally: true,
  }),
  false,
  "w29: persisted Skip for now — no close (Wave 19 preservation)",
);
assert.equal(
  shouldCloseAuthModalForNewAccount({
    ...baseInput(),
    onboardingDismissed: true,
    forceShowOnboarding: true,
  }),
  true,
  "w29: the Finish-setup nudge overrides a session dismissal",
);
assert.equal(
  shouldCloseAuthModalForNewAccount({
    ...baseInput(),
    onboardingSkippedLocally: true,
    forceShowOnboarding: true,
  }),
  true,
  "w29: the Finish-setup nudge overrides a persisted skip",
);

// ---------------------------------------------------------------------------
// The replay harness — the page's state over time, in render order.
// ---------------------------------------------------------------------------

type Sim = {
  signedUpUserId: string | null;
  userId: string | null;
  profileLoaded: boolean;
  onboardingCompleted: boolean | null;
  hasSchoolMembership: boolean;
  adminRouteTaken: boolean;
  onboardingDismissed: boolean;
  forceShowOnboarding: boolean;
  onboardingSkippedLocally: boolean;
  /** sessionStorage admin-route flag for this user (set at sign-in). */
  adminRoutePendingFlag: boolean;
  detectionSettled: boolean;
  modalOpen: boolean;
  wizardShown: boolean;
};

/** The wizard gate's setup-incomplete check, shared by every rule. */
function setupIncomplete(sim: Sim): boolean {
  return (
    sim.profileLoaded &&
    shouldShowOnboarding(
      { onboarding_completed: sim.onboardingCompleted },
      { hasSchoolMembership: sim.hasSchoolMembership },
    ) &&
    !sim.adminRouteTaken &&
    (!sim.onboardingDismissed || sim.forceShowOnboarding) &&
    (!sim.onboardingSkippedLocally || sim.forceShowOnboarding)
  );
}

/** The Wave 27 rule, verbatim: pending minus the detection gate. */
function oldWizardPending(sim: Sim): boolean {
  return setupIncomplete(sim) && !sim.adminRoutePendingFlag;
}

/** The wizard mounts (Wave 26 rule's trigger): pending + settled. */
function wizardShows(sim: Sim): boolean {
  return (
    sim.userId !== null &&
    setupIncomplete(sim) &&
    sim.detectionSettled &&
    !sim.adminRoutePendingFlag
  );
}

/**
 * One render + effects, applying the page's three close rules in
 * order. `withNewAccountRule: false` replays the pre-Wave-29 page
 * (Wave 26 + Wave 27 only) to pin the root cause.
 */
function tick(sim: Sim, opts: { withNewAccountRule: boolean }): void {
  if (opts.withNewAccountRule) {
    if (
      shouldCloseAuthModalForNewAccount({
        signedUpUserId: sim.signedUpUserId,
        userId: sim.userId,
        profileLoaded: sim.profileLoaded,
        onboardingCompleted: sim.onboardingCompleted,
        hasSchoolMembership: sim.hasSchoolMembership,
        adminRouteTaken: sim.adminRouteTaken,
        onboardingDismissed: sim.onboardingDismissed,
        forceShowOnboarding: sim.forceShowOnboarding,
        onboardingSkippedLocally: sim.onboardingSkippedLocally,
      })
    ) {
      sim.modalOpen = false;
      // One-shot: the id is consumed by the close.
      sim.signedUpUserId = null;
    }
  }
  if (oldWizardPending(sim)) sim.modalOpen = false;
  sim.wizardShown = wizardShows(sim);
  if (sim.wizardShown) sim.modalOpen = false;
}

/** A fresh sign-up in the modal: session, flag marked, modal open. */
function freshSignUp(userId: string): Sim {
  return {
    signedUpUserId: userId,
    userId,
    profileLoaded: false,
    onboardingCompleted: false,
    hasSchoolMembership: false,
    adminRouteTaken: false,
    onboardingDismissed: false,
    forceShowOnboarding: false,
    onboardingSkippedLocally: false,
    adminRoutePendingFlag: true,
    detectionSettled: false,
    modalOpen: true,
    wizardShown: false,
  };
}

/** A returning user signing in inside the modal to look at their account. */
function returningSignIn(
  userId: string,
  opts: { skippedLocally?: boolean } = {},
): Sim {
  return {
    signedUpUserId: null,
    userId,
    profileLoaded: false,
    onboardingCompleted: false,
    hasSchoolMembership: false,
    adminRouteTaken: false,
    onboardingDismissed: false,
    forceShowOnboarding: false,
    onboardingSkippedLocally: opts.skippedLocally ?? false,
    adminRoutePendingFlag: true,
    detectionSettled: false,
    modalOpen: true,
    wizardShown: false,
  };
}

// ---------------------------------------------------------------------------
// Teacher signup48, student signup49, individual signup50 — the fix.
// ---------------------------------------------------------------------------
//
// Each sequence: modal open from sign-up, profile loads (refreshAuth
// lands milliseconds after sign-up, while detection is still
// cold-starting), THEN detection consumes the flag and settles.
// The modal must already be closed at the profile-load tick —
// before the wizard mounts, on every role path.

for (const [label, userId] of [
  ["teacher signup48", "u-signup48"],
  ["student signup49", "u-signup49"],
  ["individual signup50", "u-signup50"],
] as const) {
  const sim = freshSignUp(userId);
  tick(sim, { withNewAccountRule: true });
  assert.equal(
    sim.modalOpen,
    true,
    `w29: ${label} — modal stays open while the profile is still loading`,
  );
  sim.profileLoaded = true;
  tick(sim, { withNewAccountRule: true });
  assert.equal(
    sim.modalOpen,
    false,
    `w29: ${label} — modal closes as soon as the profile loads, before detection settles`,
  );
  assert.equal(
    sim.wizardShown,
    false,
    `w29: ${label} — the wizard has not mounted yet (detection unsettled), so the close is the early rule, not the mount backstop`,
  );
  assert.equal(
    sim.signedUpUserId,
    null,
    `w29: ${label} — the one-shot id is consumed by the close`,
  );
  // Detection now finishes (flag consumed, then settle): the wizard
  // appears over a clean page, and the modal stays closed.
  sim.adminRoutePendingFlag = false;
  sim.detectionSettled = true;
  tick(sim, { withNewAccountRule: true });
  assert.equal(
    sim.wizardShown,
    true,
    `w29: ${label} — the wizard mounts once detection settles`,
  );
  assert.equal(
    sim.modalOpen,
    false,
    `w29: ${label} — the modal stays closed while the wizard shows`,
  );
}

// ---------------------------------------------------------------------------
// Root-cause pin — the pre-Wave-29 page (Wave 26 + 27 only).
// ---------------------------------------------------------------------------
//
// Same teacher sequence, but with only the old rules: the modal must
// stay open at the profile-load tick (the flag is still pending, so
// the Wave 27 rule cannot fire), and only closes when detection
// consumes the flag AND settles — i.e. in the same tick the wizard
// mounts. On a cold preview deployment that tick is seconds to a
// minute after sign-up, which is the window the tester closed the
// modal by hand in.

{
  const sim = freshSignUp("u-signup48");
  sim.profileLoaded = true;
  tick(sim, { withNewAccountRule: false });
  assert.equal(
    sim.modalOpen,
    true,
    "w29 (root cause): old rules only — modal still open after the profile loads, because the admin-route flag is still pending",
  );
  assert.equal(
    sim.wizardShown,
    false,
    "w29 (root cause): old rules only — wizard not mounted yet either",
  );
  // The detect fetch returns and detection settles in the same
  // batch: flag consumed, settled, wizard mounts, modal closes —
  // all in one tick. The Wave 27 rule never fired earlier.
  sim.adminRoutePendingFlag = false;
  sim.detectionSettled = true;
  tick(sim, { withNewAccountRule: false });
  assert.equal(
    sim.modalOpen,
    false,
    "w29 (root cause): old rules only — modal finally closes in the same tick the wizard mounts",
  );
  assert.equal(
    sim.wizardShown,
    true,
    "w29 (root cause): old rules only — wizard mounts in that same tick",
  );
}

// ---------------------------------------------------------------------------
// Wave 19 preservation — "Skip for now" and returning members.
// ---------------------------------------------------------------------------

{
  // A returning user who chose "Skip for now" signs in inside the
  // modal to look at their account: the modal must stay open
  // through profile load AND detection settle, and no wizard shows.
  const sim = returningSignIn("u-skipper", { skippedLocally: true });
  sim.profileLoaded = true;
  tick(sim, { withNewAccountRule: true });
  assert.equal(
    sim.modalOpen,
    true,
    "w29: skip-for-now — modal stays open after the profile loads",
  );
  sim.adminRoutePendingFlag = false;
  sim.detectionSettled = true;
  tick(sim, { withNewAccountRule: true });
  assert.equal(
    sim.wizardShown,
    false,
    "w29: skip-for-now — the wizard never mounts for a skipped account",
  );
  assert.equal(
    sim.modalOpen,
    true,
    "w29: skip-for-now — modal stays open until the user closes it (Wave 19)",
  );
}

{
  // A returning approved member (onboarding never completed, legacy
  // account) opens the modal deliberately after sign-in: the
  // early rule never fires (no just-signed-up id), the flag-gated
  // rule cannot fire while the flag is pending, and once detection
  // reports the approved membership the wizard gate closes — the
  // modal they opened stays open.
  const sim = returningSignIn("u-member");
  sim.profileLoaded = true;
  tick(sim, { withNewAccountRule: true });
  assert.equal(
    sim.modalOpen,
    true,
    "w29: returning member — modal stays open while detection is still running",
  );
  sim.hasSchoolMembership = true;
  sim.adminRoutePendingFlag = false;
  sim.detectionSettled = true;
  tick(sim, { withNewAccountRule: true });
  assert.equal(
    sim.wizardShown,
    false,
    "w29: returning member — no wizard for an approved member",
  );
  assert.equal(
    sim.modalOpen,
    true,
    "w29: returning member — the deliberately opened modal stays open",
  );
}

// ---------------------------------------------------------------------------
// One-shot — a deliberately re-opened modal is never auto-closed.
// ---------------------------------------------------------------------------

{
  const sim = freshSignUp("u-signup50");
  sim.profileLoaded = true;
  tick(sim, { withNewAccountRule: true });
  assert.equal(sim.modalOpen, false, "w29: one-shot — auto-close fires");
  // The user re-opens the modal while the wizard is still pending
  // (detection unsettled). No rule may close it again: the
  // one-shot id is consumed, the flag-gated rule is blocked by the
  // pending flag, and the mount backstop needs the wizard shown.
  sim.modalOpen = true;
  tick(sim, { withNewAccountRule: true });
  assert.equal(
    sim.modalOpen,
    true,
    "w29: one-shot — a deliberately re-opened modal stays open while the wizard is pending",
  );
  // When detection settles the wizard mounts and the Wave 26
  // backstop closes the modal — that is the designed behaviour for
  // the mount moment, not a re-fire of the early rule.
  sim.adminRoutePendingFlag = false;
  sim.detectionSettled = true;
  tick(sim, { withNewAccountRule: true });
  assert.equal(sim.wizardShown, true, "w29: one-shot — wizard mounts");
  assert.equal(
    sim.modalOpen,
    false,
    "w29: one-shot — mount backstop still closes the modal when the wizard appears",
  );
}

console.log("w29-job-a: all assertions passed");
