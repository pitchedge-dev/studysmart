/**
 * Logic tests for Wave 31 Job F — flaky / partial / minor items
 * from the Dec 10 combined re-test (deployment 935c6a0, 3:39–4:44
 * AM EST, NOT ready to merge).
 *
 * Run: npx tsx lib/w31-job-f.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered, one section per item:
 *
 * (1) lib/onboarding.ts shouldCloseAuthModalForJustCreatedAccount
 *     — the modal closes the moment the session user is known to
 *     be the account this modal session just created, without
 *     waiting for the profile / onboarding reads that made the
 *     Wave 29 rule flaky (signup52 immediate, signup53/54/57
 *     needed a reload).
 * (2) lib/accessCodes.ts resolveDisplaySiteVersion /
 *     resolveModalDisplayVersion / shouldShowTeacherPortalLink —
 *     the modal never shows a wrong version or a wrong link, even
 *     for one frame: no device-mirror "Student" while setup is
 *     still open, no "Teacher Portal" link while the role is
 *     unknown.
 * (3) lib/ageTier.ts moderateText — "Cell Division" is normal
 *     biology: "sex cells" / "sex chromosomes" (meiosis) and
 *     "cell death" (apoptosis) are academic vocabulary, not
 *     violations; a bare use still flags.
 * (4) lib/arenaConcepts.ts conceptsAfterRefresh — a failed "New
 *     ideas" refresh keeps the old ideas visible, never wipes
 *     the set.
 * (5) lib/groupChats.ts groupChatsListState — the empty state
 *     renders only after a load completed with zero groups.
 * (6) lib/schoolSupabase.ts unansweredSchoolQuestions — the
 *     portal banner's filter (answered vs unanswered).
 * (7) lib/bookmarklet.ts clearImportStorage — a genuine sign-out
 *     drops the imported-text record and the handoff, so the next
 *     account's generator textbox starts empty.
 * (8) lib/targetedPractice.ts practiceGroupsForDisplay — a
 *     concept title repeated across modules ("Orbit and phases")
 *     flags both cards to show their module; unique titles are
 *     untouched, and no group is merged or reordered.
 */

import assert from "node:assert";
import {
  shouldCloseAuthModalForJustCreatedAccount,
  shouldCloseAuthModalForNewAccount,
} from "./onboarding";
import {
  SITE_VERSION_STORAGE_KEY,
  resolveDisplaySiteVersion,
  resolveModalDisplayVersion,
  shouldShowTeacherPortalLink,
  type ModalVersionState,
} from "./accessCodes";
import { moderateText } from "./ageTier";
import { conceptsAfterRefresh, type ArenaConcept } from "./arenaConcepts";
import { groupChatsListState } from "./groupChats";
import { unansweredSchoolQuestions, type SchoolQuestion } from "./schoolSupabase";
import {
  IMPORT_HANDOFF_KEY,
  IMPORT_TEXT_KEY,
  buildImportedTextRecord,
  clearImportStorage,
  readImportedText,
  writeImportHandoff,
  writeImportedText,
} from "./bookmarklet";
import { practiceGroupsForDisplay } from "./targetedPractice";

// Node has no window, so the device store is stubbed on globalThis
// for these assertions only (same pattern as lib/w29-job-b.test.ts).
function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
  };
}

const globalWithWindow = globalThis as { window?: unknown };
globalWithWindow.window = {
  localStorage: fakeStorage({ [SITE_VERSION_STORAGE_KEY]: "student" }),
};

// ---------------------------------------------------------------------------
// (1) Early close for a just-created account
// ---------------------------------------------------------------------------

const NEW_ID = "new-account-id";
const OTHER_ID = "other-account-id";

assert.equal(
  shouldCloseAuthModalForJustCreatedAccount({
    signedUpUserId: NEW_ID,
    userId: NEW_ID,
    adminRouteTaken: false,
  }),
  true,
  "(1) session user matches the just-created id: close at once, no profile/onboarding wait",
);
assert.equal(
  shouldCloseAuthModalForJustCreatedAccount({
    signedUpUserId: NEW_ID,
    userId: null,
    adminRouteTaken: false,
  }),
  false,
  "(1) no session user yet (refreshAuth still reading): do not close",
);
assert.equal(
  shouldCloseAuthModalForJustCreatedAccount({
    signedUpUserId: NEW_ID,
    userId: OTHER_ID,
    adminRouteTaken: false,
  }),
  false,
  "(1) a different signed-in user: never close for another account's signup",
);
assert.equal(
  shouldCloseAuthModalForJustCreatedAccount({
    signedUpUserId: null,
    userId: NEW_ID,
    adminRouteTaken: false,
  }),
  false,
  "(1) returning user (never set signedUpUserId): Wave 19 behaviour untouched",
);
assert.equal(
  shouldCloseAuthModalForJustCreatedAccount({
    signedUpUserId: NEW_ID,
    userId: NEW_ID,
    adminRouteTaken: true,
  }),
  false,
  "(1) admin redirect already taken: the page is navigating away; no close needed",
);

// The Wave 29 rule still requires the profile + onboarding reads —
// the early rule is what fires first, the Wave 29 rule stays as the
// backstop for paths that never set signedUpUserId.
assert.equal(
  shouldCloseAuthModalForNewAccount({
    signedUpUserId: NEW_ID,
    userId: NEW_ID,
    profileLoaded: false,
    onboardingCompleted: null,
    hasSchoolMembership: false,
    adminRouteTaken: false,
    onboardingDismissed: false,
    forceShowOnboarding: false,
    onboardingSkippedLocally: false,
  }),
  false,
  "(1) Wave 29 rule still waits for the profile load (backstop only)",
);

// ---------------------------------------------------------------------------
// (2) No wrong version, no wrong link — even for one frame
// ---------------------------------------------------------------------------

const NO_STATE: ModalVersionState = { version: null, userId: null };

// The Dec 10 flash, replayed: B signs in, setup still open (fresh
// teacher-to-be: onboarding incomplete, no role anywhere yet),
// the shared device mirror says "student". The modal must show
// loading (null), never the mirror's Student.
assert.equal(
  resolveDisplaySiteVersion(null, null, null, true, true),
  null,
  "(2) setup open + no per-account source: null, never the device mirror",
);
assert.equal(
  resolveModalDisplayVersion("teacher-id", true, NO_STATE, null, null, null, true),
  null,
  "(2) modal, setup open + no role: loading, never 'Student version'",
);
// The same account once its role lands resolves Teacher from the
// per-account source — the setup-open guard never hides a known role.
assert.equal(
  resolveModalDisplayVersion(
    "teacher-id",
    true,
    NO_STATE,
    null,
    "teacher",
    null,
    true,
  ),
  "teacher",
  "(2) setup open but onboarding role known: Teacher resolves",
);
assert.equal(
  resolveModalDisplayVersion(
    "teacher-id",
    true,
    NO_STATE,
    null,
    null,
    "school_admin",
    true,
  ),
  "teacher",
  "(2) setup open but approved membership known: Teacher resolves",
);
// A decided setup falls back to the mirror / student default exactly
// as before: a completed individual learner is a Student.
assert.equal(
  resolveDisplaySiteVersion(null, null, null, true, false),
  "student",
  "(2) setup decided (complete/skipped) + no role: Student is the true version",
);
assert.equal(
  resolveModalDisplayVersion("free-id", true, NO_STATE, null, null, null, false),
  "student",
  "(2) modal, decided individual learner: Student",
);
// Legacy callers that pass nothing keep the old behaviour (this is
// the w29-job-b "settled individual learner reads Student from the
// mirror" case, unchanged).
assert.equal(
  resolveModalDisplayVersion("free-id", true, NO_STATE, null, null, null),
  "student",
  "(2) onboardingSetupOpen omitted: legacy mirror fallback preserved",
);
// An explicit stored choice is per-account and always wins, even
// while setup is open.
assert.equal(
  resolveModalDisplayVersion(
    "free-id",
    true,
    NO_STATE,
    { site_version: "free" },
    null,
    null,
    true,
  ),
  "free",
  "(2) stored Free choice resolves while setup is open",
);
// Unsettled still beats everything.
assert.equal(
  resolveModalDisplayVersion(
    "teacher-id",
    false,
    NO_STATE,
    null,
    "teacher",
    null,
    true,
  ),
  null,
  "(2) unsettled: null even with a known role",
);

// Teacher Portal link: hidden while the role is unknown, hidden for
// students and individual learners, shown for a known teacher role.
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: null,
    onboardingRole: null,
    storedSiteVersion: null,
    versionSettled: false,
  }),
  false,
  "(2) link: unsettled (role still loading) — never shown",
);
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: null,
    onboardingRole: null,
    storedSiteVersion: null,
    versionSettled: true,
  }),
  false,
  "(2) link: settled with no role (individual learner) — never shown",
);
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: "student",
    onboardingRole: "student",
    storedSiteVersion: "student",
    versionSettled: true,
  }),
  false,
  "(2) link: student member — hidden (the Dec 10 transient flash)",
);
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: "teacher",
    onboardingRole: null,
    storedSiteVersion: null,
    versionSettled: true,
  }),
  true,
  "(2) link: approved teacher membership — shown",
);
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: null,
    onboardingRole: "teacher",
    storedSiteVersion: null,
    versionSettled: true,
  }),
  true,
  "(2) link: teacher onboarding role (membership still pending) — shown",
);
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: "school_admin",
    onboardingRole: null,
    storedSiteVersion: null,
    versionSettled: true,
  }),
  true,
  "(2) link: school_admin membership — shown",
);
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: null,
    onboardingRole: null,
    storedSiteVersion: "teacher",
    versionSettled: true,
  }),
  true,
  "(2) link: explicit Teacher stored choice — shown",
);

// ---------------------------------------------------------------------------
// (3) Cell Division is normal biology, not a content violation
// ---------------------------------------------------------------------------

const CELL_DIVISION_GUIDE =
  "Cell Division Study Guide. Meiosis produces four haploid sex cells. " +
  "Sex chromosomes determine inheritance. Programmed cell death removes " +
  "damaged cells. Mitosis copies the cell.";
assert.equal(
  moderateText(CELL_DIVISION_GUIDE, "middle").ok,
  true,
  "(3) Cell Division guide (sex cells, sex chromosomes, cell death) passes at the strict middle tier",
);
assert.equal(
  moderateText(CELL_DIVISION_GUIDE, "college-adult").ok,
  true,
  "(3) Cell Division guide passes at college/adult too",
);
assert.equal(
  moderateText("Meiosis produces four haploid sex cells.", "middle").ok,
  true,
  "(3) 'sex cells' alone is academic, not a violation",
);
assert.equal(
  moderateText("The dying cells are removed by apoptosis.", "middle").ok,
  true,
  "(3) 'dying cells' (apoptosis) is academic at the strict tier",
);
assert.equal(
  moderateText("Naked DNA is DNA without histones.", "high").ok,
  true,
  "(3) 'naked DNA' (genetics) is academic",
);
// A bare use still flags — the allowlist never launders a real use.
assert.equal(
  moderateText("This is shit.", "college-adult").ok,
  false,
  "(3) real profanity still flags",
);
assert.equal(
  moderateText("Meiosis makes sex cells. Let's talk about sex.", "middle").ok,
  false,
  "(3) one academic use plus one standalone 'sex' still flags",
);
assert.equal(
  moderateText("Let's talk about alcohol.", "middle").ok,
  false,
  "(3) a genuinely sensitive topic still flags at the strict tier",
);
assert.equal(
  moderateText("Let's talk about alcohol.", "college-adult").ok,
  true,
  "(3) the same topic is allowed at college/adult, as before",
);
assert.equal(
  moderateText("Photosynthesis is how plants make food.", "middle").ok,
  true,
  "(3) ordinary science text still passes",
);

// ---------------------------------------------------------------------------
// (4) A failed "New ideas" refresh keeps the old ideas
// ---------------------------------------------------------------------------

const OLD_IDEAS: ArenaConcept[] = [
  {
    name: "Volcano Sprint",
    pitch: "Race up the volcano.",
    mechanic: "race",
    howItPlays: "Answer to climb.",
    realmLook: "A volcano board.",
    pointsAndPowerUps: "Points for speed, shields help.",
  },
  {
    name: "Coral Capture",
    pitch: "Capture the reef.",
    mechanic: "capture",
    howItPlays: "Answer to capture.",
    realmLook: "A reef board.",
    pointsAndPowerUps: "Points for captures, freezes help.",
  },
];
const FRESH_IDEAS: ArenaConcept[] = [
  {
    name: "Moon Duel",
    pitch: "Duel on the moon.",
    mechanic: "duel",
    howItPlays: "Answer to duel.",
    realmLook: "A moon board.",
    pointsAndPowerUps: "Points for duels, boosts help.",
  },
];
assert.deepEqual(
  conceptsAfterRefresh(OLD_IDEAS, FRESH_IDEAS),
  FRESH_IDEAS,
  "(4) a successful refresh replaces the set",
);
assert.deepEqual(
  conceptsAfterRefresh(OLD_IDEAS, null),
  OLD_IDEAS,
  "(4) a failed refresh (provider busy) KEEPS the old ideas — never wipes the set",
);
assert.equal(
  conceptsAfterRefresh(null, null),
  null,
  "(4) a failed first load stays empty (the error shows instead)",
);
assert.deepEqual(
  conceptsAfterRefresh(null, FRESH_IDEAS),
  FRESH_IDEAS,
  "(4) a successful first load shows the fresh set",
);

// ---------------------------------------------------------------------------
// (5) The empty state is earned, never assumed
// ---------------------------------------------------------------------------

assert.equal(
  groupChatsListState(true, 0),
  "loading",
  "(5) first load (loading, zero groups so far): loading, never the empty state",
);
assert.equal(
  groupChatsListState(true, 3),
  "loading",
  "(5) reloading with groups already listed: still loading, not the list",
);
assert.equal(
  groupChatsListState(false, 0),
  "empty",
  "(5) load completed with zero groups: the empty state is honest now",
);
assert.equal(
  groupChatsListState(false, 2),
  "list",
  "(5) load completed with groups: the list",
);

// ---------------------------------------------------------------------------
// (6) Unanswered school questions (portal banner filter)
// ---------------------------------------------------------------------------

function schoolQuestion(
  id: string,
  answer: string | null,
): SchoolQuestion {
  return {
    id,
    school_id: "school-1",
    task_id: null,
    student_id: "student-1",
    teacher_id: "teacher-1",
    question: `Question ${id}`,
    answer,
    answered_at: answer ? "2026-12-10T00:00:00Z" : null,
  };
}
assert.deepEqual(
  unansweredSchoolQuestions([
    schoolQuestion("q1", null),
    schoolQuestion("q2", "Because mitosis copies the cell."),
    schoolQuestion("q3", null),
  ]).map((q) => q.id),
  ["q1", "q3"],
  "(6) only questions with no answer are unanswered",
);
assert.deepEqual(
  unansweredSchoolQuestions([schoolQuestion("q1", "")]).map((q) => q.id),
  ["q1"],
  "(6) an empty-string answer is still no reply — it counts as unanswered",
);
assert.deepEqual(
  unansweredSchoolQuestions([]),
  [],
  "(6) no questions: none unanswered",
);

// ---------------------------------------------------------------------------
// (7) Sign-out drops the import session
// ---------------------------------------------------------------------------

{
  const storage = fakeStorage();
  writeImportedText(
    storage,
    buildImportedTextRecord({
      title: "The Moon",
      url: "https://example.com/moon",
      text: "Imported Moon text about orbit and phases.",
      source: "selection",
    }),
  );
  writeImportHandoff(storage, {
    title: "The Moon",
    url: "https://example.com/moon",
    text: "Imported Moon text about orbit and phases.",
    destination: "guide",
    receivedAt: Date.now(),
  });
  assert.notEqual(
    storage.getItem(IMPORT_TEXT_KEY),
    null,
    "(7) setup: the imported-text record is stored",
  );
  assert.notEqual(
    storage.getItem(IMPORT_HANDOFF_KEY),
    null,
    "(7) setup: the handoff is stored",
  );
  clearImportStorage(storage);
  assert.equal(
    storage.getItem(IMPORT_TEXT_KEY),
    null,
    "(7) sign-out clears the imported-text record",
  );
  assert.equal(
    storage.getItem(IMPORT_HANDOFF_KEY),
    null,
    "(7) sign-out clears the unconsumed handoff too",
  );
  assert.equal(
    readImportedText(storage),
    null,
    "(7) the next account's prefill reads nothing — the generator textbox starts empty",
  );
  // Clearing twice never throws.
  clearImportStorage(storage);
}

// ---------------------------------------------------------------------------
// (8) Repeated practice headings carry their module
// ---------------------------------------------------------------------------

{
  const groups = practiceGroupsForDisplay([
    {
      moduleNumber: 1,
      title: "The Moon up close",
      practice: [
        { conceptTitle: "Orbit and phases" },
        { conceptTitle: "Craters" },
      ],
    },
    {
      moduleNumber: 2,
      title: "Orbit and phases",
      practice: [
        { conceptTitle: "Orbit and phases" },
        { conceptTitle: "Tides" },
      ],
    },
  ]);
  assert.equal(groups.length, 4, "(8) no group is merged or dropped");
  assert.deepEqual(
    groups.map((g) => [g.moduleIdx, g.groupIdx]),
    [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
    ],
    "(8) order and indices are untouched (answer keys stay aligned)",
  );
  assert.deepEqual(
    groups.map((g) => g.showModuleLabel),
    [true, false, true, false],
    "(8) both 'Orbit and phases' cards flag their module; unique titles do not",
  );
  assert.equal(groups[0]?.moduleNumber, 1, "(8) first duplicate is module 1");
  assert.equal(groups[2]?.moduleNumber, 2, "(8) second duplicate is module 2");
  assert.equal(
    groups[2]?.moduleTitle,
    "Orbit and phases",
    "(8) module-2 card carries its own module title",
  );
}
assert.deepEqual(
  practiceGroupsForDisplay([
    {
      moduleNumber: 1,
      title: "Photosynthesis",
      practice: [{ conceptTitle: "Light reactions" }],
    },
  ]).map((g) => g.showModuleLabel),
  [false],
  "(8) a unique title never shows a module label (no visual change for normal guides)",
);
assert.deepEqual(
  practiceGroupsForDisplay([]),
  [],
  "(8) a guide with no modules has no practice groups",
);
assert.deepEqual(
  practiceGroupsForDisplay([
    {
      moduleNumber: 1,
      title: "Cells",
      practice: [
        { conceptTitle: "ORBIT and Phases" },
        { conceptTitle: "orbit and phases" },
      ],
    },
  ]).map((g) => g.showModuleLabel),
  [true, true],
  "(8) the duplicate check is case-insensitive, so same-module repeats flag too",
);

console.log("w31-job-f: all assertions passed");
