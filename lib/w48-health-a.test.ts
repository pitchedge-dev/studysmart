/**
 * Tests for Wave 48 Part A — lib/healthSuite.ts (pure validators)
 * + lib/healthSuiteServer.ts (the 8-check diagnostic runner).
 * Run: npx tsx lib/w48-health-a.test.ts (plain node:assert).
 *
 * The full-suite run below clears the Stripe/Supabase env vars for
 * its duration (restored after), so the honest NOT-CONNECTED paths
 * are what get asserted here — a test environment must never need
 * live keys, and NOT-CONNECTED must never read as PASS.
 */
import assert from "node:assert";
import {
  DIAGNOSTIC_BUDGET_MS,
  HEALTH_ACTIONS,
  HEALTH_CHECKS,
  HEALTH_PART_B_ACTIONS,
  diagnosticWithinBudget,
  formatLatency,
  isHealthAction,
  isHealthCheckId,
  isHealthStatus,
  overallStatus,
  summarizeChecks,
  validateDiagnosticReport,
  validateHealthCheckResult,
  type HealthCheckResult,
} from "./healthSuite";
import {
  HEALTH_CHECK_TIMEOUTS_MS,
  getWatchdogStatus,
  runDiagnosticCheck,
  runFullDiagnostic,
} from "./healthSuiteServer";

// --- Catalog: exactly the 8 checks, in order ---
assert.deepStrictEqual(
  HEALTH_CHECKS.map((c) => c.id),
  [
    "auth-plan",
    "guide-engine",
    "arena",
    "calculator",
    "music-video",
    "stripe",
    "codes",
    "realtime",
  ]
);
for (const check of HEALTH_CHECKS) {
  assert.ok(check.title.trim() !== "", `${check.id} has a title`);
  assert.ok(check.description.trim() !== "", `${check.id} describes itself`);
  assert.ok(
    HEALTH_CHECK_TIMEOUTS_MS[check.id] > 0,
    `${check.id} has a per-check timeout`
  );
}
// Parallel suite: even the slowest single timeout fits the budget.
assert.ok(
  Math.max(...Object.values(HEALTH_CHECK_TIMEOUTS_MS)) < DIAGNOSTIC_BUDGET_MS,
  "slowest per-check timeout is inside the 15s suite budget"
);

// --- Status / id / action guards ---
assert.ok(isHealthStatus("PASS"));
assert.ok(isHealthStatus("FAIL"));
assert.ok(isHealthStatus("NOT-CONNECTED"));
assert.ok(!isHealthStatus("pass"), "statuses are exact, never fuzzy");
assert.ok(!isHealthStatus("OK"));
assert.ok(isHealthCheckId("stripe"));
assert.ok(!isHealthCheckId("payments"));
assert.ok(isHealthAction("diagnostic"));
for (const action of [
  "stress",
  "crawler",
  "sample-email",
  "sandbox-day25",
  "sandbox-day30",
  "sandbox-reset",
]) {
  assert.ok(isHealthAction(action), `${action} is a known action`);
  assert.ok(
    (HEALTH_PART_B_ACTIONS as readonly string[]).includes(action),
    `${action} is a Part B action`
  );
}
assert.ok(!isHealthAction("delete-everything"));
assert.strictEqual(HEALTH_ACTIONS.length, 7);

// --- Summary / overall / budget / latency formatting ---
const fake = (status: HealthCheckResult["status"]): HealthCheckResult => ({
  id: "arena",
  title: "Battle Arena",
  status,
  latencyMs: 1,
  detail: "fixture",
  subchecks: [],
});
assert.deepStrictEqual(
  summarizeChecks([fake("PASS"), fake("FAIL"), fake("NOT-CONNECTED"), fake("PASS")]),
  { pass: 2, fail: 1, notConnected: 1, total: 4 }
);
assert.strictEqual(overallStatus([fake("PASS"), fake("PASS")]), "PASS");
assert.strictEqual(
  overallStatus([fake("PASS"), fake("NOT-CONNECTED")]),
  "NOT-CONNECTED",
  "not-connected is never upgraded to a pass"
);
assert.strictEqual(
  overallStatus([fake("NOT-CONNECTED"), fake("FAIL")]),
  "FAIL",
  "a failure outranks not-connected"
);
assert.ok(diagnosticWithinBudget({ totalMs: 14_999 }));
assert.ok(!diagnosticWithinBudget({ totalMs: 15_000 }));
assert.ok(!diagnosticWithinBudget({ totalMs: Number.NaN }));
assert.strictEqual(formatLatency(12.4), "12 ms");
assert.strictEqual(formatLatency(1250), "1.25 s");
assert.strictEqual(formatLatency(-1), "—");

// --- Validators reject lying/malformed payloads ---
assert.strictEqual(validateHealthCheckResult(null), null);
assert.strictEqual(
  validateHealthCheckResult({ ...fake("PASS"), status: "OK" }),
  null
);
assert.strictEqual(
  validateHealthCheckResult({ ...fake("PASS"), latencyMs: -5 }),
  null
);
assert.strictEqual(
  validateHealthCheckResult({
    ...fake("PASS"),
    subchecks: [{ name: "x", ok: "yes", detail: "d" }],
  }),
  null,
  "sub-check ok must be true/false/null"
);
assert.ok(
  validateHealthCheckResult({
    ...fake("NOT-CONNECTED"),
    subchecks: [{ name: "x", ok: null, detail: "not connected" }],
  }),
  "ok=null sub-checks are valid (could not run)"
);
assert.strictEqual(validateDiagnosticReport({}), null);
assert.strictEqual(
  validateDiagnosticReport({
    ranAt: new Date().toISOString(),
    totalMs: 10,
    checks: [fake("PASS")],
    summary: { pass: 1, fail: 0, notConnected: 0, total: 1 },
  }),
  null,
  "a partial report (not all 8 checks) is rejected"
);

async function main() {
  // Clear external-system env so Stripe/Realtime honestly report
  // NOT-CONNECTED here. Restored in finally, whatever happens.
  const cleared = [
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
  ] as const;
  const saved = new Map<string, string | undefined>(
    cleared.map((k) => [k, process.env[k]])
  );
  for (const key of cleared) delete process.env[key];
  try {
    const report = await runFullDiagnostic();

    // Shape: all 8, in catalog order, validator-clean, in budget.
    assert.strictEqual(report.checks.length, 8);
    assert.deepStrictEqual(
      report.checks.map((c) => c.id),
      HEALTH_CHECKS.map((c) => c.id)
    );
    assert.ok(
      validateDiagnosticReport(JSON.parse(JSON.stringify(report))),
      "the real report survives JSON round-trip validation"
    );
    assert.ok(
      diagnosticWithinBudget(report),
      `suite finished in ${report.totalMs} ms (< ${DIAGNOSTIC_BUDGET_MS} ms budget)`
    );
    assert.deepStrictEqual(report.summary, summarizeChecks(report.checks));

    const byId = new Map(report.checks.map((c) => [c.id, c]));
    for (const check of report.checks) {
      assert.ok(check.latencyMs >= 0, `${check.id} reports a real latency`);
      assert.ok(check.detail.trim() !== "", `${check.id} explains itself`);
      assert.ok(check.subchecks.length > 0, `${check.id} ran sub-checks`);
    }

    // The six self-contained checks pass on the real libs/files.
    for (const id of [
      "auth-plan",
      "guide-engine",
      "arena",
      "calculator",
      "music-video",
      "codes",
    ] as const) {
      const check = byId.get(id);
      assert.strictEqual(
        check?.status,
        "PASS",
        `${id} passes (detail: ${check?.detail}; failures: ${check?.subchecks
          .filter((s) => s.ok === false)
          .map((s) => `${s.name}: ${s.detail}`)
          .join(" | ")})`
      );
      assert.ok(
        check.subchecks.every((s) => s.ok === true),
        `${id} sub-checks all ran and passed`
      );
    }

    // Stripe + Realtime: not connected here, and never PASS.
    const stripe = byId.get("stripe");
    assert.strictEqual(stripe?.status, "NOT-CONNECTED");
    assert.match(stripe?.detail ?? "", /NOT CONNECTED|not connected/i);
    assert.ok(
      stripe?.subchecks.some((s) => s.ok === null),
      "stripe records the pieces that could not run"
    );
    assert.ok(
      stripe?.subchecks.some(
        (s) => s.ok === true && /idempotency|exactly once/i.test(s.name + s.detail)
      ),
      "the webhook-handler idempotency unit still ran without keys"
    );
    const realtime = byId.get("realtime");
    assert.strictEqual(realtime?.status, "NOT-CONNECTED");
    assert.ok(
      realtime?.subchecks.some((s) => s.ok === null),
      "realtime records the round-trip that could not run"
    );
    assert.ok(
      realtime?.subchecks.some(
        (s) => s.ok === true && /locksFromSettings/.test(s.name)
      ),
      "Study Mode locks were still unit-checked"
    );
    assert.strictEqual(report.summary.pass, 6);
    assert.strictEqual(report.summary.fail, 0);
    assert.strictEqual(report.summary.notConnected, 2);
    assert.strictEqual(overallStatus(report.checks), "NOT-CONNECTED");

    // Honest labelling spot-checks in the details themselves.
    assert.match(byId.get("guide-engine")?.detail ?? "", /unit-level/i);
    assert.match(byId.get("guide-engine")?.detail ?? "", /no AI generation/i);
    assert.ok(
      byId
        .get("codes")
        ?.subchecks.some((s) => /both spellings are real/i.test(s.detail)),
      "SCH- vs SCHOLAR- is noted honestly"
    );
    assert.ok(
      byId
        .get("codes")
        ?.subchecks.some((s) => /CLS- is not a redeem prefix/i.test(s.detail)),
      "CLS- honesty note is present"
    );
    assert.ok(
      byId
        .get("arena")
        ?.subchecks.some((s) => /never capped at 5/i.test(s.name)),
      "arena never-capped-at-5 is asserted"
    );

    // Single-check runner agrees with the suite.
    const single = await runDiagnosticCheck("calculator");
    assert.strictEqual(single.status, "PASS");
    assert.strictEqual(single.id, "calculator");

    // A live-mode-looking key must NOT trigger a live round-trip:
    // the check refuses and stays NOT-CONNECTED. (No network: the
    // refusal happens before any Stripe call.)
    process.env.STRIPE_SECRET_KEY = "sk_live_health_check_refusal_probe";
    try {
      const liveRefused = await runDiagnosticCheck("stripe");
      assert.strictEqual(liveRefused.status, "NOT-CONNECTED");
      assert.match(liveRefused.detail, /refuses|never creates live/i);
    } finally {
      delete process.env.STRIPE_SECRET_KEY;
    }

    // Watchdog: real chain depth + behaviourally measured debounce.
    const watchdog = await getWatchdogStatus();
    assert.strictEqual(
      watchdog.aiFallbackChainDepth,
      5,
      "lib/ai/router FALLBACK_CHAIN_DEPTH is 5 (primary + 4 backups)"
    );
    assert.strictEqual(
      watchdog.autosaveDebounceMs,
      400,
      "autosave store schedules its default save at 400 ms"
    );
    assert.strictEqual(watchdog.autosaveWifiGraceMs, 5000);
    assert.strictEqual(watchdog.autosaveProbe.pendingAfterSchedule, true);
    assert.strictEqual(watchdog.autosaveProbe.flushedToStorage, true);
    assert.deepStrictEqual(watchdog.autosaveProbe.restoredAnswers, {
      q1: "probe",
    });

    console.log(
      `w48-health-a: all assertions passed (suite ${report.totalMs} ms: ` +
        `${report.summary.pass} PASS, ${report.summary.fail} FAIL, ` +
        `${report.summary.notConnected} NOT-CONNECTED)`
    );
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
