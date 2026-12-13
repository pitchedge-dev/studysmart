/**
 * Logic tests for school SSO (lib/sso.ts, Wave 50 part A).
 *
 * Run: npx tsx lib/sso.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered: pending QR connect code sessionStorage save/read/clear for
 * every prefix (CLS/STU/TCH/ADM/TECH/FAM/SCH) + QR URL unwrap +
 * tampered-copy clearing; domain allowlist exact/subdomain rule +
 * lookalikes + verified-only default + longest match; role
 * auto-mapping (faculty/staff/teacher subdomain → teacher, students →
 * student, exact mapping incl. admin/tech override (exact only), local-
 * part never a signal); firewall allowlist (app, Supabase callback
 * host from env URL / placeholder, real Google OAuth endpoints);
 * strict free/student default extending googleSchoolAccess
 * (unverified/inactive/unregistered → Free student, verified+active
 * → school with mapped role, membership override preserved).
 */
import assert from "node:assert";
import {
  buildFirewallAllowlist,
  clearPendingConnectCode,
  consumePendingConnectCode,
  domainMatchesAllowlist,
  firewallAllowlistDomains,
  isDomainAllowlisted,
  isPendingConnectCode,
  matchSsoDomain,
  normalizeSsoDomain,
  parsePendingConnectCode,
  PENDING_CONNECT_CODE_KEY,
  readPendingConnectCode,
  resolveSsoAccess,
  resolveSsoRole,
  savePendingConnectCode,
  subdomainRoleHint,
  supabaseAuthDomain,
  validateSsoDomain,
  type SsoDomain,
  type SsoStorage,
} from "./sso";
import type { RegisteredSchool } from "./school";

const NOW = new Date("2026-12-12T18:00:00Z");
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
    subscriptionStatus: "active",
    pilotRedeemedAt: null,
    pilotActive: false,
    foundingLocked: false,
    ...rest,
  };
}

function fakeStorage(): SsoStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

// --- Pending QR connect code ----------------------------------------------

assert.strictEqual(PENDING_CONNECT_CODE_KEY, "studysmart-pending-connect-code");

// Every prefix parses, case/whitespace-insensitively.
for (const [raw, prefix] of [
  ["CLS-AB12CD", "CLS"],
  ["stu-4821", "STU"],
  ["TCH-4821", "TCH"],
  ["ADM-4821", "ADM"],
  ["TECH-4821", "TECH"],
  ["FAM-PAR-AB12", "FAM"],
  ["FAM-KID-AB12", "FAM"],
  ["SCH-AB12-CD34", "SCH"],
] as const) {
  const parsed = parsePendingConnectCode(`  ${raw} `);
  assert.strictEqual(parsed?.prefix, prefix, raw);
  assert.strictEqual(parsed?.code, raw.toUpperCase(), raw);
  assert.strictEqual(isPendingConnectCode(raw), true, raw);
}
// QR URL payloads unwrap; a bare link with no code is not a code.
assert.deepStrictEqual(
  parsePendingConnectCode("https://studysmart-tau.vercel.app/?code=TCH-4821"),
  { code: "TCH-4821", prefix: "TCH" }
);
assert.deepStrictEqual(
  parsePendingConnectCode("https://studysmart-tau.vercel.app/?classCode=CLS-AB12"),
  { code: "CLS-AB12", prefix: "CLS" }
);
assert.strictEqual(
  parsePendingConnectCode("https://studysmart-tau.vercel.app/"),
  null
);
// Non-connect shapes never parse: no prefix, wrong prefix, SCHOLAR-
// (not the SCH- short form), trailing hyphen, empty.
for (const bad of ["", "4821", "XYZ-4821", "SCHOLAR-AB12-CD34", "STU-", "STU", "MENLO-TEACHER-4821"]) {
  assert.strictEqual(parsePendingConnectCode(bad), null, bad);
}

// Save → read → clear round-trip under the exact sessionStorage key.
{
  const storage = fakeStorage();
  assert.strictEqual(readPendingConnectCode(storage), null);
  assert.strictEqual(savePendingConnectCode(storage, "fam-kid-ab12"), true);
  assert.strictEqual(storage.map.has(PENDING_CONNECT_CODE_KEY), true);
  assert.deepStrictEqual(readPendingConnectCode(storage), {
    code: "FAM-KID-AB12",
    prefix: "FAM",
  });
  clearPendingConnectCode(storage);
  assert.strictEqual(readPendingConnectCode(storage), null);
  // Invalid codes are never saved; missing storage fails honestly.
  assert.strictEqual(savePendingConnectCode(storage, "XYZ-1"), false);
  assert.strictEqual(readPendingConnectCode(storage), null);
  assert.strictEqual(savePendingConnectCode(null, "STU-4821"), false);
  assert.strictEqual(readPendingConnectCode(null), null);
  clearPendingConnectCode(null); // never throws
}
// Consume takes the code once.
{
  const storage = fakeStorage();
  savePendingConnectCode(storage, "CLS-AB12CD");
  assert.deepStrictEqual(consumePendingConnectCode(storage), {
    code: "CLS-AB12CD",
    prefix: "CLS",
  });
  assert.strictEqual(consumePendingConnectCode(storage), null);
}
// Tampered copies are cleared, never returned.
{
  const storage = fakeStorage();
  storage.setItem(PENDING_CONNECT_CODE_KEY, JSON.stringify({ code: "HACK-1" }));
  assert.strictEqual(readPendingConnectCode(storage), null);
  assert.strictEqual(storage.map.has(PENDING_CONNECT_CODE_KEY), false);
  storage.setItem(PENDING_CONNECT_CODE_KEY, "not json at all!!");
  assert.strictEqual(readPendingConnectCode(storage), null);
  // A plain-string connect code still reads (validated, not trusted).
  storage.setItem(PENDING_CONNECT_CODE_KEY, "sch-ab12-cd34");
  assert.deepStrictEqual(readPendingConnectCode(storage), {
    code: "SCH-AB12-CD34",
    prefix: "SCH",
  });
}

// --- Domain normalisation / validation -------------------------------------

assert.strictEqual(normalizeSsoDomain("Rivers.ORG."), "rivers.org");
assert.strictEqual(normalizeSsoDomain("https://students.rivers.org/login"), "students.rivers.org");
assert.strictEqual(normalizeSsoDomain("@faculty.rivers.org"), "faculty.rivers.org");
assert.strictEqual(normalizeSsoDomain("*.rivers.org"), "rivers.org");
assert.strictEqual(normalizeSsoDomain("rivers.org:443"), "rivers.org");
for (const bad of ["", "rivers", "not a domain.org", "under_score.org", "192.168.0.1", "-rivers.org", "rivers.o", "rivers.123"]) {
  assert.strictEqual(normalizeSsoDomain(bad), null, bad);
}
assert.deepStrictEqual(validateSsoDomain("Rivers.org"), {
  ok: true,
  domain: "rivers.org",
});
assert.strictEqual(validateSsoDomain("nope").ok, false);

// --- Allowlist match: exact + subdomain rule --------------------------------

assert.strictEqual(domainMatchesAllowlist("ada@rivers.org", "rivers.org"), true);
assert.strictEqual(domainMatchesAllowlist("ada@students.rivers.org", "rivers.org"), true);
assert.strictEqual(domainMatchesAllowlist("ada@deep.students.rivers.org", "rivers.org"), true);
// The reverse never matches; lookalikes never match.
assert.strictEqual(domainMatchesAllowlist("ada@rivers.org", "students.rivers.org"), false);
assert.strictEqual(domainMatchesAllowlist("ada@evilrivers.org", "rivers.org"), false);
assert.strictEqual(domainMatchesAllowlist("ada@rivers.org.evil.com", "rivers.org"), false);
assert.strictEqual(domainMatchesAllowlist("ada@gmail.com", "rivers.org"), false);
assert.strictEqual(domainMatchesAllowlist(null, "rivers.org"), false);

const verified: SsoDomain[] = [
  { domain: "rivers.org", verified: true, roleMapping: "auto", schoolId: "school-1" },
  { domain: "students.rivers.org", verified: true, roleMapping: "student", schoolId: "school-1" },
];
// Longest match wins.
{
  const match = matchSsoDomain("ada@students.rivers.org", verified);
  assert.strictEqual(match?.domain, "students.rivers.org");
  assert.strictEqual(match?.exact, true);
  const sub = matchSsoDomain("ada@faculty.rivers.org", verified);
  assert.strictEqual(sub?.domain, "rivers.org");
  assert.strictEqual(sub?.exact, false);
}
// Unverified rows never match by default; explicit opt-out is preview-only.
const unverified: SsoDomain[] = [{ domain: "rivers.org", verified: false }];
assert.strictEqual(matchSsoDomain("ada@rivers.org", unverified), null);
assert.strictEqual(isDomainAllowlisted("ada@rivers.org", unverified), false);
assert.strictEqual(
  matchSsoDomain("ada@rivers.org", unverified, { requireVerified: false })?.domain,
  "rivers.org"
);
// A row with no verified flag is unverified, not assumed good.
assert.strictEqual(matchSsoDomain("ada@rivers.org", [{ domain: "rivers.org" }]), null);
// Hosted domain (hd) is checked alongside the email domain.
assert.strictEqual(
  matchSsoDomain("ada@gmail.com", verified, { hostedDomain: "rivers.org" })?.domain,
  "rivers.org"
);
assert.strictEqual(matchSsoDomain("ada@gmail.com", verified), null);

// --- Role auto-mapping -------------------------------------------------------

function roleFor(email: string, entries: SsoDomain[] = verified, extra = {}) {
  return resolveSsoRole({
    email,
    match: matchSsoDomain(email, entries),
    ...extra,
  });
}
// Faculty/staff/teacher subdomains → teacher.
for (const sub of ["faculty", "staff", "teacher", "teachers"]) {
  assert.deepStrictEqual(roleFor(`ada@${sub}.rivers.org`), {
    role: "teacher",
    source: "subdomain",
  });
}
// Student subdomains → student; exact mapping → student.
assert.deepStrictEqual(roleFor("ada@students.rivers.org"), {
  role: "student",
  source: "domain-mapping",
});
assert.deepStrictEqual(roleFor("ada@student.rivers.org"), {
  role: "student",
  source: "subdomain",
});
// Plain domain, no signal → student default. Local-part is no signal.
assert.deepStrictEqual(roleFor("ada@rivers.org"), {
  role: "student",
  source: "default-student",
});
assert.deepStrictEqual(roleFor("principal@rivers.org"), {
  role: "student",
  source: "default-student",
});
assert.strictEqual(subdomainRoleHint("admin@rivers.org", "rivers.org"), null);
// Both signals → student (least privilege).
assert.strictEqual(
  subdomainRoleHint("ada@students.faculty.rivers.org", "rivers.org"),
  "student"
);
// Exact-match mapping applies; parent mapping cannot override a
// students subdomain (every student must not become a teacher).
const parentTeacher: SsoDomain[] = [
  { domain: "rivers.org", verified: true, roleMapping: "teacher" },
];
assert.deepStrictEqual(roleFor("ada@rivers.org", parentTeacher), {
  role: "teacher",
  source: "domain-mapping",
});
assert.deepStrictEqual(roleFor("ada@students.rivers.org", parentTeacher), {
  role: "student",
  source: "subdomain",
});
assert.deepStrictEqual(roleFor("ada@mail.rivers.org", parentTeacher), {
  role: "teacher",
  source: "domain-mapping",
});
// Explicit admin/tech domain mappings (set by the school's own
// admin/tech) apply on an EXACT verified match only — never inherited
// by subdomains, never inferred from a label.
const techDomain: SsoDomain[] = [
  { domain: "tech.rivers.org", verified: true, roleMapping: "tech_department" },
  { domain: "rivers.org", verified: true, roleMapping: "school_admin" },
];
assert.deepStrictEqual(roleFor("ada@tech.rivers.org", techDomain), {
  role: "tech_department",
  source: "domain-mapping",
});
assert.deepStrictEqual(roleFor("ada@rivers.org", techDomain), {
  role: "school_admin",
  source: "domain-mapping",
});
// Subdomain of an admin-mapped parent does NOT inherit admin.
assert.deepStrictEqual(roleFor("ada@mail.rivers.org", techDomain), {
  role: "student",
  source: "default-student",
});
assert.deepStrictEqual(roleFor("ada@students.rivers.org", techDomain), {
  role: "student",
  source: "subdomain",
});
// Admin/tech also come from staff override / membership, which win
// over subdomain + mapping. A bogus override value is ignored.
assert.deepStrictEqual(
  roleFor("ada@students.rivers.org", verified, { overrideRole: "school_admin" }),
  { role: "school_admin", source: "staff-override" }
);
assert.deepStrictEqual(
  roleFor("ada@students.rivers.org", verified, { overrideRole: "tech_department" }),
  { role: "tech_department", source: "staff-override" }
);
assert.deepStrictEqual(
  roleFor("ada@students.rivers.org", verified, { membershipRole: "teacher" }),
  { role: "teacher", source: "membership" }
);
assert.deepStrictEqual(
  roleFor("ada@rivers.org", verified, { overrideRole: "superuser" }),
  { role: "student", source: "default-student" }
);

// --- Firewall allowlist ------------------------------------------------------

assert.strictEqual(
  supabaseAuthDomain("https://example-ref.supabase.co"),
  "example-ref.supabase.co"
);
assert.strictEqual(supabaseAuthDomain(null), null);
assert.strictEqual(supabaseAuthDomain("not a url"), null);
{
  const entries = buildFirewallAllowlist({
    supabaseUrl: "https://example-ref.supabase.co",
  });
  const domains = entries.map((e) => e.domain);
  for (const expected of [
    "studysmart-tau.vercel.app",
    "example-ref.supabase.co",
    "accounts.google.com",
    "oauth2.googleapis.com",
    "www.googleapis.com",
    "openidconnect.googleapis.com",
    "lh3.googleusercontent.com",
    "fonts.googleapis.com",
    "fonts.gstatic.com",
  ]) {
    assert.strictEqual(domains.includes(expected), true, expected);
  }
  assert.strictEqual(entries.some((e) => e.placeholder), false);
  assert.deepStrictEqual(firewallAllowlistDomains({
    supabaseUrl: "https://example-ref.supabase.co",
  }), domains);
}
// No env URL → flagged placeholder, never an invented project ref.
{
  const entries = buildFirewallAllowlist();
  const supabase = entries.find((e) => e.domain.endsWith("supabase.co"));
  assert.strictEqual(supabase?.domain, "*.supabase.co");
  assert.strictEqual(supabase?.placeholder, true);
}

// --- Strict free/student default decision ------------------------------------

// Verified domain + active plan: faculty → teacher, plain → student.
assert.deepStrictEqual(
  resolveSsoAccess({
    email: "ada@faculty.rivers.org",
    domainSchool: school({ domain: "rivers.org" }),
    ssoDomains: verified,
    now: NOW,
  }),
  {
    outcome: "school",
    plan: "school",
    school: school({ domain: "rivers.org" }),
    role: "teacher",
    route: "/school-admin",
    ssoDomain: "rivers.org",
    roleSource: "subdomain",
  }
);
{
  const plain = resolveSsoAccess({
    email: "ada@rivers.org",
    domainSchool: school({ domain: "rivers.org" }),
    ssoDomains: verified,
    now: NOW,
  });
  assert.strictEqual(plain.outcome, "school");
  assert.strictEqual(plain.role, "student");
  assert.strictEqual(plain.route, "school-student");
}
// Staff override beats the students subdomain on an active plan.
{
  const override = resolveSsoAccess({
    email: "ada@students.rivers.org",
    domainSchool: school({ domain: "rivers.org" }),
    ssoDomains: verified,
    overrideRole: "tech_department",
    now: NOW,
  });
  assert.strictEqual(override.outcome, "school");
  assert.strictEqual(override.role, "tech_department");
  assert.strictEqual(override.roleSource, "staff-override");
}
// Verified domain but INACTIVE plan → Free/student, faculty or not.
for (const inactive of [
  school({ domain: "rivers.org", subscriptionStatus: "past_due" }),
  school({
    domain: "rivers.org",
    subscriptionStatus: "pilot",
    pilotRedeemedAt: daysAgo(40),
  }),
]) {
  const decision = resolveSsoAccess({
    email: "ada@faculty.rivers.org",
    domainSchool: inactive,
    ssoDomains: verified,
    now: NOW,
  });
  assert.strictEqual(decision.outcome, "free");
  assert.strictEqual(decision.plan, "free");
  assert.strictEqual(decision.role, "student");
}
// Verified domain but no school row at all → Free/student + banner.
assert.deepStrictEqual(
  resolveSsoAccess({
    email: "ada@faculty.rivers.org",
    domainSchool: null,
    ssoDomains: verified,
    now: NOW,
  }),
  {
    outcome: "free",
    plan: "free",
    role: "student",
    reason: "unregistered-domain",
    showBanner: true,
    ssoDomain: "rivers.org",
    roleSource: "default-student",
  }
);
// Unverified domain never elevates: faculty subdomain on an active
// registered school stays student via the base decision.
{
  const decision = resolveSsoAccess({
    email: "ada@faculty.rivers.org",
    domainSchool: school({ domain: "rivers.org" }),
    ssoDomains: unverified,
    now: NOW,
  });
  assert.strictEqual(decision.outcome, "school");
  assert.strictEqual(decision.role, "student");
  assert.strictEqual(decision.ssoDomain, null);
}
// No SSO, no school, school-style email → Free/student + banner;
// personal email → Free/student, no banner.
{
  const edu = resolveSsoAccess({ email: "kid@unknown.edu", now: NOW });
  assert.strictEqual(edu.outcome, "free");
  assert.strictEqual(edu.role, "student");
  assert.strictEqual(edu.showBanner, true);
  const gmail = resolveSsoAccess({ email: "kid@gmail.com", now: NOW });
  assert.strictEqual(gmail.outcome, "free");
  assert.strictEqual(gmail.role, "student");
  assert.strictEqual(gmail.showBanner, false);
}
// Membership (role-code) override preserved with no SSO match.
{
  const decision = resolveSsoAccess({
    email: "kid@gmail.com",
    membershipSchool: school({ domain: "rivers.org" }),
    membershipRole: "teacher",
    ssoDomains: verified,
    now: NOW,
  });
  assert.strictEqual(decision.outcome, "school");
  assert.strictEqual(decision.role, "teacher");
  assert.strictEqual(decision.roleSource, "membership");
}
// A verified domain of ANOTHER school never maps a role here.
{
  const otherSchool: SsoDomain[] = [
    { domain: "rivers.org", verified: true, roleMapping: "teacher", schoolId: "school-2" },
  ];
  const decision = resolveSsoAccess({
    email: "ada@faculty.rivers.org",
    domainSchool: school({ domain: "rivers.org" }),
    ssoDomains: otherSchool,
    now: NOW,
  });
  assert.strictEqual(decision.outcome, "school");
  assert.strictEqual(decision.role, "student");
  assert.strictEqual(decision.ssoDomain, null);
}

console.log("sso.test.ts: all assertions passed");
