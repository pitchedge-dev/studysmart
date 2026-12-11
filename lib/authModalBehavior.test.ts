/**
 * Tests pinning the Account modal's close behaviour (Wave 19 Job C):
 * the modal must stay open after sign-in / sign-up until the user
 * closes it — no timer, no auth-state listener, no re-render may
 * dismiss it mid-interaction.
 *
 * The Dec 8 re-test found the modal auto-closing seconds after
 * sign-up/sign-in: the sign-in success path ran
 * `window.setTimeout(onClose, 900)`, so a returning user who had
 * just signed in to look at their account watched it vanish. The
 * fix removed the timer. Wave 36 Job B removed every remaining
 * auto-close / redirect-on-close path in app/page.tsx (fresh
 * signup78/79 still self-closed; closing the auto-opened
 * post-sign-in modal still redirected A/B): the wizard and the
 * Free welcome popup now wait behind the modal and mount only
 * after the user closes it, and closing never navigates. See
 * lib/w36-job-b.test.ts for those pins.
 *
 * This is a static source scan (same pattern as
 * lib/ai/routeWiring.test.ts): the close behaviour lives in the
 * component, which has no test renderer, so the test reads the
 * source and pins the exact lines that must and must not exist.
 * If a future change re-adds a timer, this test fails before it
 * can ship.
 *
 * Run: npx tsx --test lib/authModalBehavior.test.ts
 * (Plain node:assert, no network — it reads one component file.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(
  join(HERE, "..", "components", "AuthModal.tsx"),
  "utf8",
);

// No timer may ever close the modal: no setTimeout / setInterval
// calling onClose, in any form.
assert.ok(
  !/setTimeout\s*\(\s*onClose/.test(SOURCE),
  "AuthModal must not auto-close on a timer (setTimeout(onClose, …))",
);
assert.ok(
  !/setInterval\s*\(\s*onClose/.test(SOURCE),
  "AuthModal must not auto-close on an interval",
);
// A timer that closes through an alias is the same bug.
assert.ok(
  !/setTimeout\s*\([^)]*onClose/.test(SOURCE),
  "AuthModal must not schedule onClose through any timer",
);

// The sign-in success path still notifies the parent (the page
// re-reads auth, the wizard gate re-evaluates) — the fix removed
// only the close, not the refresh.
assert.ok(
  /onAuthChanged\(\);/.test(SOURCE),
  "AuthModal must still call onAuthChanged() after sign-in/sign-up",
);

// Explicit closes stay: the X button, the backdrop tap, and Sign
// out all close the modal on purpose.
assert.ok(
  /onClick=\{onClose\}/.test(SOURCE),
  "AuthModal must keep its explicit close controls (X / backdrop)",
);
assert.ok(
  /async function handleSignOut\(\)[\s\S]*?onClose\(\);/.test(SOURCE),
  "Sign out must still close the modal explicitly",
);

console.log("authModalBehavior.test.ts: all assertions passed");
