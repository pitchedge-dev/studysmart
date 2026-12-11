/**
 * Logic + source-pin tests for Wave 36 Job B — Account modal
 * auto-close + redirect-on-close (second re-test FAIL).
 *
 * Run: npx tsx lib/w36-job-b.test.ts
 * (Plain node:assert, no test runner, no network — same
 * convention as the other lib/*.test.ts files. Relative imports
 * only; the source pins read app/page.tsx and
 * components/AuthModal.tsx, same pattern as
 * lib/authModalBehavior.test.ts.)
 *
 * Dec 11 re-test findings: fresh signup78/79 Account/onboarding
 * modals closed by themselves within seconds of sign-up with no
 * interaction (signup77 stayed open 13s — flaky); manually
 * opening/closing the modal for A/B did NOT navigate, but
 * closing the AUTO-OPENED post-sign-in modal for A/B DID
 * redirect to /school-admin.
 *
 * Required, no exceptions:
 * (1) A modal open after sign-up/sign-in stays open until the
 *     USER closes it — no timer, no level-triggered auto-close,
 *     no closing when detection/version resolution completes.
 *     The wizard and Free welcome popup wait behind it and
 *     appear after the user's close (flows preserved).
 * (2) Closing any modal NEVER navigates — the held-redirect-
 *     on-close mechanism is removed entirely. (Wave 37 Job B
 *     went further: the immediate landing + flag Wave 36 kept
 *     still redirected Teacher B on a first sign-in, so the
 *     whole landing machinery is gone and the portal is reached
 *     only by clicking its link — lib/w37-job-b.test.ts.)
 *
 * Root causes removed: the just-created-account auto-close
 * effect and the wizard-mount-hides-modal effect + render
 * derivation (both closed/hid the fresh sign-up modal), and
 * the held admin route fired on the sign-in-flow modal's close
 * transition (Wave 35 had scoped both mechanisms to that
 * session — exactly the session that failed again).
 */

import assert from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { shouldMountOnboardingWizard } from "./accountModalUx";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = readFileSync(join(HERE, "..", "app", "page.tsx"), "utf8");
const AUTH_MODAL = readFileSync(
  join(HERE, "..", "components", "AuthModal.tsx"),
  "utf8",
);

// ---------------------------------------------------------------------------
// (1) Fresh sign-up modal stays open until the user closes it
// ---------------------------------------------------------------------------

// Setup is owed (wizard gate open) and the sign-up modal is
// still open: the wizard must not mount over/instead of it.
assert.equal(
  shouldMountOnboardingWizard({ wizardGateOpen: true, authModalOpen: true }),
  false,
  "fresh sign-up: modal stays, wizard waits behind it",
);
// The user closes the modal: the wizard mounts — the onboarding
// flow is preserved, sequenced after the close.
assert.equal(
  shouldMountOnboardingWizard({ wizardGateOpen: true, authModalOpen: false }),
  true,
  "user closed the modal: wizard mounts",
);
assert.equal(
  shouldMountOnboardingWizard({ wizardGateOpen: false, authModalOpen: true }),
  false,
  "no setup owed: no wizard, modal untouched",
);

// Source pins: exactly ONE setAuthOpen(false) call in the page,
// and it is the AuthModal onClose handler. No effect, timer, or
// detection/version completion can close the modal — there is
// no other call site to do it with. (The comment mentioning the
// call is not a call: count lines that are the bare statement.)
const closeCalls = PAGE.split("\n").filter(
  (line) => line.trim() === "setAuthOpen(false);",
);
assert.equal(
  closeCalls.length,
  1,
  `app/page.tsx must contain exactly one setAuthOpen(false); (the onClose handler), found ${closeCalls.length}`,
);

// The modal's open prop is exactly authOpen — not derived from
// the wizard gate, detection, or version state.
assert.ok(
  /<AuthModal[\s\S]*?open=\{authOpen\}/.test(PAGE),
  "AuthModal open must be exactly {authOpen}",
);
assert.ok(
  !PAGE.includes("wizardMayHideAuthModal"),
  "wizardMayHideAuthModal must be gone (wizard never hides the modal)",
);
assert.ok(
  !PAGE.includes("shouldAutoCloseFreshAccountModal"),
  "shouldAutoCloseFreshAccountModal must be gone (no fresh-account auto-close)",
);
assert.ok(
  !PAGE.includes("shouldCloseAuthModalFor"),
  "page must not use the legacy shouldCloseAuthModal* auto-close helpers",
);

// The wizard renders through the user-close gate, and the Free
// welcome popup waits behind the Account modal too.
assert.ok(
  PAGE.includes("{onboardingWizardVisible && OnboardingWizard !== null && ("),
  "wizard must render only through onboardingWizardVisible",
);
assert.ok(
  /const showFreeWelcomePopup =\s*\n\s*!authOpen &&/.test(PAGE),
  "Free welcome popup must wait behind the Account modal (!authOpen)",
);

// AuthModal itself: no timer closes it (also pinned by
// lib/authModalBehavior.test.ts; repeated here so this file
// stands alone as the Wave 36 pin).
assert.ok(
  !/setTimeout\s*\([^)]*onClose/.test(AUTH_MODAL),
  "AuthModal must not schedule onClose through any timer",
);

// ---------------------------------------------------------------------------
// (2) Closing any modal never navigates
// ---------------------------------------------------------------------------

// The onClose handler only closes and clears the deep-link
// section — no router, no location, no route push of any kind.
// This is the same handler for a manual open and for the
// auto-opened post-sign-in modal: neither close can navigate.
const authModalBlock = PAGE.slice(PAGE.indexOf("<AuthModal"));
const onCloseMatch = /onClose=\{\(\) => \{([\s\S]*?)\}\}/.exec(authModalBlock);
assert.ok(onCloseMatch, "AuthModal onClose handler must exist in app/page.tsx");
const onCloseBody = onCloseMatch[1];
assert.ok(
  onCloseBody.includes("setAuthOpen(false);"),
  "onClose closes the modal",
);
assert.ok(
  !/router\.|window\.location|location\.assign|location\.href/.test(onCloseBody),
  `onClose must never navigate, body was: ${onCloseBody.trim()}`,
);

// No held route, no close-transition redirect machinery at all.
for (const gone of [
  "heldAdminRouteRef",
  "HeldAdminRoute",
  "shouldFireHeldRedirect",
  "shouldDropAdminRouteForManualModal",
  "fireOrHoldAdminRoute",
  "cancelHeldAdminRouteForManualOpen",
  "authModalOrigin",
]) {
  assert.ok(!PAGE.includes(gone), `${gone} must be removed from app/page.tsx`);
}

// Wave 37 Job B superseded the rest of this section: the
// immediate landing + sessionStorage flag pinned here still
// redirected Teacher B's FIRST sign-in on modal close, so the
// machinery is removed entirely — no flag to spend/arm, no
// land-or-drop, detection never navigates, portal by explicit
// link only. Pinned in lib/w37-job-b.test.ts; the absence pins
// below keep this file honest on its own.
for (const gone of [
  "AdminRoutePending",
  "landOrDropAdminRoute",
  "shouldMarkAdminRoutePending",
  "shouldFireAdminRedirect",
  "earlyAdminRouteForPendingSignIn",
  "onPortalNavigate",
]) {
  assert.ok(!PAGE.includes(gone), `${gone} must be removed from app/page.tsx`);
  assert.ok(
    !AUTH_MODAL.includes(gone),
    `${gone} must be removed from components/AuthModal.tsx`,
  );
}

// From inside the modal the portal is an explicit link click.
assert.ok(
  AUTH_MODAL.includes('href="/school-admin"'),
  "Teacher Portal link must remain in the Account modal",
);

console.log("w36-job-b: all assertions passed");
