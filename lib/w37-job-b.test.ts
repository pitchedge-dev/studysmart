/**
 * Tests for Wave 37 Job B — closing any modal NEVER navigates,
 * any account, first sign-in or later.
 *
 * Run: npx tsx lib/w37-job-b.test.ts
 * (Plain node:assert, no test runner, no network — same
 * convention as the other lib/*.test.ts files. Source pins read
 * app/page.tsx / components/AuthModal.tsx / the lib files, same
 * pattern as lib/w36-job-b.test.ts.)
 *
 * Re-test finding: Wave 36 deleted the modal auto-close and the
 * held-redirect-on-close, and kept an IMMEDIATE landing armed by
 * a sessionStorage flag when sign-in completed with no modal
 * open. Fresh sign-up modal stayed open and Admin A's close
 * stayed on /, BUT Teacher B's FIRST sign-in closing the
 * auto-opened modal with X redirected to /school-admin; a later
 * B sign-in close stayed on /. Any armed-flag + late-detection
 * race can fire after a close, so Wave 37 removes the landing
 * machinery ENTIRELY: no flag armed at sign-in, nothing peeked
 * by the wizard gate, no land-or-drop push in detection, no
 * spend-on-open/portal-click. Detection records membership
 * state only; the portal is reached solely by an explicit
 * portal-link click.
 */

import assert from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  isPendingTeacherMembership,
  pendingTeacherDisplayVersion,
  pendingTeacherWaitingMessage,
  shouldHoldVersionForMembershipCheck,
  shouldMountOnboardingWizard,
} from "./accountModalUx";

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (...parts: string[]) =>
  readFileSync(join(HERE, "..", ...parts), "utf8");
const PAGE = read("app", "page.tsx");
const AUTH_MODAL = read("components", "AuthModal.tsx");
const ACCOUNT_UX = read("lib", "accountModalUx.ts");
const ONBOARDING = read("lib", "onboarding.ts");
const SCHOOL = read("lib", "school.ts");

// ---------------------------------------------------------------------------
// The landing machinery is gone — page, modal, and lib exports
// ---------------------------------------------------------------------------

const GONE = [
  "ADMIN_ROUTE_PENDING_KEY",
  "admin-route-pending",
  "markAdminRoutePending",
  "consumeAdminRoutePending",
  "clearAdminRoutePending",
  "peekAdminRoutePending",
  "spendAdminRoutePending",
  "landOrDropAdminRoute",
  "shouldMarkAdminRoutePending",
  "shouldFireAdminRedirect",
  "earlyAdminRouteForPendingSignIn",
  "isRejectedNonStudentMembership",
  "isGenuineSignIn",
  "adminRouteTaken",
  "authOpenRef",
  "onPortalNavigate",
];
for (const gone of GONE) {
  assert.ok(!PAGE.includes(gone), `${gone} must be gone from app/page.tsx`);
  assert.ok(
    !AUTH_MODAL.includes(gone),
    `${gone} must be gone from components/AuthModal.tsx`,
  );
}
for (const gone of [
  "export function shouldMarkAdminRoutePending",
  "export function shouldFireAdminRedirect",
  "export function earlyAdminRouteForPendingSignIn",
  "export function markAdminRoutePending",
  "export function consumeAdminRoutePending",
  "export function clearAdminRoutePending",
  "export function isGenuineSignIn",
  "export const ADMIN_ROUTE_PENDING_KEY",
]) {
  assert.ok(
    !ACCOUNT_UX.includes(gone) &&
      !ONBOARDING.includes(gone) &&
      !SCHOOL.includes(gone),
    `${gone} must not be exported any more`,
  );
}

// The auth listener arms nothing: its SIGNED_IN handling is gone
// (every event only refreshes auth; SIGNED_OUT cleans up).
assert.ok(
  !PAGE.includes('event === "SIGNED_IN"'),
  "auth listener must not special-case SIGNED_IN (nothing to arm)",
);
assert.ok(
  PAGE.includes('event === "SIGNED_OUT"'),
  "sign-out cleanup must be preserved",
);

// Detection never navigates: pin the whole page's router.push
// inventory — the only pushes left are explicit user actions
// (open a guide; a verified code join in the welcome popup).
const pushes = PAGE.split("\n").filter((l) => l.includes("router.push("));
assert.equal(
  pushes.length,
  3,
  `app/page.tsx router.push inventory changed: ${pushes.join(" | ")}`,
);
assert.ok(
  pushes.some((l) => l.includes("router.push(`/guide/${id}`)")),
  "guide-open push preserved",
);
assert.ok(
  pushes.some((l) => l.includes("router.push(`/guide/${savedGuideId}?bot=1`)")),
  "guide-bot push preserved",
);
assert.ok(
  pushes.some((l) => l.includes("router.push(roleRoute(role))")),
  "explicit FreeWelcome code-join push preserved (an action, not a close)",
);
assert.ok(
  !PAGE.includes("router.push(route") &&
    !PAGE.includes('router.push("/school-admin")') &&
    !PAGE.includes("router.push('/school-admin')"),
  "no automatic portal push anywhere on the home page",
);

// Detection still records state (badge / pending / school name)
// from a portal route — it just never navigates on it.
assert.ok(
  PAGE.includes('if (api.route.startsWith("/school-admin")) {'),
  "portal-route detection branch preserved (record-only)",
);
assert.ok(
  PAGE.includes("setPendingMembership({"),
  "pending membership still recorded by detection",
);
assert.ok(
  PAGE.includes("setMembershipRole(api.role)"),
  "approved membership role still recorded (version/badge)",
);
assert.ok(
  PAGE.includes("getMySchoolMembership("),
  "early membership read preserved (record-only)",
);

// ---------------------------------------------------------------------------
// Closing never navigates — every account, first sign-in or
// later, manual or auto-opened. There is exactly one close
// handler and it only closes; with no flag armed and no landing
// in detection, no scenario below has anything that can fire
// after the close. (Structural pin: the same handler serves
// every row, and the machinery rows would need is absent.)
// ---------------------------------------------------------------------------

const closeCalls = PAGE.split("\n").filter(
  (line) => line.trim() === "setAuthOpen(false);",
);
assert.equal(
  closeCalls.length,
  1,
  "exactly one setAuthOpen(false); — the AuthModal onClose handler",
);
const authModalBlock = PAGE.slice(PAGE.indexOf("<AuthModal"));
const onCloseMatch = /onClose=\{\(\) => \{([\s\S]*?)\}\}/.exec(authModalBlock);
assert.ok(onCloseMatch, "AuthModal onClose handler must exist");
const onCloseBody = onCloseMatch[1];
assert.ok(onCloseBody.includes("setAuthOpen(false);"), "onClose closes");
assert.ok(
  !/router\.|window\.location|location\.assign|location\.href|roleRoute/.test(
    onCloseBody,
  ),
  `onClose must never navigate, body was: ${onCloseBody.trim()}`,
);

for (const account of ["approved teacher", "admin", "student"] as const) {
  for (const opening of ["manual", "auto-opened post-sign-in"] as const) {
    for (const signIn of ["first sign-in", "later sign-in"] as const) {
      // The close path is identical in every cell: onClose above
      // (close-only), no armed flag (listener pin), no detection
      // navigation (push inventory). Assert the cell's premises
      // so a regression names the failing scenario.
      assert.ok(
        !/router\.|location\./.test(onCloseBody) &&
          !PAGE.includes('event === "SIGNED_IN"') &&
          pushes.length === 3,
        `${account}, ${opening} modal, ${signIn}: closing must stay on /`,
      );
    }
  }
}

// Opening Account (manual) touches no routing state either.
for (const fn of ["openSignIn", "openSignUp", "openAccountTo"]) {
  const m = new RegExp(`function ${fn}\\([^)]*\\) \\{([\\s\\S]*?)\\n  \\}`).exec(
    PAGE,
  );
  assert.ok(m, `${fn} must exist`);
  assert.ok(
    !/router\.|location\.|sessionStorage|localStorage/.test(m[1]),
    `${fn} must not touch routing/storage, body was: ${m[1].trim()}`,
  );
}

// ---------------------------------------------------------------------------
// Portal only via explicit link click (approved teacher/admin)
// ---------------------------------------------------------------------------

for (const href of [
  'href="/school-admin"',
  'href="/school-admin/executive"',
  'href="/school-admin/tech"',
]) {
  assert.ok(AUTH_MODAL.includes(href), `portal link ${href} must remain`);
}
// The portal links carry no click handler that could spend/arm
// anything — a plain anchor navigation by explicit click.
assert.ok(
  !/href="\/school-admin[^"]*"\s*\n\s*onClick=/.test(AUTH_MODAL),
  "portal links must be plain explicit links (no onClick machinery)",
);

// ---------------------------------------------------------------------------
// Preserved: fresh sign-up modal stays open; wizard/welcome wait
// ---------------------------------------------------------------------------

assert.ok(
  /<AuthModal[\s\S]*?open=\{authOpen\}/.test(PAGE),
  "AuthModal open must be exactly {authOpen}",
);
assert.equal(
  shouldMountOnboardingWizard({ wizardGateOpen: true, authModalOpen: true }),
  false,
  "fresh sign-up: modal stays open, wizard waits behind it",
);
assert.equal(
  shouldMountOnboardingWizard({ wizardGateOpen: true, authModalOpen: false }),
  true,
  "user closes the modal: wizard mounts (flow preserved)",
);
assert.ok(
  /const showFreeWelcomePopup =\s*\n\s*!authOpen &&/.test(PAGE),
  "Free welcome popup still waits behind the Account modal",
);
assert.ok(
  !/setTimeout\s*\([^)]*onClose/.test(AUTH_MODAL),
  "AuthModal must not schedule onClose through any timer",
);

// ---------------------------------------------------------------------------
// Preserved: pending teacher waiting state + version/badge logic
// ---------------------------------------------------------------------------

assert.equal(
  isPendingTeacherMembership({
    membershipRole: "teacher",
    membershipStatus: "pending",
  }),
  true,
  "pending teacher recognised",
);
assert.equal(
  pendingTeacherDisplayVersion({
    membershipRole: "teacher",
    membershipStatus: "pending",
  }),
  "student",
  "pending teacher reads standard version, never Teacher",
);
assert.ok(
  pendingTeacherWaitingMessage("Test School").includes(
    "waiting for a School Admin to approve it",
  ),
  "pending waiting copy preserved",
);
assert.equal(
  shouldHoldVersionForMembershipCheck({
    onboardingRole: "teacher",
    approvedMembershipRole: null,
    membershipDetermined: false,
  }),
  true,
  "version held until membership check lands (no Teacher flash)",
);
assert.equal(
  shouldHoldVersionForMembershipCheck({
    onboardingRole: "teacher",
    approvedMembershipRole: "teacher",
    membershipDetermined: false,
  }),
  false,
  "approved teacher version settles at once (badge preserved)",
);

console.log("w37-job-b: all assertions passed");
