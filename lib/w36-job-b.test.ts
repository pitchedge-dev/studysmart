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
 *     on-close mechanism is removed entirely. The approved
 *     teacher/admin landing only fires immediately when sign-in
 *     completed with no modal open; otherwise the portal is
 *     reached by clicking its link inside the modal.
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
import {
  shouldMarkAdminRoutePending,
  shouldMountOnboardingWizard,
} from "./accountModalUx";
import { shouldFireAdminRedirect } from "./onboarding";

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

// Manual close: opening Account by hand while signed in spends
// the once-per-sign-in landing, so a detection result landing
// after the close cannot navigate either.
assert.ok(
  /function openSignIn\(\) \{\s*\n\s*if \(user !== null\) spendAdminRoutePending\(\);/.test(
    PAGE,
  ),
  "manual Account open must spend the admin landing",
);
assert.ok(
  /function openAccountTo\(s: AccountSection\) \{\s*\n\s*spendAdminRoutePending\(\);/.test(
    PAGE,
  ),
  "nav Account open must spend the admin landing",
);

// Auto-opened post-sign-in close: a genuine sign-in completing
// while the modal is open never arms the landing flag, so
// detection finishing — before or after the user closes — has
// nothing to fire. Only a sign-in completed with no modal open
// arms it, and then it fires immediately (below).
assert.equal(
  shouldMarkAdminRoutePending({ genuineSignIn: true, authModalOpen: true }),
  false,
  "auto-opened post-sign-in modal: landing never armed, close never navigates",
);
assert.equal(
  shouldMarkAdminRoutePending({ genuineSignIn: true, authModalOpen: false }),
  true,
  "sign-in with no modal open: immediate landing may be armed",
);
assert.equal(
  shouldMarkAdminRoutePending({ genuineSignIn: false, authModalOpen: false }),
  false,
  "recovery echo: never armed",
);
assert.ok(
  PAGE.includes("shouldMarkAdminRoutePending({"),
  "auth listener must gate flag-arming on the modal being closed",
);

// Immediate landing gate: fires only with no modal open, no
// wizard up/pending, not just-created, flag pending. Every
// other decided route is dropped by the caller (flag consumed,
// nothing stored) — pinned by the landOrDrop source below.
const landBase = {
  authModalOpen: false,
  wizardOpen: false,
  justCreatedAccount: false,
  routePending: true,
};
assert.equal(
  shouldFireAdminRedirect(landBase),
  true,
  "approved teacher/admin, no modal open: lands immediately, once",
);
assert.equal(
  shouldFireAdminRedirect({ ...landBase, authModalOpen: true }),
  false,
  "modal open (manual or auto-opened): never fires, route is dropped",
);
assert.equal(
  shouldFireAdminRedirect({ ...landBase, wizardOpen: true }),
  false,
  "wizard up/pending: never fires underneath it",
);
assert.equal(
  shouldFireAdminRedirect({ ...landBase, justCreatedAccount: true }),
  false,
  "just-created account: wizard next, not the portal",
);
assert.equal(
  shouldFireAdminRedirect({ ...landBase, routePending: false }),
  false,
  "flag spent/absent: a reload or return home never bounces",
);

// landOrDropAdminRoute consumes the flag on BOTH paths and
// pushes only on the immediate-landing path — a dropped route
// leaves nothing behind for a later close to fire.
const landOrDrop = /function landOrDropAdminRoute\([\s\S]*?\n  \}/.exec(PAGE);
assert.ok(landOrDrop, "landOrDropAdminRoute must exist in app/page.tsx");
assert.ok(
  landOrDrop[0].includes(
    "consumeAdminRoutePending(window.sessionStorage, userId);",
  ),
  "land-or-drop must consume the flag either way",
);
assert.ok(
  landOrDrop[0].indexOf("consumeAdminRoutePending") <
    landOrDrop[0].indexOf("router.push(route);"),
  "flag is consumed before any push (once-per-sign-in)",
);
assert.ok(
  /if \(!landNow\) return;/.test(landOrDrop[0]),
  "a non-immediate route returns without navigating (dropped, not held)",
);

// From inside the modal the portal is an explicit link click.
assert.ok(
  AUTH_MODAL.includes('href="/school-admin"'),
  "Teacher Portal link must remain in the Account modal",
);
assert.ok(
  PAGE.includes("onPortalNavigate={spendAdminRoutePending}"),
  "portal-link click spends the landing so returning home never bounces",
);

console.log("w36-job-b: all assertions passed");
