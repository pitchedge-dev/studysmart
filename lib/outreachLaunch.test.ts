/**
 * Logic tests for outreach launch prep (lib/outreachLaunch.ts),
 * Wave 43 Job U. Pure + mocked: NO email is sent, NO database is
 * touched, NO real VIP code is redeemed — the VIP section uses a
 * dedicated test code (TESTONLY-VIP30) against in-memory fixtures.
 *
 * Run: npx tsx lib/outreachLaunch.test.ts
 * (Relative imports only — the @/ alias does not resolve standalone.)
 *
 * Date facts checked with `date -d`: 2027-01-12 is a Tuesday,
 * 2027-01-15 a Friday, 2027-01-21 a Thursday; 7:30 AM EST is
 * 12:30 UTC and 7:30 AM PST is 15:30 UTC in January.
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  auditContacts,
  auditRenderedTemplates,
  clampSlotToLaunchFloor,
  customDomainFromEnv,
  dedupeDrafts,
  evaluateLaunchGates,
  followUpSlot,
  isBeforeLaunchFloor,
  isSuppressed,
  launchFloorUtc,
  ledgerHasSent,
  planEmail1Schedule,
  planLaunchSchedule,
  sendStopReason,
  slotLocalLabel,
  threadingHeaders,
  unresolvedPlaceholders,
  type AuditContact,
  type LaunchContact,
} from "./outreachLaunch";
import { DRIP_TEMPLATES, parseCampaignCsv, regionForState } from "./outreach";
import { localParts } from "./outreachSchedule";
import {
  generateRoleCodesForSchool,
  parseRoleCode,
  roleForAliasCode,
} from "./roleCodes";
import { adminCodeQrPayload } from "./adminCodes";
import {
  isPilotActive,
  normalizeVipCode,
  PILOT_MAX_TEACHERS,
} from "./school";

// --- Hard date floor -------------------------------------------------------
assert.equal(launchFloorUtc("EST").toISOString(), "2027-01-12T12:30:00.000Z");
assert.equal(launchFloorUtc("CST").toISOString(), "2027-01-12T13:30:00.000Z");
assert.equal(launchFloorUtc("MST").toISOString(), "2027-01-12T14:30:00.000Z");
assert.equal(launchFloorUtc("PST").toISOString(), "2027-01-12T15:30:00.000Z");
// December clocks, and even Jan 12 07:29 local, are before the floor.
assert.equal(isBeforeLaunchFloor(new Date("2026-12-12T17:00:00Z"), "EST"), true);
assert.equal(isBeforeLaunchFloor(new Date("2027-01-12T12:29:00Z"), "EST"), true);
assert.equal(isBeforeLaunchFloor(new Date("2027-01-12T12:30:00Z"), "EST"), false);
// EST floor instant is still before the PST floor (recipient-local).
assert.equal(isBeforeLaunchFloor(new Date("2027-01-12T12:30:00Z"), "PST"), true);
assert.equal(
  clampSlotToLaunchFloor(new Date("2026-12-20T12:30:00Z"), "PST").toISOString(),
  "2027-01-12T15:30:00.000Z"
);

// --- Gates -----------------------------------------------------------------
const allBlocked = evaluateLaunchGates({
  customDomain: null,
  ownerStarted: false,
  missingMailConfig: ["RESEND_API_KEY", "OUTREACH_FROM_EMAIL"],
});
assert.equal(allBlocked.canSend, false);
assert.equal(allBlocked.dryRun, true);
assert.deepEqual(
  allBlocked.blocking.map((g) => g.id),
  ["custom-domain", "owner-start", "sender-config"]
);
assert.ok(allBlocked.summary.includes("Custom domain"));
assert.ok(allBlocked.summary.includes("Start Campaign"));
assert.ok(allBlocked.summary.includes("RESEND_API_KEY"));

const domainOnly = evaluateLaunchGates({
  customDomain: "studysmart.example",
  ownerStarted: false,
  missingMailConfig: [],
});
assert.deepEqual(domainOnly.blocking.map((g) => g.id), ["owner-start"]);

const allPass = evaluateLaunchGates({
  customDomain: "studysmart.example",
  ownerStarted: true,
  missingMailConfig: [],
});
assert.equal(allPass.canSend, true);
assert.equal(allPass.dryRun, false);
assert.equal(allPass.blocking.length, 0);

// Custom-domain detection: vercel.app / localhost / blank never count.
assert.equal(customDomainFromEnv({}), null);
assert.equal(
  customDomainFromEnv({ NEXT_PUBLIC_SITE_URL: "https://studysmart-tau.vercel.app" }),
  null
);
assert.equal(customDomainFromEnv({ NEXT_PUBLIC_SITE_URL: "http://localhost:3000" }), null);
assert.equal(
  customDomainFromEnv({ NEXT_PUBLIC_SITE_URL: "https://www.studysmart.example/" }),
  "www.studysmart.example"
);
assert.equal(
  customDomainFromEnv({ OUTREACH_CUSTOM_DOMAIN: "studysmart.example" }),
  "studysmart.example"
);
assert.equal(
  customDomainFromEnv({ OUTREACH_CUSTOM_DOMAIN: "studysmart-tau.vercel.app" }),
  null
);

// --- Cohort planner: waves, cap, spacing, weekdays -------------------------
function makeContacts(n: number, tz: string, prefix: string): LaunchContact[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${prefix}-${i}`,
    email: `${prefix}${i}@example.org`,
    timezone: tz,
  }));
}
// 353-contact shape at real proportions (EST 227, CST 53, MST 3, PST 70).
const all = [
  ...makeContacts(70, "PST", "pst"),
  ...makeContacts(227, "EST", "est"),
  ...makeContacts(3, "MST", "mst"),
  ...makeContacts(53, "CST", "cst"),
];
const plan = planEmail1Schedule(all);
assert.equal(plan.length, 353);
// Wave order: every EST before every CST before MST before PST.
const waveOf = (tz: string) => ({ EST: 0, CST: 1, MST: 2, PST: 3 })[tz] ?? 9;
for (let i = 1; i < plan.length; i++) {
  assert.ok(waveOf(plan[i].timezone) >= waveOf(plan[i - 1].timezone));
}
// Cap: no cohort day exceeds 45; 353 contacts roll over 8 weekdays.
const perDay = new Map<number, number>();
for (const p of plan) perDay.set(p.cohortDay, (perDay.get(p.cohortDay) ?? 0) + 1);
assert.equal(perDay.size, 8);
for (const count of perDay.values()) assert.ok(count <= 45 && count >= 1);
assert.equal(perDay.get(0), 45);
// First slot: Tue Jan 12 7:30 EST; spacing 4 minutes within the wave.
assert.equal(plan[0].slot.toISOString(), "2027-01-12T12:30:00.000Z");
assert.equal(plan[1].slot.getTime() - plan[0].slot.getTime(), 4 * 60 * 1000);
assert.equal(plan[44].slot.getTime() - plan[0].slot.getTime(), 44 * 4 * 60 * 1000);
// Cohort 1 starts Wed Jan 13; cohort 3 is Fri Jan 15, cohort 4 rolls
// past the weekend to Mon Jan 18.
assert.equal(slotLocalLabel(plan[45].slot, "EST").startsWith("2027-01-13 07:30"), true);
assert.equal(slotLocalLabel(plan[135].slot, "EST").startsWith("2027-01-15 07:30"), true);
assert.equal(slotLocalLabel(plan[180].slot, "EST").startsWith("2027-01-18"), true);
// No slot before its recipient-local floor, none on a weekend.
for (const p of plan) {
  assert.equal(isBeforeLaunchFloor(p.slot, p.timezone), false);
  const iana: Record<string, string> = { EST: "America/New_York", CST: "America/Chicago", MST: "America/Denver", PST: "America/Los_Angeles" };
  const wd = localParts(p.slot, iana[p.timezone] ?? "America/New_York").weekday;
  assert.ok(wd !== 0 && wd !== 6, `weekend slot ${p.slot.toISOString()}`);
}
// Cap clamps into the owner's 40-50 band; pacing into 3-5.
const capped = planEmail1Schedule(makeContacts(120, "EST", "x"), { dailyCap: 500, pacingMinutes: 60 });
assert.equal(new Set(capped.map((p) => p.cohortDay)).size, 3); // 50/day
assert.equal(capped[1].slot.getTime() - capped[0].slot.getTime(), 5 * 60 * 1000);

// --- Day-4 / Day-9 cohort dates --------------------------------------------
const jan12Est = launchFloorUtc("EST");
assert.equal(followUpSlot(jan12Est, 2, "EST").toISOString(), "2027-01-15T12:30:00.000Z"); // Fri
assert.equal(followUpSlot(jan12Est, 3, "EST").toISOString(), "2027-01-21T12:30:00.000Z"); // Thu
// Weekend roll: Thu Jan 14 cohort -> Day-4 lands Sun Jan 17 -> Mon Jan 18.
const jan14Est = new Date("2027-01-14T12:30:00.000Z");
assert.equal(followUpSlot(jan14Est, 2, "EST").toISOString(), "2027-01-18T12:30:00.000Z");
// Full plan carries all three steps per contact.
const full = planLaunchSchedule(makeContacts(2, "PST", "y"));
assert.equal(full.length, 6);
assert.equal(full.filter((p) => p.step === 1).length, 2);
assert.equal(full.filter((p) => p.step === 2)[0].slot.toISOString(), "2027-01-15T15:30:00.000Z");

// --- Auto-stop / suppression / idempotency ---------------------------------
const base = {
  campaignStatus: "email1_sent" as const,
  dripStep: 1,
  email: "a@example.org",
  suppressions: [],
  step: 2 as const,
  ledger: [],
};
assert.equal(sendStopReason(base), null);
assert.equal(
  sendStopReason({ ...base, campaignStatus: "replied", repliedAt: "2027-01-13T00:00:00Z" }),
  "auto-stop"
);
assert.equal(
  sendStopReason({ ...base, campaignStatus: "pilot_activated", pilotActivatedAt: "2027-01-13T00:00:00Z" }),
  "auto-stop"
);
assert.equal(sendStopReason({ ...base, campaignStatus: "bounced" }), "auto-stop");
assert.equal(sendStopReason({ ...base, campaignStatus: "unsubscribed" }), "auto-stop");
assert.equal(sendStopReason({ ...base, doNotContact: true }), "do-not-contact");
assert.equal(
  sendStopReason({ ...base, suppressions: [{ email: "A@Example.org", reason: "bounce" }] }),
  "suppressed"
);
assert.equal(
  sendStopReason({ ...base, suppressions: [{ email: "a@example.org", reason: "unsubscribe" }] }),
  "suppressed"
);
assert.equal(isSuppressed("b@example.org", [{ email: "a@example.org", reason: "bounce" }]), false);
// Ledger: a 'sent' row blocks resend; 'failed'/'queued' do not.
const ledger = [
  { email: "a@example.org", step: 2 as const, status: "sent" as const, messageId: "m1" },
  { email: "a@example.org", step: 3 as const, status: "failed" as const },
];
assert.equal(ledgerHasSent(ledger, "A@example.org", 2), true);
assert.equal(ledgerHasSent(ledger, "a@example.org", 3), false);
assert.equal(sendStopReason({ ...base, ledger }), "already-sent");
const deduped = dedupeDrafts(
  [
    { email: "a@example.org", step: 2 as const },
    { email: "a@example.org", step: 2 as const },
    { email: "a@example.org", step: 3 as const },
    { email: "b@example.org", step: 2 as const },
  ],
  ledger
);
assert.deepEqual(
  deduped.map((d) => `${d.email}#${d.step}`),
  ["a@example.org#3", "b@example.org#2"]
);

// --- Threading --------------------------------------------------------------
assert.deepEqual(threadingHeaders(1, "msg-1"), {});
assert.deepEqual(threadingHeaders(2, "msg-1"), { inReplyTo: "msg-1", references: "msg-1" });
assert.deepEqual(threadingHeaders(3, "msg-1"), { inReplyTo: "msg-1", references: "msg-1" });
assert.deepEqual(threadingHeaders(2, null), {});
assert.deepEqual(threadingHeaders(2, "  "), {});

// --- Contact audit + placeholder audit (fixture subset) ---------------------
const fixture: AuditContact[] = [
  {
    schoolName: "Example School",
    contactName: "Ada Lovelace",
    firstName: "Ada",
    role: "Director of Technology",
    email: "ada@example.org",
    timezone: "EST",
    region: "Northeast",
    vipCode: "EXAMPLE-VIP30",
    sourceUrl: "https://example.org/directory",
  },
  {
    schoolName: "Example School",
    contactName: "Grace Hopper",
    firstName: "Grace",
    role: "Head of Upper School",
    email: "grace@example.org",
    timezone: "EST",
    region: "Northeast",
    vipCode: "EXAMPLE-VIP30", // shared per school: by design
    sourceUrl: "https://example.org/directory",
  },
  {
    schoolName: "Other School",
    contactName: "Alan Turing",
    firstName: "Alan",
    role: "Music Chair",
    email: "alan@other.org",
    timezone: "PST",
    region: "",
    vipCode: "OTHER-VIP30",
    sourceUrl: "https://other.org/staff",
  },
];
const audit = auditContacts(fixture, ["Example School", "Other School", "Missing School"]);
assert.equal(audit.contacts, 3);
assert.equal(audit.schoolsCovered, 2);
assert.deepEqual(audit.contactlessSchools, ["Missing School"]);
assert.equal(audit.distinctVipCodes, 2);
assert.deepEqual(audit.vipCodesAcrossSchools, []);
assert.deepEqual(audit.duplicateEmails, []);
assert.equal(audit.riversPresent, false);
assert.equal(audit.blankRegion, 1);
assert.equal(audit.timezoneCounts.EST, 2);
// Cross-school VIP sharing and duplicates are caught.
const dirty = auditContacts(
  [...fixture, { ...fixture[2], email: "ada@example.org", vipCode: "EXAMPLE-VIP30" }],
  []
);
assert.deepEqual(dirty.duplicateEmails, ["ada@example.org"]);
assert.deepEqual(dirty.vipCodesAcrossSchools, ["EXAMPLE-VIP30"]);

const renderAudit = auditRenderedTemplates(fixture, DRIP_TEMPLATES, {
  partnerLink: "https://studysmart.example/schools-partner",
  demoVideoUrl: "https://studysmart.example/walkthrough.mp4",
});
assert.equal(renderAudit.rendersChecked, 9);
assert.equal(renderAudit.rendersWithPlaceholders, 0);
assert.deepEqual(renderAudit.placeholderTags, []);
assert.equal(renderAudit.rendersWithBlankRequired, 0);
// Blank video URL is reported, never silently rendered into a send.
const blankVideo = auditRenderedTemplates(fixture, DRIP_TEMPLATES, {
  partnerLink: "https://studysmart.example/schools-partner",
  demoVideoUrl: "",
});
assert.equal(blankVideo.rendersWithBlankRequired, 6); // steps 1-2 name the video
assert.deepEqual(unresolvedPlaceholders("Hi {{FirstName}} {{Bogus}}"), [
  "{{FirstName}}",
  "{{Bogus}}",
]);

// --- Import path: campaign CSV parse (code-level counts) -------------------
const csv = [
  "school_name,city,state,contact_name,first_name,role,email,timezone,region,vip_code,campaign_status,source_url",
  "Example School,Boston,MA,Ada Lovelace,Ada,Director of Technology,ada@example.org,EST,Northeast,EXAMPLE-VIP30,Ready (Waiting for Email Template),https://example.org/directory",
  "Capital School,Washington,DC,Grace Hopper,Grace,Head of School,grace@capital.org,EST,,CAPITAL-VIP30,Ready (Waiting for Email Template),https://capital.org/staff",
  "Mile High School,Denver,CO,Alan Turing,Alan,Music Chair,alan@milehigh.org,MST,,MILEHIGH-VIP30,Ready (Waiting for Email Template),https://milehigh.org/staff",
  "Example School,Boston,MA,Ada Again,Ada,Director,ada@example.org,EST,Northeast,EXAMPLE-VIP30,queued,https://example.org/directory",
].join("\n");
const parsed = parseCampaignCsv(csv);
assert.equal(parsed.rows.length, 3); // duplicate email refused
assert.equal(parsed.errors.length, 1);
assert.equal(parsed.rows[0].campaign_status, "ready_template");
// Blank regions derive from state (DC/MD/CO fix — 18 real CSV rows).
assert.equal(parsed.rows[1].region, "South/Southwest");
assert.equal(parsed.rows[2].region, "West Coast");
assert.equal(regionForState("MD"), "South/Southwest");
assert.equal(regionForState("DC"), "South/Southwest");
assert.equal(regionForState("CO"), "West Coast");
assert.equal(regionForState("MA"), "Massachusetts");

// --- VIP logic (dedicated test code, mocked store — nothing redeemed) ------
const TEST_VIP = "TESTONLY-VIP30";
assert.equal(normalizeVipCode(" testonly-vip30 "), TEST_VIP);
assert.equal(normalizeVipCode("not-a-code"), null);
// Mocked pilot store: unlock only for an unredeemed known code, the
// 30-day clock runs from redemption, second redemption is refused.
type MockPilot = { code: string; redeemedAt: string | null; teachers: number };
function mockRedeem(store: MockPilot, raw: string, now: Date): string {
  const code = normalizeVipCode(raw);
  if (!code || code !== store.code) return "not-recognised";
  if (store.redeemedAt) return "already-redeemed";
  store.redeemedAt = now.toISOString();
  return "pilot-active";
}
const mock: MockPilot = { code: TEST_VIP, redeemedAt: null, teachers: 0 };
assert.equal(mockRedeem(mock, "WRONG-VIP30", new Date("2027-01-20T12:00:00Z")), "not-recognised");
assert.equal(mockRedeem(mock, TEST_VIP, new Date("2027-01-20T12:00:00Z")), "pilot-active");
assert.equal(mockRedeem(mock, TEST_VIP, new Date("2027-01-21T12:00:00Z")), "already-redeemed");
assert.equal(isPilotActive(mock.redeemedAt, new Date("2027-02-18T12:00:00Z")), true);
assert.equal(isPilotActive(mock.redeemedAt, new Date("2027-02-20T12:00:00Z")), false);
// 5-teacher cap.
assert.equal(PILOT_MAX_TEACHERS, 5);
function mockApproveTeacher(store: MockPilot): boolean {
  if (store.teachers >= PILOT_MAX_TEACHERS) return false;
  store.teachers++;
  return true;
}
for (let i = 0; i < 5; i++) assert.equal(mockApproveTeacher(mock), true);
assert.equal(mockApproveTeacher(mock), false);
assert.equal(mock.teachers, 5);

// --- Role codes STU/TCH/ADM/TECH + QR payload -------------------------------
const roleCodes = generateRoleCodesForSchool("TESTONLY");
assert.equal(new Set(Object.values(roleCodes)).size, 4);
assert.equal(parseRoleCode(roleCodes.student)?.role, "student");
assert.equal(parseRoleCode(roleCodes.teacher)?.role, "teacher");
assert.equal(parseRoleCode(roleCodes.administration)?.role, "administration");
assert.equal(parseRoleCode(roleCodes.tech_department)?.role, "tech_department");
assert.ok(roleCodes.student.includes("-STUDENT-"));
assert.ok(roleCodes.teacher.includes("-TEACHER-"));
assert.ok(roleCodes.administration.includes("-ADMIN-"));
assert.ok(roleCodes.tech_department.includes("-TECH-"));
// Alias prefixes name the role (stored-row verification is server-side).
assert.equal(roleForAliasCode("STU-TESTONLY-4821"), "student");
assert.equal(roleForAliasCode("TCH-TESTONLY-4821"), "teacher");
assert.equal(roleForAliasCode("ADM-TESTONLY-4821"), "administration");
assert.equal(roleForAliasCode("TECH-TESTONLY-4821"), "tech_department");
// QR payload for a role code is the code itself (admin codes page
// renders it with the qrcode package; classroom codes get join URLs).
for (const code of Object.values(roleCodes)) {
  assert.equal(
    adminCodeQrPayload("https://studysmart.example", { kind: "role", code }),
    code
  );
}

// --- Templates verbatim: code defaults == migrations 0033 + 0036 -----------
// The owner-supplied Email 1/2/3 are locked word-for-word; the repo
// defaults and the seeded outreach_templates rows must never drift.
function sqlLiterals(file: string): string[] {
  const sql = readFileSync(join(process.cwd(), file), "utf8")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  const literals: string[] = [];
  let i = 0;
  while (i < sql.length) {
    if (sql[i] !== "'") { i++; continue; }
    let value = "";
    i++;
    while (i < sql.length) {
      if (sql[i] === "'") {
        if (sql[i + 1] === "'") { value += "'"; i += 2; continue; }
        i++;
        break;
      }
      value += sql[i];
      i++;
    }
    literals.push(value);
  }
  return literals;
}
// Wave 47: founder directive adds ONLY the 4-code block to each
// email; stripping those lines must reproduce 0033/0036 verbatim.
const stripCodeBlock = (body: string) => body.split("\n").filter((l) =>
  !l.startsWith("Your school's 4 role codes") &&
  !/^Your School's (Administration|Tech Department|Teacher|Student) Code:/.test(l))
  .join("\n").replace(/\n{3,}/g, "\n\n");
for (const t of DRIP_TEMPLATES)
  assert.ok(t.body.includes("{{StudentCode}}") &&
            t.body.includes("{{TeacherCode}}"));
const step1Literals = sqlLiterals("supabase/migrations/0033_outreach_step1_template.sql");
assert.deepEqual(step1Literals,
  [DRIP_TEMPLATES[0].subject, stripCodeBlock(DRIP_TEMPLATES[0].body)]);
const step23Literals = sqlLiterals("supabase/migrations/0036_outreach_templates_steps_2_3.sql");
assert.deepEqual(step23Literals, [
  DRIP_TEMPLATES[1].subject,
  stripCodeBlock(DRIP_TEMPLATES[1].body),
  DRIP_TEMPLATES[2].subject,
  stripCodeBlock(DRIP_TEMPLATES[2].body),
]);

console.log("lib/outreachLaunch.test.ts: all assertions passed");
