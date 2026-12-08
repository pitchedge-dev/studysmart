/**
 * Regression pin for the Wave 15.1 AuthModal crash (Dec 8 2026):
 * clicking "Sign in" / "Make an account" crashed the whole app with
 * Next.js's "Application error: a client-side exception has occurred"
 * from EVERY entry point, while the home page itself loaded fine.
 *
 * ROOT CAUSE: a Rules-of-Hooks violation. The pending-Scholar-code
 * `useEffect` (Wave 14 Job 1) sat BELOW the component's early
 * return `if (!open) return null;`, so the component ran 30 hooks
 * while the modal was closed and 31 while it was open. React throws
 * "Rendered more hooks than during the previous render" on exactly
 * that transition — i.e. the instant the modal opens. The Google
 * sign-in button (Wave 15) was the prime suspect and is innocent:
 * it degrades to a disabled "not connected yet" state and never
 * throws when the provider is unconfigured (pinned below).
 *
 * This test pins the invariant structurally, because no unit test
 * can open a modal in a browser here: every hook call in
 * components/AuthModal.tsx must sit above the early return, so the
 * hook order is identical whether the modal is open or closed.
 * If this test fails, move the offending hook above the return —
 * never silence the test.
 *
 * Run: npx tsx --test lib/authModalHooks.test.ts
 * (Plain node:assert, no network, no browser.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = readFileSync(
  join(process.cwd(), "components", "AuthModal.tsx"),
  "utf8"
);
const lines = source.split("\n");

// The one conditional early return in the component body.
const earlyReturnIndex = lines.findIndex((l) =>
  l.includes("if (!open) return null;")
);
assert.ok(
  earlyReturnIndex > 0,
  "AuthModal must keep its `if (!open) return null;` early return"
);

// Top-level hook calls: exactly two spaces of indent, inside the
// component body (nested handlers never call hooks). Any of these
// AFTER the early return changes the hook count when the modal
// opens — the Wave 15.1 crash.
const HOOK_CALL =
  /^  (useState|useEffect|useRef|useMemo|useCallback|useContext|useReducer|useLayoutEffect|useImperativeHandle|useDeferredValue|useTransition|useId|useSyncExternalStore)\(/;
const hookLines = lines
  .map((line, i) => ({ line, i }))
  .filter(({ line }) => HOOK_CALL.test(line));
assert.ok(
  hookLines.length > 0,
  "expected to find hook calls in AuthModal.tsx"
);
for (const { line, i } of hookLines) {
  assert.ok(
    i < earlyReturnIndex,
    `hook call on line ${i + 1} sits BELOW the \`if (!open) return null;\` early return (line ${earlyReturnIndex + 1}) — ` +
      `opening the modal changes the hook count and crashes the app: ${line.trim()}`
  );
}

// The Google button (Wave 15 Job 1) must never throw when the
// provider is unconfigured: it renders disabled with an honest
// "not connected yet" label, gated on the env flag — never a live
// sign-in attempt. Pin the wiring, not a browser render.
assert.ok(
  source.includes('isOAuthProviderEnabled("google")'),
  "the Google button must be gated on isOAuthProviderEnabled(\"google\")"
);
assert.ok(
  source.includes("Continue with Google — not connected yet"),
  "the Google button must show the honest disabled label when unconfigured"
);
assert.ok(
  source.includes("disabled={!googleEnabled || busy || oauthBusy !== null}"),
  "the Google button must be disabled while its provider flag is off"
);
assert.ok(
  source.includes(
    "Google sign-in needs to be connected in Supabase first"
  ),
  "the modal must explain that Google sign-in is not connected yet"
);
