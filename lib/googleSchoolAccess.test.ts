/**
 * Logic tests for Google Sign-In + access security routing
 * (lib/googleSchoolAccess.ts, Wave 15 Job 1, Dec 7 2026) and the
 * active-plan check it builds on (lib/school.ts isSchoolPlanActive)
 * plus the pilot-expiry half of plan resolution
 * (lib/planServer.ts resolvePlanFromRows).
 *
 * Run: npx tsx lib/googleSchoolAccess.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered: the routing decision table — verified registered domain
 * + active pilot → school access; unregistered .edu / .org domain
 * → Free + banner; pilot-expired → Free; teacher seat cap (5th
 * teacher ok, 6th blocked); role-code / VIP-code override grants
 * access even for an unregistered domain; Google profile mapping
 * (name / email / avatar / hosted domain, nothing invented).
 */
import assert from "node:assert";
import {
  countPilotTeachers,
  extractGoogleProfile,
  isSchoolStyleDomain,
  pilotTeacherSeatCheck,
  resolveGoogleSchoolAccess,
  shouldShowUnregisteredSchoolBanner,
  UNREGISTERED_SCHOOL_BANNER,
} from "./googleSchoolAccess";
import { isSchoolPlanActive, type RegisteredSchool } from "./school";
import { resolvePlanFromRows } from "./planServer";

const NOW = new Date("2026-12-07T18:00:00Z");
const daysAgo = (n: number) =>
  new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString();

function school(
  over: Partial<RegisteredSchool> & { domain: string }
): RegisteredSchool {
  const { domain, ...rest } = over;
  return {
    id: "school-1",
    name: "Rivers School",
    domain,
    subscriptionStatus: "pilot",
    pilotRedeemedAt: daysAgo(10),
    pilotActive: true,
    foundingLocked: false,
    ...rest,
  };
}

// --- Google profile extraction -------------------------------------------

assert.deepStrictEqual(
  extractGoogleProfile({
    email: "ada@rivers.org",
    user_metadata: {
      full_name: "Ada Lovelace",
      avatar_url: "https://lh3.googleusercontent.com/a-/photo",
      email: "ada@rivers.org",
    },
    identities: [{ identity_data: { hd: "rivers.org" } }],
  }),
  {
    fullName: "Ada Lovelace",
    email: "ada@rivers.org",
    avatarUrl: "https://lh3.googleusercontent.com/a-/photo",
    hostedDomain: "rivers.org",
  }
);
// hd in user_metadata counts too; picture / name are the fallbacks.
assert.deepStrictEqual(
  extractGoogleProfile({
    email: "bob@gmail.com",
    user_metadata: {
      name: "Bob Builder",
      picture: "https://lh3.googleusercontent.com/a-/pic2",
      hd: "GMAIL.COM",
    },
  }),
  {
    fullName: "Bob Builder",
    email: "bob@gmail.com",
    avatarUrl: "https://lh3.googleusercontent.com/a-/pic2",
    hostedDomain: "gmail.com",
  }
);
// Nothing supplied means nulls — never an invented name or photo.
assert.deepStrictEqual(extractGoogleProfile(null), {
  fullName: null,
  email: null,
  avatarUrl: null,
  hostedDomain: null,
});
assert.deepStrictEqual(
  extractGoogleProfile({ email: "x@y.com", user_metadata: {} }),
  { fullName: null, email: "x@y.com", avatarUrl: null, hostedDomain: null }
);

// --- School-style domains -------------------------------------------------

assert.strictEqual(isSchoolStyleDomain("rivers.org"), true);
assert.strictEqual(isSchoolStyleDomain("menlo.edu"), true);
assert.strictEqual(isSchoolStyleDomain("psd.k12.ca.us"), true);
assert.strictEqual(isSchoolStyleDomain("school.ac.uk"), true);
assert.strictEqual(isSchoolStyleDomain("gmail.com"), false);
assert.strictEqual(isSchoolStyleDomain("mailinator.com"), false);
assert.strictEqual(isSchoolStyleDomain(null), false);

// --- isSchoolPlanActive ---------------------------------------------------

assert.strictEqual(
  isSchoolPlanActive(school({ domain: "rivers.org", subscriptionStatus: "active" }), NOW),
  true
);
// Active pilot: redeemed 10 days ago, 20 days left.
assert.strictEqual(
  isSchoolPlanActive(school({ domain: "rivers.org" }), NOW),
  true
);
// Expired pilot: redeemed 40 days ago.
assert.strictEqual(
  isSchoolPlanActive(
    school({ domain: "rivers.org", pilotRedeemedAt: daysAgo(40) }),
    NOW
  ),
  false
);
// Pilot never activated (no redeemed date): no clock running yet.
assert.strictEqual(
  isSchoolPlanActive(
    school({ domain: "rivers.org", pilotRedeemedAt: null }),
    NOW
  ),
  true
);
assert.strictEqual(
  isSchoolPlanActive(
    school({ domain: "rivers.org", subscriptionStatus: "past_due" }),
    NOW
  ),
  false
);
assert.strictEqual(
  isSchoolPlanActive(
    school({ domain: "rivers.org", subscriptionStatus: "cancelled" }),
    NOW
  ),
  false
);

// --- Routing decision table ----------------------------------------------

// Verified registered domain + active pilot → school access, student.
assert.deepStrictEqual(
  resolveGoogleSchoolAccess({
    email: "ada@rivers.org",
    hostedDomain: "rivers.org",
    domainSchool: school({ domain: "rivers.org" }),
    now: NOW,
  }),
  {
    outcome: "school",
    school: school({ domain: "rivers.org" }),
    role: "student",
    route: "school-student",
  }
);
// Verified domain + paid plan + teacher membership → /school-admin.
{
  const teacherAccess = resolveGoogleSchoolAccess({
    email: "teach@rivers.org",
    domainSchool: school({
      domain: "rivers.org",
      subscriptionStatus: "active",
      pilotRedeemedAt: null,
    }),
    membershipRole: "teacher",
    now: NOW,
  });
  assert.strictEqual(teacherAccess.outcome, "school");
  if (teacherAccess.outcome === "school") {
    assert.strictEqual(teacherAccess.route, "/school-admin");
    assert.strictEqual(teacherAccess.role, "teacher");
  }
}
// Unregistered .edu domain → Free + banner.
assert.deepStrictEqual(
  resolveGoogleSchoolAccess({
    email: "kid@unknown.edu",
    hostedDomain: "unknown.edu",
    domainSchool: null,
    now: NOW,
  }),
  { outcome: "free", reason: "unregistered-domain", showBanner: true }
);
// Unregistered .org domain → Free + banner.
assert.deepStrictEqual(
  resolveGoogleSchoolAccess({
    email: "kid@unknownschool.org",
    domainSchool: null,
    now: NOW,
  }),
  { outcome: "free", reason: "unregistered-domain", showBanner: true }
);
// Ordinary personal email → Free, no banner.
assert.deepStrictEqual(
  resolveGoogleSchoolAccess({
    email: "kid@gmail.com",
    domainSchool: null,
    now: NOW,
  }),
  { outcome: "free", reason: "no-school-domain", showBanner: false }
);
// Pilot-expired domain school → Free + banner (the account reverts).
assert.deepStrictEqual(
  resolveGoogleSchoolAccess({
    email: "ada@rivers.org",
    domainSchool: school({
      domain: "rivers.org",
      pilotRedeemedAt: daysAgo(40),
    }),
    now: NOW,
  }),
  { outcome: "free", reason: "pilot-expired", showBanner: true }
);
// Lapsed paid subscription → Free + banner.
assert.deepStrictEqual(
  resolveGoogleSchoolAccess({
    email: "ada@rivers.org",
    domainSchool: school({
      domain: "rivers.org",
      subscriptionStatus: "past_due",
      pilotRedeemedAt: null,
    }),
    now: NOW,
  }),
  { outcome: "free", reason: "subscription-lapsed", showBanner: true }
);
// ROLE-CODE OVERRIDE: approved membership on an active school grants
// access even when the email domain matches nothing (e.g. a student
// who joined with a code on a personal Gmail).
assert.deepStrictEqual(
  resolveGoogleSchoolAccess({
    email: "kid@gmail.com",
    domainSchool: null,
    membershipSchool: school({ domain: "rivers.org" }),
    membershipRole: "student",
    now: NOW,
  }),
  {
    outcome: "school",
    school: school({ domain: "rivers.org" }),
    role: "student",
    route: "school-student",
  }
);
// A membership on an EXPIRED pilot does NOT override expiry.
assert.deepStrictEqual(
  resolveGoogleSchoolAccess({
    email: "kid@gmail.com",
    domainSchool: null,
    membershipSchool: school({
      domain: "rivers.org",
      pilotRedeemedAt: daysAgo(40),
    }),
    membershipRole: "student",
    now: NOW,
  }),
  { outcome: "free", reason: "pilot-expired", showBanner: false }
);
// Hosted domain alone makes a domain school-style for the banner.
assert.deepStrictEqual(
  resolveGoogleSchoolAccess({
    email: "kid@gmail.com",
    hostedDomain: "unknown.edu",
    domainSchool: null,
    now: NOW,
  }),
  { outcome: "free", reason: "unregistered-domain", showBanner: true }
);

// --- Banner ----------------------------------------------------------------

assert.strictEqual(
  UNREGISTERED_SCHOOL_BANNER,
  "Your school doesn't have an active StudySMART School Plan yet—enter a School Role Code if your school provided one, or share our school partner link with your teacher/principal!"
);
assert.strictEqual(
  shouldShowUnregisteredSchoolBanner({
    email: "ada@rivers.org",
    hasActiveSchoolAccess: false,
  }),
  true
);
assert.strictEqual(
  shouldShowUnregisteredSchoolBanner({
    email: "ada@rivers.org",
    hasActiveSchoolAccess: true,
  }),
  false
);
assert.strictEqual(
  shouldShowUnregisteredSchoolBanner({
    email: "kid@gmail.com",
    hasActiveSchoolAccess: false,
  }),
  false
);

// --- Pilot teacher seat cap -------------------------------------------------

// Approved + pending teachers occupy seats; rejected requests don't.
assert.strictEqual(
  countPilotTeachers([
    { role: "teacher", status: "approved" },
    { role: "teacher", status: "approved" },
    { role: "teacher", status: "pending" },
    { role: "teacher", status: "rejected" },
    { role: "student", status: "approved" },
  ]),
  3
);
assert.deepStrictEqual(pilotTeacherSeatCheck(0), {
  allowed: true,
  remaining: 5,
});
assert.deepStrictEqual(pilotTeacherSeatCheck(4), {
  allowed: true,
  remaining: 1,
});
assert.deepStrictEqual(pilotTeacherSeatCheck(5), {
  allowed: false,
  remaining: 0,
});
assert.deepStrictEqual(pilotTeacherSeatCheck(6), {
  allowed: false,
  remaining: 0,
});

// --- Plan resolution: pilot expiry reverts to Free --------------------------

// Active pilot membership still exempts.
assert.strictEqual(
  resolvePlanFromRows(
    null,
    [{ schoolSubscriptionStatus: "pilot", pilotRedeemedAt: daysAgo(10) }],
    NOW
  ),
  "school"
);
// Expired pilot membership does NOT exempt — Free limits apply.
assert.strictEqual(
  resolvePlanFromRows(
    null,
    [{ schoolSubscriptionStatus: "pilot", pilotRedeemedAt: daysAgo(40) }],
    NOW
  ),
  "free"
);
// Pilot never activated (null redeemed date): no clock, still exempts.
assert.strictEqual(
  resolvePlanFromRows(
    null,
    [{ schoolSubscriptionStatus: "pilot", pilotRedeemedAt: null }],
    NOW
  ),
  "school"
);
// One expired pilot + one active school: the active one exempts.
assert.strictEqual(
  resolvePlanFromRows(
    null,
    [
      { schoolSubscriptionStatus: "pilot", pilotRedeemedAt: daysAgo(40) },
      { schoolSubscriptionStatus: "active" },
    ],
    NOW
  ),
  "school"
);
// An active Scholar subscription still wins over an expired pilot.
assert.strictEqual(
  resolvePlanFromRows(
    { plan: "scholar", status: "active" },
    [{ schoolSubscriptionStatus: "pilot", pilotRedeemedAt: daysAgo(40) }],
    NOW
  ),
  "scholar"
);

console.log("googleSchoolAccess.test.ts: all assertions passed");
