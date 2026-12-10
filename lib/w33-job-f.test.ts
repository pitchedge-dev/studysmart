/**
 * Logic tests for Wave 33 Job F — the four smaller Dec 10 re-test
 * defects (deployment 6e27faf).
 *
 * Run: npx tsx lib/w33-job-f.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered, one section per item:
 *
 * (1) lib/onboarding.ts isApprovedMembershipStatus +
 *     shouldShowOnboarding — an approved school member must NOT see
 *     the "Your setup isn't finished yet" banner, even with
 *     onboarding incomplete (the Dec 10 re-test's signup68, an
 *     approved Student). The banner predicate itself was already
 *     right (shouldShowOnboarding suppresses on hasSchoolMembership);
 *     the bug was that the flag feeding it was only ever set in the
 *     /school-admin route branch, which a student never takes.
 *     These tests pin the predicate the detection effect now records
 *     for every role, and the banner composition for an approved
 *     student.
 * (2) lib/schoolSupabase.ts schoolTasksListState — the "From Your
 *     Teachers" empty state renders only after a load completed
 *     with zero tasks (same fix pattern as lib/groupChats.ts
 *     groupChatsListState, Waves 31–32).
 * (3) lib/finalTest.ts pickFinalTestQuestions — a repaired key
 *     carries its keyNote onto the sampled question, so the
 *     final-test results screen can render the "(corrected to match
 *     the working)" note next to the corrected value (the Dec 10
 *     re-test saw the corrected 1,800 m³ with no note).
 * (4) lib/school.ts portalLinksForRole — Executive for school_admin
 *     only, Tech for school_admin + tech_department, neither for
 *     teachers, students, or an unknown role.
 */

import assert from "node:assert";
import {
  isApprovedMembershipStatus,
  shouldShowOnboarding,
} from "./onboarding";
import { schoolTasksListState } from "./schoolSupabase";
import { pickFinalTestQuestions } from "./finalTest";
import { buildWorksheet } from "./worksheet";
import { portalLinksForRole } from "./school";

let checks = 0;
function check(name: string, fn: () => void) {
  checks += 1;
  fn();
  console.log(`ok ${checks} - ${name}`);
}

// --- (1) Approved membership suppresses the setup banner -------------------

check("isApprovedMembershipStatus: only the exact approved status counts", () => {
  assert.equal(isApprovedMembershipStatus("approved"), true);
  assert.equal(isApprovedMembershipStatus("pending"), false);
  assert.equal(isApprovedMembershipStatus("rejected"), false);
  assert.equal(isApprovedMembershipStatus(null), false);
  assert.equal(isApprovedMembershipStatus(undefined), false);
  assert.equal(isApprovedMembershipStatus(""), false);
  // The DB writes lowercase; a capitalised value must not count.
  assert.equal(isApprovedMembershipStatus("Approved"), false);
});

check("(1) an approved student with incomplete onboarding sees no setup banner", () => {
  // signup68: approved Student, onboarding_completed never written
  // (null), wizard skipped locally — the banner's
  // shouldShowOnboarding call with the membership flag set.
  assert.equal(
    shouldShowOnboarding(
      { onboarding_completed: null },
      { hasSchoolMembership: true },
    ),
    false,
  );
  assert.equal(
    shouldShowOnboarding(
      { onboarding_completed: false },
      { hasSchoolMembership: true },
    ),
    false,
  );
});

check("(1) the same student WITHOUT a known membership still gets the banner", () => {
  // The fix is the flag, not the predicate: with no membership
  // known, incomplete onboarding still shows the nudge — this is
  // the precondition the bug hid behind (the flag was never set
  // for students, so this branch fired for an approved member).
  assert.equal(
    shouldShowOnboarding(
      { onboarding_completed: null },
      { hasSchoolMembership: false },
    ),
    true,
  );
  assert.equal(
    shouldShowOnboarding({ onboarding_completed: false }),
    true,
  );
});

check("(1) completed onboarding never shows the banner, membership or not", () => {
  assert.equal(
    shouldShowOnboarding(
      { onboarding_completed: true },
      { hasSchoolMembership: true },
    ),
    false,
  );
  assert.equal(
    shouldShowOnboarding(
      { onboarding_completed: true },
      { hasSchoolMembership: false },
    ),
    false,
  );
});

// --- (2) "From Your Teachers" list state -----------------------------------

check("(2) loading beats empty: the first paint is never the empty state", () => {
  assert.equal(schoolTasksListState(true, 0), "loading");
  assert.equal(schoolTasksListState(true, 3), "loading");
});

check("(2) empty is only earned by a completed load with zero tasks", () => {
  assert.equal(schoolTasksListState(false, 0), "empty");
  assert.equal(schoolTasksListState(false, 1), "list");
  assert.equal(schoolTasksListState(false, 5), "list");
});

// --- (3) Corrected-note flag on final-test questions ------------------------

 // The Water Cycle runoff question, verbatim working from the Wave
// 26 Job D fixture: 60,000 m² × 0.060 = 3,600 m³; 50% runoff =
// 1,800 m³. The guide's key says 900 m³.
const Q6_WORKING =
  "The field covers 60,000 m² and the rainfall is 0.060 m, so " +
  "60,000 m² × 0.060 = 3,600 m³. 50% runoff = 1,800 m³.";
const Q6_QUESTION =
  "A field of 60,000 m² gets 0.060 m of rain and half runs off. How much water runs off?";
const Q6_OPTIONS = ["900 m³", "1,800 m³", "3,600 m³", "450 m³"];

function q6Guide(options: string[], correctAnswer: string, explanation?: string) {
  return {
    modules: [
      {
        title: "Water",
        practice: [
          {
            problems: [
              {
                question: Q6_QUESTION,
                options,
                correctAnswer,
                explanation,
              },
            ],
          },
        ],
      },
    ],
  };
}

check("(3) a repaired final-test key carries keyNote 'repaired'", () => {
  const picked = pickFinalTestQuestions(q6Guide(Q6_OPTIONS, "900 m³", Q6_WORKING), 20);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].correctAnswer, "1,800 m³");
  assert.equal(picked[0].keyNote, "repaired");
  // Parity: the worksheet serves the same corrected key with the
  // same note flag — the two surfaces must agree.
  const sheet = buildWorksheet("Water Cycle", q6Guide(Q6_OPTIONS, "900 m³", Q6_WORKING), "short");
  assert.equal(sheet.questions[0].answer, "1,800 m³");
  assert.equal(sheet.questions[0].keyNote, "repaired");
});

check("(3) a correct key carries no note flag", () => {
  const picked = pickFinalTestQuestions(q6Guide(Q6_OPTIONS, "1,800 m³", Q6_WORKING), 20);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].correctAnswer, "1,800 m³");
  assert.equal(picked[0].keyNote, undefined);
});

check("(3) a key with no explanation to repair against carries no note flag", () => {
  const picked = pickFinalTestQuestions(q6Guide(Q6_OPTIONS, "900 m³"), 20);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].correctAnswer, "900 m³");
  assert.equal(picked[0].keyNote, undefined);
});

check("(3) a mismatched unit carries keyNote 'mismatch', never a silent repair", () => {
  // "900 m²" against a working in m³: flagged, not rewritten — the
  // sampled key stays the model's own, and the flag says so.
  const picked = pickFinalTestQuestions(q6Guide(["900 m²", "1,800 m³", "3,600 m³", "450 m³"], "900 m²", Q6_WORKING), 20);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].correctAnswer, "900 m²");
  assert.equal(picked[0].keyNote, "mismatch");
});

// --- (4) Portal nav-link visibility by role -------------------------------

check("(4) school_admin sees both Executive and Tech links", () => {
  assert.deepEqual(portalLinksForRole("school_admin"), {
    executive: true,
    tech: true,
  });
});

check("(4) tech_department sees Tech only, never Executive", () => {
  assert.deepEqual(portalLinksForRole("tech_department"), {
    executive: false,
    tech: true,
  });
});

check("(4) teachers see neither portal link", () => {
  assert.deepEqual(portalLinksForRole("teacher"), {
    executive: false,
    tech: false,
  });
});

check("(4) students see neither portal link", () => {
  assert.deepEqual(portalLinksForRole("student"), {
    executive: false,
    tech: false,
  });
});

check("(4) an unknown role fails closed: no links", () => {
  assert.deepEqual(portalLinksForRole(null), {
    executive: false,
    tech: false,
  });
  assert.deepEqual(portalLinksForRole(undefined), {
    executive: false,
    tech: false,
  });
  assert.deepEqual(portalLinksForRole(""), {
    executive: false,
    tech: false,
  });
  assert.deepEqual(portalLinksForRole("superadmin"), {
    executive: false,
    tech: false,
  });
});

console.log(`\n${checks} checks passed`);
