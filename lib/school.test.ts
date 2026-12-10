/**
 * Logic tests for lib/school.ts + lib/schoolSchedule.ts.
 * Run: npx tsc lib/school.test.ts --outDir /tmp/school-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/school-test/school.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  ADMIN_ROUTE_PENDING_KEY,
  canAccessSchoolAdmin,
  canAccessTeacherPortal,
  clearAdminRoutePending,
  consumeAdminRoutePending,
  detectSchoolAccess,
  displayNameWhileLoading,
  emailDomain,
  foundingSlotsRemaining,
  formatUsd,
  hasSchoolPermission,
  isFoundingSlotAvailable,
  isGenuineSignIn,
  isPilotActive,
  markAdminRoutePending,
  matchSchoolForDomain,
  normalizeVipCode,
  parseVipCode,
  pilotDaysRemaining,
  pilotExpiryDate,
  resolveStudentDisplayName,
  schoolCodePrefix,
  schoolInvoiceSplit,
  truncateUserId,
  vipCodeForSchool,
  type AdminRoutePendingStorage,
  type RegisteredSchool,
} from "./school";
import {
  detectScheduleFormat,
  normaliseTime,
  parseSchedule,
  parseScheduleCsv,
  parseScheduleIcs,
} from "./schoolSchedule";

let passed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.error(`FAIL - ${name}\n  ${(e as Error).message}`); process.exitCode = 1; }
}

const MENLO: RegisteredSchool = { id: "s1", name: "Menlo School", domain: "menloschool.org" };
const DALTON: RegisteredSchool = { id: "s2", name: "The Dalton School", domain: "dalton.org" };
const SCHOOLS = [MENLO, DALTON];

check("emailDomain extracts + lowercases", () => {
  assert.strictEqual(emailDomain("Student@MenloSchool.org"), "menloschool.org");
  assert.strictEqual(emailDomain("no-at-sign"), null);
  assert.strictEqual(emailDomain(""), null);
  assert.strictEqual(emailDomain(null), null);
});

check("registered domain routes student to school-student", () => {
  const r = detectSchoolAccess("kid@menloschool.org", SCHOOLS);
  assert.strictEqual(r.matched, true);
  assert.strictEqual(r.route, "school-student");
  assert.strictEqual(r.school?.name, "Menlo School");
});

check("teacher membership routes to /school-admin", () => {
  const r = detectSchoolAccess("t@dalton.org", SCHOOLS, "teacher");
  assert.strictEqual(r.route, "/school-admin");
  assert.strictEqual(r.role, "teacher");
});

check("school_admin membership routes to /school-admin", () => {
  const r = detectSchoolAccess("admin@dalton.org", SCHOOLS, "school_admin");
  assert.strictEqual(r.route, "/school-admin");
});

/** In-memory Storage stand-in for the admin-route flag tests. */
class MemoryStorage implements AdminRoutePendingStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

check("admin-route flag: redirect once per sign-in, never on reload", () => {
  const storage = new MemoryStorage();
  // No sign-in yet: nothing pending, no redirect.
  assert.strictEqual(consumeAdminRoutePending(storage, "u1"), false);
  // Sign-in marks it; the first detection consumes it and redirects.
  markAdminRoutePending(storage, "u1");
  assert.strictEqual(storage.getItem(ADMIN_ROUTE_PENDING_KEY), "u1");
  assert.strictEqual(consumeAdminRoutePending(storage, "u1"), true);
  // Reload / return to the Hub: the flag is gone, no redirect.
  assert.strictEqual(consumeAdminRoutePending(storage, "u1"), false);
  assert.strictEqual(consumeAdminRoutePending(storage, "u1"), false);
  // A genuinely new sign-in sets it again — once per sign-in.
  markAdminRoutePending(storage, "u1");
  assert.strictEqual(consumeAdminRoutePending(storage, "u1"), true);
  assert.strictEqual(consumeAdminRoutePending(storage, "u1"), false);
});

check("admin-route flag: a flag for another user never redirects", () => {
  const storage = new MemoryStorage();
  markAdminRoutePending(storage, "admin-1");
  assert.strictEqual(consumeAdminRoutePending(storage, "student-9"), false);
  // The stale flag was cleared, so the admin is not bounced later either.
  assert.strictEqual(storage.getItem(ADMIN_ROUTE_PENDING_KEY), null);
  assert.strictEqual(consumeAdminRoutePending(storage, "admin-1"), false);
});

// Wave 12 Fix 3: the listener must tell a genuine sign-in apart
// from the SIGNED_IN echo auth-js emits when it recovers a stored
// session on init. knownUserId is what INITIAL_SESSION already
// reported (undefined = not seen yet).
check("isGenuineSignIn: recovery echo is not a sign-in", () => {
  // INITIAL_SESSION not seen yet — the event can only be the init
  // echo, even for a user id.
  assert.strictEqual(isGenuineSignIn("u1", undefined), false);
  // Same user INITIAL_SESSION already reported — a duplicate echo.
  assert.strictEqual(isGenuineSignIn("u1", "u1"), false);
  // No session known (signed out) — a genuine sign-in.
  assert.strictEqual(isGenuineSignIn("u1", null), true);
  // A different user than the one known — a genuine sign-in
  // (user switch).
  assert.strictEqual(isGenuineSignIn("u2", "u1"), true);
});

check("clearAdminRoutePending: sign-out drops the flag", () => {
  const storage = new MemoryStorage();
  markAdminRoutePending(storage, "u1");
  clearAdminRoutePending(storage);
  assert.strictEqual(storage.getItem(ADMIN_ROUTE_PENDING_KEY), null);
  assert.strictEqual(consumeAdminRoutePending(storage, "u1"), false);
  // Clearing an already-empty flag is a no-op, never a throw.
  clearAdminRoutePending(storage);
});

check("unregistered domain falls back to standard", () => {
  const r = detectSchoolAccess("kid@gmail.com", SCHOOLS);
  assert.strictEqual(r.matched, false);
  assert.strictEqual(r.route, "standard");
});

// Multi-domain matching (Dec 5, migration 0022): primary domain,
// extra domains, unknown domain, and the collision tiebreak.
const RIVERS: RegisteredSchool = { id: "s3", name: "Rivers School", domain: "rivers.org" };
const OWNERS = [
  { school: MENLO, domains: ["menloschool.org", "menlo-students.org"] },
  { school: DALTON, domains: ["dalton.org"] },
  { school: RIVERS, domains: ["rivers.org", "riversstudents.org"] },
];

check("matchSchoolForDomain: primary domain matches", () => {
  assert.strictEqual(matchSchoolForDomain("menloschool.org", OWNERS)?.id, "s1");
  assert.strictEqual(matchSchoolForDomain("DALTON.ORG", OWNERS)?.id, "s2");
});

check("matchSchoolForDomain: extra domain matches its school", () => {
  assert.strictEqual(matchSchoolForDomain("menlo-students.org", OWNERS)?.id, "s1");
  assert.strictEqual(matchSchoolForDomain("riversstudents.org", OWNERS)?.id, "s3");
});

check("matchSchoolForDomain: unknown domain returns null", () => {
  assert.strictEqual(matchSchoolForDomain("gmail.com", OWNERS), null);
  assert.strictEqual(matchSchoolForDomain(null, OWNERS), null);
  assert.strictEqual(matchSchoolForDomain("", OWNERS), null);
});

check("matchSchoolForDomain: two schools never collide on one domain", () => {
  // A domain listed as extra for one school while primary for
  // another resolves to its PRIMARY owner, deterministically.
  const colliding = [
    { school: MENLO, domains: ["menloschool.org", "shared.org"] },
    { school: DALTON, domains: ["dalton.org", "shared.org"] },
    { school: RIVERS, domains: ["rivers.org"] },
  ];
  // Primary owner wins when the domain is primary for one school
  // and only extra for another.
  const primaryWins = [
    { school: RIVERS, domains: ["rivers.org", "shared.org"] },
    { school: MENLO, domains: ["menloschool.org", "shared.org"] },
  ];
  assert.strictEqual(matchSchoolForDomain("shared.org", colliding)?.id, "s1");
  assert.strictEqual(matchSchoolForDomain("shared.org", primaryWins)?.id, "s3");
});

check("role permissions: admin can approve teachers, teacher cannot", () => {
  assert.strictEqual(hasSchoolPermission("school_admin", "approveTeachers"), true);
  assert.strictEqual(hasSchoolPermission("teacher", "approveTeachers"), false);
  assert.strictEqual(hasSchoolPermission("teacher", "createTasks"), true);
  assert.strictEqual(hasSchoolPermission("teacher", "viewStudentTracker"), true);
  assert.strictEqual(hasSchoolPermission("student", "viewStudentTracker"), false);
  assert.strictEqual(hasSchoolPermission(null, "createTasks"), false);
});

check("canAccessSchoolAdmin", () => {
  assert.strictEqual(canAccessSchoolAdmin("school_admin"), true);
  assert.strictEqual(canAccessSchoolAdmin("teacher"), true);
  assert.strictEqual(canAccessSchoolAdmin("student"), false);
});

// Wave 30 Job C — the Educator Portal gate: a student membership
// must never see /school-admin (the page used to render it for any
// approved role). Tech keeps its existing access; unknown fails closed.
check("canAccessTeacherPortal denies students, allows staff", () => {
  assert.strictEqual(canAccessTeacherPortal("school_admin"), true);
  assert.strictEqual(canAccessTeacherPortal("teacher"), true);
  assert.strictEqual(canAccessTeacherPortal("tech_department"), true);
  assert.strictEqual(canAccessTeacherPortal("student"), false);
  assert.strictEqual(canAccessTeacherPortal(null), false);
  assert.strictEqual(canAccessTeacherPortal(undefined), false);
});

check("VIP code derives from real school name", () => {
  assert.strictEqual(vipCodeForSchool("Menlo School", "menloschool.org"), "MENLO-VIP30");
  assert.strictEqual(vipCodeForSchool("The Dalton School", "dalton.org"), "DALTON-VIP30");
  assert.strictEqual(schoolCodePrefix("Rivers School", "rivers.org"), "RIVERS");
});

check("parseVipCode validates format", () => {
  assert.strictEqual(parseVipCode("MENLO-VIP30"), "MENLO");
  assert.strictEqual(parseVipCode("menlo-vip30"), "MENLO");
  assert.strictEqual(parseVipCode("MENLO-VIP60"), null);
  assert.strictEqual(parseVipCode("not-a-code"), null);
  assert.strictEqual(normalizeVipCode("menlo-vip30"), "MENLO-VIP30");
  assert.strictEqual(normalizeVipCode("  MENLO-VIP30 "), "MENLO-VIP30");
  assert.strictEqual(normalizeVipCode("bogus"), null);
});

check("pilot countdown starts on redemption day", () => {
  const redeemed = "2026-12-01T10:00:00.000Z";
  assert.strictEqual(pilotDaysRemaining(redeemed, new Date("2026-12-01T10:00:00.000Z")), 30);
  assert.strictEqual(pilotDaysRemaining(redeemed, new Date("2026-12-16T10:00:00.000Z")), 15);
  assert.strictEqual(pilotDaysRemaining(redeemed, new Date("2026-12-31T10:00:00.000Z")), 0);
  assert.strictEqual(pilotDaysRemaining(redeemed, new Date("2027-01-05T00:00:00.000Z")), 0);
  assert.strictEqual(isPilotActive(redeemed, new Date("2026-12-30T00:00:00.000Z")), true);
  assert.strictEqual(isPilotActive(redeemed, new Date("2026-12-31T10:00:00.000Z")), false);
  assert.strictEqual(isPilotActive(null), false);
  const expiry = pilotExpiryDate(redeemed);
  assert.strictEqual(expiry?.toISOString().slice(0, 10), "2026-12-31");
});

check("founding slots", () => {
  assert.strictEqual(foundingSlotsRemaining(0), 10);
  assert.strictEqual(foundingSlotsRemaining(9), 1);
  assert.strictEqual(foundingSlotsRemaining(10), 0);
  assert.strictEqual(foundingSlotsRemaining(12), 0);
  assert.strictEqual(isFoundingSlotAvailable(9), true);
  assert.strictEqual(isFoundingSlotAvailable(10), false);
});

check("invoice split balances to $299", () => {
  const s = schoolInvoiceSplit();
  assert.strictEqual(s.academicsUsd, 149.5);
  assert.strictEqual(s.performingArtsUsd, 149.5);
  assert.strictEqual(s.totalUsd, 299);
  assert.strictEqual(s.balanced, true);
  assert.strictEqual(formatUsd(149.5), "$149.50");
});

check("normaliseTime handles 12h + 24h", () => {
  assert.strictEqual(normaliseTime("9:05 AM"), "09:05");
  assert.strictEqual(normaliseTime("1:30pm"), "13:30");
  assert.strictEqual(normaliseTime("12:00 AM"), "00:00");
  assert.strictEqual(normaliseTime("12:00 PM"), "12:00");
  assert.strictEqual(normaliseTime("14:45"), "14:45");
  assert.strictEqual(normaliseTime(""), "");
  assert.strictEqual(normaliseTime("whenever"), "");
});

check("CSV schedule parses periods, reports bad rows", () => {
  const csv = [
    "period,class,start,end,room,teacher,days",
    "1,Algebra II,9:05 AM,9:50 AM,Room 204,Ms. Chen,Mon,Wed,Fri",
    "2,Biology,10:00 AM,10:45 AM,Lab 3,Mr. Patel,Tue,Thu",
    ",,10:00 AM,10:45 AM,,,",
  ].join("\n");
  const r = parseScheduleCsv(csv);
  assert.strictEqual(r.periods.length, 2);
  assert.strictEqual(r.periods[0].className, "Algebra II");
  assert.strictEqual(r.periods[0].startTime, "09:05");
  assert.strictEqual(r.periods[0].endTime, "09:50");
  assert.strictEqual(r.periods[0].room, "Room 204");
  assert.strictEqual(r.periods[1].teacher, "Mr. Patel");
  assert.strictEqual(r.errors.length, 1);
});

// REGRESSION (live test 2026-12-05): the site's own placeholder
// example pastes the days list UNQUOTED ("Mon,Wed,Fri"), so the
// row has more cells than the header. The overflow cells are the
// rest of the days list — they used to be silently dropped, so an
// imported period kept only "Mon".
check("CSV schedule keeps an unquoted multi-day list", () => {
  const csv = [
    "period,class,start,end,room,teacher,days",
    "1,Algebra II,9:05 AM,9:50 AM,Room 204,Ms. Chen,Mon,Wed,Fri",
    "2,Biology,10:00 AM,10:45 AM,Lab 3,Mr. Patel,Tue,Thu",
  ].join("\n");
  const r = parseScheduleCsv(csv);
  assert.strictEqual(r.periods.length, 2);
  assert.strictEqual(r.periods[0].days, "Mon,Wed,Fri");
  assert.strictEqual(r.periods[1].days, "Tue,Thu");
  assert.strictEqual(r.errors.length, 0);
});

check("displayNameWhileLoading shows a placeholder until names load", () => {
  const id = "7b460c10-aaaa-bbbb-cccc-0123456789ab";
  const profiles = new Map([
    ["u1", { displayName: "Ada Lovelace", username: "ada" }],
    ["u2", { displayName: null, username: "grace" }],
  ]);
  // A resolved name shows even while other names are still loading.
  assert.strictEqual(displayNameWhileLoading("u1", profiles, false), "Ada Lovelace");
  assert.strictEqual(displayNameWhileLoading("u2", profiles, false), "grace");
  // No profile yet + still loading -> placeholder, NEVER a raw id fragment.
  assert.strictEqual(displayNameWhileLoading(id, profiles, false), "Loading…");
  assert.strictEqual(displayNameWhileLoading(id, new Map(), false), "Loading…");
  // Loading finished with no profile -> truncated id is the fallback.
  assert.strictEqual(displayNameWhileLoading(id, profiles, true), truncateUserId(id));
  assert.strictEqual(displayNameWhileLoading(id, new Map(), true), "7b460c10…");
  // The old resolver still falls back to the truncated id (its
  // callers only use it after the lookup finishes).
  assert.strictEqual(resolveStudentDisplayName(id, profiles), "7b460c10…");
  assert.strictEqual(resolveStudentDisplayName("u1", profiles), "Ada Lovelace");
});

check("ICS schedule parses VEVENTs", () => {
  const ics = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:evt-1@school",
    "DTSTART:20261204T090500",
    "DTEND:20261204T095000",
    "SUMMARY:Algebra II",
    "LOCATION:Room 204",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:evt-2@school",
    "DTSTART:20261204T100000",
    "DTEND:20261204T104500",
    "SUMMARY:Biology",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const r = parseScheduleIcs(ics);
  assert.strictEqual(r.periods.length, 2);
  assert.strictEqual(r.periods[0].startTime, "09:05");
  assert.strictEqual(r.periods[0].room, "Room 204");
  assert.strictEqual(r.periods[1].className, "Biology");
  assert.strictEqual(parseScheduleIcs("BEGIN:VCALENDAR\r\nEND:VCALENDAR").errors.length, 1);
});

check("detectScheduleFormat + parseSchedule dispatch", () => {
  assert.strictEqual(detectScheduleFormat("BEGIN:VCALENDAR\n"), "ics");
  assert.strictEqual(detectScheduleFormat("period,class,start\n"), "csv");
  assert.strictEqual(detectScheduleFormat("hello"), null);
  assert.strictEqual(parseSchedule("garbage").periods.length, 0);
});

console.log(`\n${passed} checks passed`);
