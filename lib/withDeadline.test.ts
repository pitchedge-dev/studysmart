/**
 * Tests for withDeadline (lib/withDeadline.ts), the race the
 * /school-admin load (Wave 25 Job C) relies on.
 * Run: npx tsx lib/withDeadline.test.ts
 * (Plain node:assert, no network — same convention as the other
 * lib/*.test.ts files.)
 *
 * The Dec 9 re-test hung /school-admin on "Loading your school…"
 * for ~50s: a hung query never settled, so the page never
 * rendered. The rewritten load races every lookup against a
 * deadline — a hung query resolves to its fallback instead of
 * hanging the page — and a timed-out lookup is recorded as timed
 * out (never mistaken for "no school" / "no membership"). These
 * tests pin the race semantics the load depends on: the fast
 * value wins, the fallback wins past the deadline, and the late
 * value is dropped rather than awaited.
 */
import assert from "node:assert";
import { withDeadline } from "./withDeadline";

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

async function main() {
  // A fast promise resolves with its own value, not the fallback.
  assert.equal(
    await withDeadline(Promise.resolve("school"), 1000, "fallback"),
    "school"
  );

  // A hung promise resolves with the fallback once the deadline
  // passes — the caller never waits past the deadline.
  const started = Date.now();
  const result = await withDeadline(
    new Promise<string>(() => {
      // Never settles — the hung-query case.
    }),
    50,
    "fallback"
  );
  assert.equal(result, "fallback");
  const elapsed = Date.now() - started;
  assert.ok(
    elapsed < 1000,
    `the deadline must fire promptly (took ${elapsed}ms)`
  );

  // The late value is dropped, never awaited: a promise that
  // settles AFTER the deadline still yields the fallback.
  let lateValue: string | null = null;
  const slow = sleep(80).then(() => {
    lateValue = "late school";
    return lateValue;
  });
  assert.equal(await withDeadline(slow, 20, "fallback"), "fallback");
  await sleep(120);
  assert.equal(
    lateValue,
    "late school",
    "the underlying promise still runs detached — its late value is just not waited on"
  );

  // A rejected promise propagates as a rejection (the load's
  // .catch turns that into its fallback) — the deadline does not
  // swallow errors into the fallback silently.
  await assert.rejects(
    withDeadline(Promise.reject(new Error("boom")), 1000, "fallback"),
    /boom/
  );

  // Zero deadline: the fallback wins immediately.
  assert.equal(
    await withDeadline(sleep(50).then(() => "value"), 0, "fallback"),
    "fallback"
  );

  console.log("withDeadline.test: OK");
}

void main();
