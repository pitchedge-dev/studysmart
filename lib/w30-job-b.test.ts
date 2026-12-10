/**
 * Logic tests for Wave 30 Job B — the Free-plan welcome popup
 * (lib/freeWelcomePopup.ts, components/FreeWelcomePopup.tsx) and
 * the Principal code type (lib/roleCodes.ts, migration 0053).
 *
 * Run: npx tsx lib/w30-job-b.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered:
 *   - Principal code type: TEST-PRINCIPAL-1005 (and any
 *     {PREFIX}-PRINCIPAL-NNNN) parses to role "administration";
 *     the ADMIN word is unchanged; the generator produces the
 *     PRINCIPAL word. The new type was chosen over the
 *     Admin-code fallback: a principal IS the school's
 *     administrator, so the code grants Administration and routes
 *     to the Executive portal — the same portal the Admin section
 *     uses — while reading as the principal's own code.
 *   - The popup gate (shouldShowFreeWelcomePopup): shows only for
 *     a signed-in Free individual learner whose onboarding is
 *     resolved (done OR skipped), and stays hidden for
 *     school-code signups, Scholars, signed-out visitors,
 *     unresolved onboarding, an open wizard, an open generic
 *     welcome, a seen popup, and a session dismissal.
 *   - Dismissal is remembered per account: marking one account
 *     seen leaves another account unseen; the key is per-account.
 *   - The five code sections: exactly five, in the user's order
 *     (Admin, Principal, Teacher, Student, Tech); each section's
 *     test code parses to its role and its portal route is the
 *     role's own portal (Principal → Executive, like Admin);
 *     entering each test code through the wizard's own
 *     enterSchoolRoleCode path succeeds and lands on that portal.
 *   - The Upgrade button routes to the existing Scholar upgrade
 *     entry point: plan "scholar", label "Upgrade to Scholar —
 *     $5.99/month" (the ScholarCheckoutButton checkout, not a new
 *     checkout, and Stripe stays in test mode).
 */

import assert from "node:assert";
import {
  parseRoleCode,
  principalCodeForSchool,
  roleCodeForSchool,
  roleRoute,
} from "./roleCodes";
import {
  FREE_WELCOME_UPGRADE_LABEL,
  FREE_WELCOME_UPGRADE_PLAN,
  freeWelcomePopupKey,
  hasSeenFreeWelcomePopup,
  markFreeWelcomePopupSeen,
  shouldShowFreeWelcomePopup,
  WELCOME_CODE_SECTIONS,
  type FreeWelcomePopupInput,
} from "./freeWelcomePopup";
import {
  enterSchoolRoleCode,
  type RoleCodeVerifyResult,
} from "./roleCodeEntry";

// ---------------------------------------------------------------------------
// Tiny in-memory Storage fake (the OnboardingChoiceStorage surface).
// ---------------------------------------------------------------------------

function fakeStorage(): {
  getItem: (k: string) => string | null;
  setItem: (k: string, v: string) => void;
  removeItem: (k: string) => void;
} {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

// ---------------------------------------------------------------------------
// Principal code type (lib/roleCodes.ts).
// ---------------------------------------------------------------------------

{
  // The test principal code parses to role "administration" —
  // the code the verify route and the membership helper compare
  // against the requested role.
  const parsed = parseRoleCode("TEST-PRINCIPAL-1005");
  assert.ok(parsed, "TEST-PRINCIPAL-1005 must parse");
  assert.equal(parsed.kind, "shared");
  assert.equal(parsed.role, "administration");
  assert.equal(parsed.prefix, "TEST");
  assert.equal(parsed.number, "1005");

  // Any school's principal code, same shape, case-insensitive.
  const menlo = parseRoleCode("menlo-principal-4821");
  assert.ok(menlo, "MENLO-PRINCIPAL-4821 must parse");
  assert.equal(menlo.role, "administration");

  // The ADMIN word is unchanged — an admin code still parses to
  // administration, and the administration generator still
  // produces the ADMIN word (only the principal generator makes
  // the PRINCIPAL word).
  const admin = parseRoleCode("TEST-ADMIN-1003");
  assert.ok(admin, "TEST-ADMIN-1003 must parse");
  assert.equal(admin.role, "administration");
  assert.equal(roleCodeForSchool("MENLO", "administration").slice(0, 11), "MENLO-ADMIN");
  const principal = principalCodeForSchool("MENLO");
  assert.match(principal, /^MENLO-PRINCIPAL-\d{4}$/);
  assert.equal(parseRoleCode(principal)?.role, "administration");

  // The other three roles are untouched by the new word.
  assert.equal(parseRoleCode("TEST-STUDENT-1001")?.role, "student");
  assert.equal(parseRoleCode("TEST-TEACHER-1002")?.role, "teacher");
  assert.equal(parseRoleCode("TEST-TECH-1004")?.role, "tech_department");

  // Administration — principal or admin — routes to the
  // Executive portal, the same portal the Admin section uses.
  assert.equal(roleRoute("administration"), "/school-admin/executive");
  assert.equal(roleRoute("student"), "/");
  assert.equal(roleRoute("teacher"), "/school-admin");
  assert.equal(roleRoute("tech_department"), "/school-admin/tech");
}

// ---------------------------------------------------------------------------
// The popup gate (lib/freeWelcomePopup.ts).
// ---------------------------------------------------------------------------

function baseInput(): FreeWelcomePopupInput {
  return {
    userId: "u-free-1",
    onboardingResolved: true,
    onboardingSchoolId: null,
    hasSchoolMembership: false,
    schoolMatched: false,
    isScholar: false,
    wizardOpen: false,
    welcomeOpen: false,
    seen: false,
    dismissedThisSession: false,
  };
}

{
  // The happy path: a fresh Free signup whose onboarding is done.
  assert.equal(shouldShowFreeWelcomePopup(baseInput()), true);

  // …or skipped ("Skip for now" still counts as after onboarding).
  const skipped = baseInput();
  assert.equal(shouldShowFreeWelcomePopup(skipped), true);

  // Unresolved onboarding (still owes the wizard an answer):
  // never — the popup must appear AFTER onboarding, never
  // instead of it.
  assert.equal(
    shouldShowFreeWelcomePopup({ ...baseInput(), onboardingResolved: false }),
    false,
  );

  // A school-code signup never sees the Free popup: an
  // onboarding school id…
  assert.equal(
    shouldShowFreeWelcomePopup({
      ...baseInput(),
      onboardingSchoolId: "school-test",
    }),
    false,
  );
  // …or an approved school membership…
  assert.equal(
    shouldShowFreeWelcomePopup({
      ...baseInput(),
      hasSchoolMembership: true,
    }),
    false,
  );
  // …or a school-domain match.
  assert.equal(
    shouldShowFreeWelcomePopup({ ...baseInput(), schoolMatched: true }),
    false,
  );

  // A Scholar never sees it — and while the subscription read
  // has not resolved (null), it stays hidden so a Scholar never
  // sees it flash.
  assert.equal(
    shouldShowFreeWelcomePopup({ ...baseInput(), isScholar: true }),
    false,
  );
  assert.equal(
    shouldShowFreeWelcomePopup({ ...baseInput(), isScholar: null }),
    false,
  );

  // Signed out: no account, no popup.
  assert.equal(
    shouldShowFreeWelcomePopup({ ...baseInput(), userId: null }),
    false,
  );

  // The wizard is open: never on top of it (Wave 29 rule).
  assert.equal(
    shouldShowFreeWelcomePopup({ ...baseInput(), wizardOpen: true }),
    false,
  );

  // The generic first-visit welcome is open: the two modals
  // must never stack.
  assert.equal(
    shouldShowFreeWelcomePopup({ ...baseInput(), welcomeOpen: true }),
    false,
  );

  // Already seen, or dismissed this session: never again.
  assert.equal(
    shouldShowFreeWelcomePopup({ ...baseInput(), seen: true }),
    false,
  );
  assert.equal(
    shouldShowFreeWelcomePopup({
      ...baseInput(),
      dismissedThisSession: true,
    }),
    false,
  );
}

// ---------------------------------------------------------------------------
// Dismissal is remembered per account.
// ---------------------------------------------------------------------------

{
  const storage = fakeStorage();
  assert.equal(hasSeenFreeWelcomePopup(storage, "u-free-1"), false);
  assert.equal(hasSeenFreeWelcomePopup(storage, "u-free-2"), false);
  assert.equal(
    freeWelcomePopupKey("u-free-1"),
    "studysmart:free-welcome-seen:u-free-1",
  );

  markFreeWelcomePopupSeen(storage, "u-free-1");
  assert.equal(hasSeenFreeWelcomePopup(storage, "u-free-1"), true);
  // Another account on the same device is untouched.
  assert.equal(hasSeenFreeWelcomePopup(storage, "u-free-2"), false);

  // A missing user id never shows the popup (reads as seen).
  assert.equal(hasSeenFreeWelcomePopup(storage, null), true);
  // Marking without a user id is a no-op, never a throw.
  markFreeWelcomePopupSeen(storage, null);
  markFreeWelcomePopupSeen(null, "u-free-1");
  assert.equal(hasSeenFreeWelcomePopup(null, "u-free-1"), false);
}

// ---------------------------------------------------------------------------
// The five code sections + the Upgrade entry point.
// ---------------------------------------------------------------------------

{
  // Exactly five sections, in the user's order.
  assert.deepEqual(
    WELCOME_CODE_SECTIONS.map((s) => s.id),
    ["admin", "principal", "teacher", "student", "tech"],
  );

  // The live test code for each section parses to that section's
  // role — the codes the re-test will type, one per section.
  const testCodeBySection: Record<string, string> = {
    admin: "TEST-ADMIN-1003",
    principal: "TEST-PRINCIPAL-1005",
    teacher: "TEST-TEACHER-1002",
    student: "TEST-STUDENT-1001",
    tech: "TEST-TECH-1004",
  };
  for (const section of WELCOME_CODE_SECTIONS) {
    const parsed = parseRoleCode(testCodeBySection[section.id]);
    assert.ok(parsed, `${section.id} test code must parse`);
    assert.equal(
      parsed.role,
      section.role,
      `${section.id} test code must grant ${section.role}`,
    );
    // Each section's portal is the role's own portal — Principal
    // lands on the Executive portal, like Admin.
    assert.equal(section.portalRoute, roleRoute(section.role));
    // Placeholders are MENLO-style examples, never a real code.
    assert.ok(
      section.placeholder.startsWith("MENLO-"),
      `${section.id} placeholder must be a MENLO example`,
    );
    assert.ok(
      !section.placeholder.includes("TEST-"),
      `${section.id} placeholder must never be a TEST code`,
    );
  }
  assert.equal(
    WELCOME_CODE_SECTIONS.find((s) => s.id === "principal")?.portalRoute,
    "/school-admin/executive",
  );

  // The Upgrade button is the EXISTING Scholar upgrade: plan
  // "scholar", $5.99/month — the ScholarCheckoutButton checkout,
  // not a new checkout.
  assert.equal(FREE_WELCOME_UPGRADE_PLAN, "scholar");
  assert.equal(
    FREE_WELCOME_UPGRADE_LABEL,
    "Upgrade to Scholar — $5.99/month",
  );
}

// ---------------------------------------------------------------------------
// Each section's test code, entered through the wizard's own
// role-code path (lib/roleCodeEntry.ts), succeeds and lands on
// that section's portal. The fake verify runs the REAL parser, so
// a code that does not belong to the section's role is refused
// exactly the way the server refuses it.
// ---------------------------------------------------------------------------

const TEST_CODES: Record<string, string> = {
  admin: "TEST-ADMIN-1003",
  principal: "TEST-PRINCIPAL-1005",
  teacher: "TEST-TEACHER-1002",
  student: "TEST-STUDENT-1001",
  tech: "TEST-TECH-1004",
};

async function main(): Promise<void> {
  for (const section of WELCOME_CODE_SECTIONS) {
    const result = await enterSchoolRoleCode(
      {
        verifyCode: async (code, verifyRole): Promise<RoleCodeVerifyResult> => {
          const parsed = parseRoleCode(code);
          if (!parsed || parsed.role !== verifyRole) {
            return {
              ok: false,
              reason:
                "That code isn't recognised. Check it with your school — codes are case-insensitive.",
            };
          }
          return { ok: true, schoolId: "school-test", schoolName: "Test School" };
        },
        completeOnboarding: async () => ({
          ok: true,
          membershipCreated: true,
        }),
        userId: "u-free-1",
      },
      { code: TEST_CODES[section.id], role: section.role },
    );
    assert.equal(result.ok, true, `${section.id} code must verify`);
    if (result.ok) {
      assert.equal(result.role, section.role);
      assert.equal(result.schoolName, "Test School");
      assert.equal(
        roleRoute(result.role),
        section.portalRoute,
        `${section.id} code must land on ${section.portalRoute}`,
      );
    }
  }

  // A wrong-role code in a section is refused (e.g. the student
  // code typed in the Teacher section), and an empty code is
  // refused — the section never routes on a bad code.
  const wrongRole = await enterSchoolRoleCode(
    {
      verifyCode: async (code, verifyRole): Promise<RoleCodeVerifyResult> => {
        const parsed = parseRoleCode(code);
        if (!parsed || parsed.role !== verifyRole) {
          return { ok: false, reason: "That code isn't recognised." };
        }
        return { ok: true, schoolId: "school-test", schoolName: "Test School" };
      },
      completeOnboarding: async () => ({ ok: true, membershipCreated: true }),
      userId: "u-free-1",
    },
    { code: "TEST-STUDENT-1001", role: "teacher" },
  );
  assert.equal(wrongRole.ok, false);

  const empty = await enterSchoolRoleCode(
    {
      verifyCode: async (): Promise<RoleCodeVerifyResult> => ({
        ok: true,
        schoolId: "school-test",
        schoolName: "Test School",
      }),
      completeOnboarding: async () => ({ ok: true }),
      userId: "u-free-1",
    },
    { code: "   ", role: "student" },
  );
  assert.equal(empty.ok, false);
}

main()
  .then(() => {
    console.log("w30-job-b: all checks passed");
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
