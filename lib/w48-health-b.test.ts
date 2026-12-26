/**
 * Wave 48 Part B tests — founder preview, outreach validator,
 * pilot sandbox (Day 25/30/reset), stress simulation, route
 * crawler, watchdog summary.
 * Run: npx tsx lib/w48-health-b.test.ts
 * (Plain node:assert, no network: crawler fetch and the Supabase
 * client are injected fakes.)
 */
import assert from "node:assert";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  FOUNDER_PREVIEW_COOKIE,
  FOUNDER_PREVIEW_STATES,
  isFounderPreviewState,
  parsePreviewCookie,
  previewBadgeLabel,
  routeForPreviewState,
} from "./founderPreview";
import {
  buildSampleOutreachEmail,
  isValidPilotCode,
  unreplacedPlaceholders,
  validateOutreachEmail,
} from "./outreachValidator";
import {
  buildPilotImpactReport,
  checkSandboxSet,
  isTestSchoolRow,
  planSandboxAction,
  runSandboxDay25,
  runSandboxMutation,
  summarizePilotUsage,
} from "./healthSandbox";
import {
  CRAWLER_ROUTES,
  CRAWLER_VIEWPORTS,
  crawlRoutes,
  htmlSanityProblems,
  normalizeCrawlerBaseUrl,
  runStressSimulation,
  watchdogSummary,
  type CrawlerFetch,
} from "./healthStress";
import {
  generatePilotSet,
  maxRedemptionsFor,
  pilotGate,
  type AccessCodeRow,
} from "./masterAccessCodes";

let seed = 1234;
const rng = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

async function main() {
  // -----------------------------------------------------------------
  // Founder preview states
  // -----------------------------------------------------------------
  assert.equal(FOUNDER_PREVIEW_STATES.length, 7);
  assert.deepEqual(
    FOUNDER_PREVIEW_STATES.map((s) => [s.id, s.route]),
    [
      ["free", "/study-hub"],
      ["scholar", "/study-hub"],
      ["family-child", "/study-hub"],
      ["parent", "/parent-portal"],
      ["teacher", "/teacher"],
      ["admin", "/school-admin"],
      ["tech", "/tech-portal"],
    ],
  );
  assert.ok(FOUNDER_PREVIEW_COOKIE.length > 0);
  assert.equal(routeForPreviewState("tech"), "/tech-portal");
  assert.equal(parsePreviewCookie("teacher"), "teacher");
  assert.equal(parsePreviewCookie("superadmin"), null);
  assert.equal(parsePreviewCookie(""), null);
  assert.equal(parsePreviewCookie(null), null);
  assert.equal(isFounderPreviewState("parent"), true);
  assert.equal(isFounderPreviewState(42), false);
  assert.equal(previewBadgeLabel("admin"), "PREVIEW · Admin");
  assert.equal(previewBadgeLabel(null), null);

  // -----------------------------------------------------------------
  // Outreach validator
  // -----------------------------------------------------------------
  const codes = generatePilotSet("Meadowbrook School", rng);
  // Wave 73: the email carries ONE school code, never the 4 role codes.
  const schoolCode = "SCHOOL-MEADOWBROOK-K7QX2M9P";
  const goodBody = "Your school code: " + schoolCode;
  assert.equal(
    validateOutreachEmail({ subject: "Hi Meadowbrook", body: goodBody, codes, schoolCode }).ok,
    true,
  );
  // RoleCodes naming is accepted too (for the leak check).
  assert.equal(
    validateOutreachEmail({
      subject: "Hi",
      body: goodBody,
      codes: { student: codes.stu, teacher: codes.tch, admin: codes.adm, tech: codes.tech },
      schoolCode,
    }).ok,
    true,
  );
  // Old format (4 role codes in the email) is blocked as a leak.
  assert.equal(
    validateOutreachEmail({
      subject: "Hi",
      body: goodBody + "\nYour School's Student Code: " + codes.stu,
      codes, schoolCode,
    }).ok,
    false,
  );
  // Unreplaced placeholders block.
  const placeholder = validateOutreachEmail({
    subject: "For {{SchoolName}}",
    body: goodBody + "\nCode: {{StudentCode}}",
    codes, schoolCode,
  });
  assert.equal(placeholder.ok, false);
  assert.ok(placeholder.problems.some((p) => p.includes("{{SchoolName}}")));
  assert.ok(placeholder.problems.some((p) => p.includes("{{StudentCode}}")));
  assert.deepEqual(unreplacedPlaceholders("{{A}} x {{B}} {{A}}"), ["{{A}}", "{{B}}"]);
  // Missing / malformed school code blocks.
  assert.equal(
    validateOutreachEmail({ subject: "Hi", body: goodBody, codes }).ok,
    false,
  );
  assert.equal(
    validateOutreachEmail({ subject: "Hi", body: goodBody, codes, schoolCode: "MEADOWBROOK-VIP30" }).ok,
    false,
  );
  assert.equal(isValidPilotCode("student", codes.stu), true);
  assert.equal(isValidPilotCode("student", codes.tch), false); // wrong role prefix
  assert.equal(isValidPilotCode("student", "STU-MEADOWBROOK-AB10"), false); // 1/0 not in suffix alphabet
  assert.equal(isValidPilotCode("tech", codes.tech.toLowerCase()), false);
  assert.equal(isValidPilotCode("admin", "ADM-MEADOWBROOK-ABC"), false); // suffix too short
  const absent = validateOutreachEmail({
    subject: "Hi",
    body: "No codes here.",
    codes, schoolCode,
  });
  assert.equal(absent.ok, false);
  assert.ok(absent.problems.some((p) => p.includes("does not appear")));
  // A stale code-shaped token in the body blocks.
  const stale = validateOutreachEmail({
    subject: "Hi",
    body: goodBody + "\nOld code: STU-OLDSCHOOL-AB23",
    codes, schoolCode,
  });
  assert.equal(stale.ok, false);
  assert.ok(stale.problems.some((p) => p.includes("STU-OLDSCHOOL-AB23")));
  // Another school's school code in the body blocks.
  assert.equal(
    validateOutreachEmail({
      subject: "Hi",
      body: goodBody + "\nSCHOOL-OTHER-Q2M9PK7X",
      codes, schoolCode,
    }).ok,
    false,
  );

  // Sample Email 1: labelled, real format, passes the same gate.
  const sample = buildSampleOutreachEmail(rng);
  assert.equal(sample.sample, true);
  assert.match(sample.subject, /SAMPLE/);
  assert.match(sample.body, /SAMPLE EMAIL/);
  assert.equal(sample.validation.ok, true, sample.validation.problems.join("; "));
  assert.ok(!/\{\{[^{}]+\}\}/.test(sample.subject + sample.body));
  assert.match(sample.codes.stu, /^STU-SAMPLE-[A-Z2-9]{4}$/);
  assert.ok(sample.body.includes(sample.schoolCode), "one school code in sample");
  for (const code of [sample.codes.stu, sample.codes.tch, sample.codes.adm, sample.codes.tech]) {
    assert.ok(!sample.body.includes(code), "no role code leak in sample");
  }

  // -----------------------------------------------------------------
  // Sandbox: test-set identification + planning (pure)
  // -----------------------------------------------------------------
  assert.equal(isTestSchoolRow({ school_name: "Test School", metadata: {} }), true);
  assert.equal(isTestSchoolRow({ school_name: "TEST — Meadowbrook", metadata: {} }), true);
  assert.equal(isTestSchoolRow({ school_name: "Latest School", metadata: {} }), false);
  assert.equal(isTestSchoolRow({ school_name: "Meadowbrook", metadata: { test: true } }), true);
  assert.equal(isTestSchoolRow({ school_name: "Meadowbrook", metadata: {} }), false);
  assert.equal(isTestSchoolRow({ school_name: null, metadata: {} }), false);

  const mkRows = (schoolName: string, metadata: Record<string, unknown> = {}): AccessCodeRow[] => {
    const set = generatePilotSet(schoolName, rng);
    return (["stu", "tch", "adm", "tech"] as const).map((type, i) => ({
      id: `${schoolName}-${type}`,
      code: set[type],
      type,
      set_id: `set-${schoolName}`,
      school_id: null,
      school_name: schoolName,
      outreach_school_id: null,
      status: "active" as const,
      activated_at: null,
      expires_at: null,
      max_redemptions: maxRedemptionsFor(type),
      metadata,
      created_at: "2026-12-12T00:00:00Z",
      linked_count: i,
    }));
  };

  const testRows = mkRows("Test School");
  assert.equal(checkSandboxSet(testRows).ok, true);
  const realRows = mkRows("Meadowbrook School");
  const realCheck = checkSandboxSet(realRows);
  assert.equal(realCheck.ok, false);
  assert.ok(realCheck.problems.some((p) => p.includes("not a test school")));
  assert.equal(checkSandboxSet(testRows.slice(0, 3)).ok, false); // missing a code
  const paidRows = mkRows("Test School").map((r) => ({ ...r, status: "paid" as const }));
  assert.equal(checkSandboxSet(paidRows).ok, false);

  const now = new Date("2026-12-12T18:00:00Z");
  const day30Plan = planSandboxAction(testRows, "day30", now);
  assert.equal(day30Plan.ok, true);
  assert.equal(day30Plan.updates.length, 4);
  assert.deepEqual(day30Plan.updates[0].patch, {
    status: "expired",
    expires_at: now.toISOString(),
  });
  const resetPlan = planSandboxAction(testRows, "reset", now);
  assert.deepEqual(resetPlan.updates[0].patch, {
    status: "active",
    activated_at: null,
    expires_at: null,
  });
  assert.equal(planSandboxAction(testRows, "day25", now).updates.length, 0);
  const refusedPlan = planSandboxAction(realRows, "day30", now);
  assert.equal(refusedPlan.ok, false);
  assert.equal(refusedPlan.updates.length, 0);

  // Impact report: honest zeros, then real counts reflected.
  const zeroUsage = summarizePilotUsage(testRows, [], now);
  assert.equal(zeroUsage.totalLinked, 0);
  const zeroReport = buildPilotImpactReport({ usage: zeroUsage, now, simulated: true });
  assert.match(zeroReport.subject, /\[Sandbox\].*Day 25 impact report/);
  assert.match(zeroReport.body, /Student accounts linked: 0/);
  assert.match(zeroReport.body, /zeros above are the real recorded numbers/);
  assert.match(zeroReport.body, /clock hasn't started yet/);

  const activatedRows = testRows.map((r) => ({
    ...r,
    activated_at: "2026-11-17T18:00:00Z",
    expires_at: "2026-12-17T18:00:00Z",
  }));
  const usage = summarizePilotUsage(
    activatedRows,
    [
      { code_id: activatedRows[0].id },
      { code_id: activatedRows[0].id },
      { code_id: activatedRows[1].id },
    ],
    now,
  );
  assert.equal(usage.linkedByType.stu, 2);
  assert.equal(usage.linkedByType.tch, 1);
  assert.equal(usage.totalLinked, 3);
  assert.equal(usage.daysRemaining, 5);
  const report = buildPilotImpactReport({ usage, now });
  assert.match(report.body, /Total accounts linked: 3/);
  assert.match(report.body, /5 days remaining/);
  assert.match(report.body, /\$299\/month/);

  // -----------------------------------------------------------------
  // Sandbox: server helpers against a fake service-role client
  // -----------------------------------------------------------------
  type FakeTables = {
    access_codes: Record<string, unknown>[];
    code_redemptions: Record<string, unknown>[];
  };
  const fakeClient = (tables: FakeTables, missingTable = false): SupabaseClient => {
    const run = (table: string, op: string, patch: Record<string, unknown> | null,
      filters: { col: string; kind: string; value: unknown }[]) => {
      if (missingTable) {
        return { data: null, error: { message: `relation "public.${table}" does not exist` } };
      }
      const rows = (tables as Record<string, Record<string, unknown>[]>)[table] ?? [];
      const match = (row: Record<string, unknown>) =>
        filters.every((f) => {
          if (f.kind === "in") return (f.value as unknown[]).includes(row[f.col]);
          if (f.kind === "eq") return row[f.col] === f.value;
          if (f.kind === "ilike") {
            return String(row[f.col] ?? "").toLowerCase() ===
              String(f.value).toLowerCase();
          }
          return true;
        });
      if (op === "update") {
        for (const row of rows) if (match(row)) Object.assign(row, patch);
        return { data: null, error: null };
      }
      return { data: rows.filter(match).map((r) => ({ ...r })), error: null };
    };
    const from = (table: string) => {
      let op = "select";
      let patch: Record<string, unknown> | null = null;
      const filters: { col: string; kind: string; value: unknown }[] = [];
      const query = {
        select: () => query,
        update: (p: Record<string, unknown>) => { op = "update"; patch = p; return query; },
        in: (col: string, value: unknown[]) => { filters.push({ col, kind: "in", value }); return query; },
        eq: (col: string, value: unknown) => { filters.push({ col, kind: "eq", value }); return query; },
        ilike: (col: string, value: string) => { filters.push({ col, kind: "ilike", value }); return query; },
        then: (resolve: (v: unknown) => void) =>
          resolve(run(table, op, patch, filters)),
      };
      return query;
    };
    return { from } as unknown as SupabaseClient;
  };

  const tables: FakeTables = {
    access_codes: testRows.map((r) => ({ ...r })) as unknown as Record<string, unknown>[],
    code_redemptions: [
      { id: "r1", code_id: testRows[0].id, role: "student", linked_at: "2026-12-01T00:00:00Z" },
      { id: "r2", code_id: testRows[1].id, role: "teacher", linked_at: "2026-12-01T00:00:00Z" },
    ],
  };
  const sb = fakeClient(tables);

  // Day 25 auto-discovers the single test set and reports real counts.
  const day25 = await runSandboxDay25(sb, {}, now);
  assert.equal(day25.ok, true, day25.error);
  assert.equal(day25.usage?.totalLinked, 2);
  assert.match(day25.report?.body ?? "", /Total accounts linked: 2/);

  // Day 30 expires all 4 and the gate blocks; reset restores.
  const day30 = await runSandboxMutation(sb, "day30", {}, now);
  assert.equal(day30.ok, true, day30.error);
  assert.equal(day30.lockVerified, true);
  assert.equal(day30.verification?.length, 4);
  assert.ok(day30.verification?.every((v) => v.gateBlocked && v.expired));
  assert.ok(day30.verification?.[0].headline?.includes("$299/mo"));
  for (const row of tables.access_codes) {
    assert.equal(row.status, "expired");
    assert.equal(
      pilotGate(row as unknown as AccessCodeRow, now).blocked,
      true,
    );
  }
  const reset = await runSandboxMutation(sb, "reset", {}, now);
  assert.equal(reset.ok, true, reset.error);
  assert.equal(reset.lockVerified, true);
  assert.ok(reset.verification?.every((v) => !v.gateBlocked && !v.expired));
  for (const row of tables.access_codes) {
    assert.equal(row.status, "active");
    assert.equal(row.activated_at, null);
    assert.equal(row.expires_at, null);
  }

  // A real school is refused before any write.
  const realTables: FakeTables = {
    access_codes: realRows.map((r) => ({ ...r })) as unknown as Record<string, unknown>[],
    code_redemptions: [],
  };
  const refused = await runSandboxMutation(
    fakeClient(realTables), "day30", { schoolName: "Meadowbrook School" }, now,
  );
  assert.equal(refused.ok, false);
  assert.equal(refused.httpStatus, 403);
  assert.ok(realTables.access_codes.every((r) => r.status === "active"));

  // Missing table / missing client = honest not-connected.
  const missing = await runSandboxDay25(fakeClient(tables, true), {}, now);
  assert.equal(missing.ok, false);
  assert.equal(missing.notConnected, true);
  const noClient = await runSandboxMutation(null, "day30", {}, now);
  assert.equal(noClient.notConnected, true);

  // -----------------------------------------------------------------
  // Stress simulation
  // -----------------------------------------------------------------
  const stress = await runStressSimulation({ students: 30 });
  assert.equal(stress.ok, true, stress.failures.join("; "));
  assert.equal(stress.joined, 30);
  assert.equal(stress.failed, 0);
  assert.equal(stress.totalAnswersRecorded, 30 * stress.questionsPerStudent);
  assert.equal(stress.droppedDuplicateAnswers, 30 * stress.questionsPerStudent);
  assert.equal(stress.allAnsweredEachQuestion, true);
  assert.equal(stress.leaderboardSize, 30);
  assert.ok(stress.latencyMs.max >= stress.latencyMs.p95);
  assert.match(stress.label, /In-process/);
  assert.match(stress.label, /No accounts created/);

  // -----------------------------------------------------------------
  // Crawler (injected fetch)
  // -----------------------------------------------------------------
  assert.equal(CRAWLER_ROUTES.length, 14);
  assert.equal(CRAWLER_VIEWPORTS.length, 4);
  assert.equal(normalizeCrawlerBaseUrl("https://example.com/"), "https://example.com");
  assert.equal(normalizeCrawlerBaseUrl("ftp://example.com"), null);
  assert.equal(normalizeCrawlerBaseUrl("not a url"), null);
  assert.deepEqual(
    htmlSanityProblems(
      "<!doctype html><html>" + "StudySMART ".repeat(60) + "</html>",
    ),
    [],
  );
  assert.ok(htmlSanityProblems("<html>hi</html>").length >= 2);

  const seenAgents: string[] = [];
  const fakeFetch: CrawlerFetch = async (url, init) => {
    seenAgents.push(init.headers["User-Agent"]);
    if (url.endsWith("/tasks")) {
      return { status: 404, text: async () => "<html>not found</html>" };
    }
    if (url.endsWith("/admin/health")) {
      return {
        status: 200,
        text: async () =>
          "<!doctype html><html><title>StudySMART</title>" +
          "x".repeat(600) + "</html>",
      };
    }
    return {
      status: 200,
      text: async () =>
        "<!doctype html><html><title>StudySMART</title>" +
        "y".repeat(600) + "</html>",
    };
  };
  const crawl = await crawlRoutes({
    baseUrl: "https://studysmart-tau.vercel.app",
    fetchFn: fakeFetch,
  });
  assert.equal(crawl.total, 14 * 4);
  assert.equal(crawl.failed, 4); // /tasks × 4 viewports
  assert.equal(crawl.passed, 13 * 4);
  assert.equal(crawl.ok, false);
  assert.equal(new Set(seenAgents).size, 4);
  assert.ok(crawl.checks.every((c) => c.url.startsWith("https://studysmart-tau.vercel.app/")));
  assert.match(crawl.label, /No clicking/);

  const networkDown = await crawlRoutes({
    baseUrl: "https://studysmart-tau.vercel.app",
    routes: ["/"],
    viewports: [CRAWLER_VIEWPORTS[0]],
    fetchFn: async () => { throw new Error("ECONNREFUSED"); },
  });
  assert.equal(networkDown.failed, 1);
  assert.match(networkDown.checks[0].problems[0], /ECONNREFUSED/);

  // -----------------------------------------------------------------
  // Watchdog summary
  // -----------------------------------------------------------------
  const watchdog = watchdogSummary({
    chains: [
      { serviceId: "guide-generation", tier: "easy", depth: 5, distinctProviders: 4, models: [] },
      { serviceId: "guide-generation", tier: "complex", depth: 5, distinctProviders: 4, models: [] },
      { serviceId: "music", tier: "complex", depth: 4, distinctProviders: 3, models: [] },
    ],
    targetDepth: 5,
    cooledDownServices: 1,
  });
  assert.equal(watchdog.aiFallback.services, 2);
  assert.equal(watchdog.aiFallback.tiers, 3);
  assert.equal(watchdog.aiFallback.minDepth, 4);
  assert.equal(watchdog.aiFallback.maxDepth, 5);
  assert.deepEqual(watchdog.aiFallback.tiersBelowTarget, [
    { serviceId: "music", tier: "complex", depth: 4 },
  ]);
  assert.equal(watchdog.aiFallback.cacheFinalNet, true);
  assert.equal(watchdog.aiFallback.breaker.failureThreshold, 3);
  assert.equal(watchdog.aiFallback.breaker.cooledDownServices, 1);
  assert.equal(watchdog.autosave.debounceMs, 400);
  assert.equal(watchdog.autosave.wifiGraceMs, 5000);

  console.log("w48-health-b: all assertions passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
