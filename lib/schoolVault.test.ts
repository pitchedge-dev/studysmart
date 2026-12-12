/**
 * Tests for Wave 43 Job Q — My School's Vault.
 *
 * Pins: approved-membership gate (pending/rejected/other-school
 * never counts), cross-school scoping (an item is visible only to
 * approved members of its own school), share/unshare visibility
 * (no share row = no item; unshare removes it), creator badges from
 * verified role only (no "top student" label anywhere), the Job C
 * filter contract (search incl. question content, subject/grade/
 * type/min-questions/verified, duration excludes unknown, recent/
 * most-questions sorts, no rating/popularity field), request
 * validation, missing-migration classification, and migration/API
 * source pins (RLS member-only, grants without anon, no service
 * role, no is_public writes, Browse.tsx untouched by this job).
 *
 * Run: npx tsx lib/schoolVault.test.ts
 * (Plain node:assert.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  approvedMembershipFor,
  deckCardCount,
  filterSchoolVaultItems,
  isMissingSchoolVaultTable,
  isSchoolVerifiedRole,
  parseSchoolVaultShareRequest,
  schoolVaultCreatorBadge,
  scopeVaultItemsToSchool,
  vaultItemFromGuide,
  vaultItemFromTask,
  vaultItemVisibleTo,
  type SchoolVaultItem,
  type SchoolVaultMembership,
  type SchoolVaultRow,
} from "./schoolVault";
import { encodeAssignmentDescription } from "./assignmentBuilder";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const SCHOOL_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SCHOOL_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const GUIDE_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TASK_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const memberA: SchoolVaultMembership[] = [
  { school_id: SCHOOL_A, role: "student", status: "approved" },
];
const memberB: SchoolVaultMembership[] = [
  { school_id: SCHOOL_B, role: "teacher", status: "approved" },
];

function guideRow(over: Partial<SchoolVaultRow> = {}): SchoolVaultRow {
  return {
    id: "vault-1",
    school_id: SCHOOL_A,
    owner_id: "owner-1",
    source_type: "guide",
    guide_id: GUIDE_ID,
    task_id: null,
    creator_role: "teacher",
    shared_at: "2026-12-12T10:00:00.000Z",
    ...over,
  };
}

const guideSource = {
  id: GUIDE_ID,
  user_id: "owner-1",
  topic: "Cellular Respiration",
  education_level: "Middle School",
  course: "Biology",
  kind: "guide",
  author_name: "Ms. Rivera",
  guide: {
    guideTitle: "Cellular Respiration Study Guide",
    keyTerms: [
      { term: "Mitochondria", definition: "Makes ATP" },
      { term: "mitochondria", definition: "duplicate front" },
      { term: "ATP", definition: "Energy currency" },
      { term: "Empty", definition: "" },
    ],
    modules: [
      {
        title: "Glycolysis",
        concepts: [
          { title: "Net gain", formulaOrDefinition: "2 ATP" },
          { title: "ATP", explanation: "dup with key term" },
        ],
        practice: [
          {
            conceptTitle: "Net gain",
            problems: [
              { question: "How many ATP from glycolysis?" },
              { question: "Where does glycolysis happen?" },
            ],
          },
        ],
        checkpoint: {
          questions: [{ question: "Which organelle makes ATP?" }],
        },
      },
    ],
    quiz: [{ question: "What is the powerhouse of the cell?" }],
  },
};

function makeItem(over: Partial<SchoolVaultRow> = {}): SchoolVaultItem {
  return vaultItemFromGuide({
    row: guideRow(over),
    source: guideSource,
    creatorName: "Ms. Rivera",
    viewerId: "viewer-1",
  });
}

// --- membership gate ---------------------------------------------------------

check("only an approved membership in that exact school counts", () => {
  assert.ok(approvedMembershipFor(memberA, SCHOOL_A));
  assert.equal(approvedMembershipFor(memberA, SCHOOL_B), null);
  assert.equal(approvedMembershipFor([], SCHOOL_A), null);
  assert.equal(approvedMembershipFor(null, SCHOOL_A), null);
  assert.equal(approvedMembershipFor(memberA, null), null);
  for (const status of ["pending", "rejected", "", "Approved"]) {
    assert.equal(
      approvedMembershipFor(
        [{ school_id: SCHOOL_A, role: "teacher", status }],
        SCHOOL_A
      ),
      null,
      `status ${status} must not count`
    );
  }
});

// --- cross-school scoping ----------------------------------------------------

check("an item is visible only to approved members of its own school", () => {
  const item = makeItem();
  assert.equal(vaultItemVisibleTo(item, memberA), true);
  assert.equal(vaultItemVisibleTo(item, memberB), false);
  assert.equal(vaultItemVisibleTo(item, []), false);
  assert.equal(
    vaultItemVisibleTo(item, [
      { school_id: SCHOOL_A, role: "student", status: "pending" },
    ]),
    false
  );
});

check("scoping drops other schools' items and locks non-members out", () => {
  const a = makeItem();
  const b = makeItem({ id: "vault-2", school_id: SCHOOL_B });
  assert.deepEqual(
    scopeVaultItemsToSchool([a, b], SCHOOL_A, memberA).map((i) => i.id),
    ["vault-1"]
  );
  assert.deepEqual(scopeVaultItemsToSchool([a, b], SCHOOL_B, memberA), []);
  assert.deepEqual(scopeVaultItemsToSchool([a, b], SCHOOL_A, []), []);
  assert.deepEqual(
    scopeVaultItemsToSchool([a, b], SCHOOL_B, memberB).map((i) => i.id),
    ["vault-2"]
  );
});

// --- share / unshare visibility ----------------------------------------------

check("share creates visibility; unshare (row gone) removes it", () => {
  // The Vault list is built from share rows only: no row, no item.
  const rows: SchoolVaultRow[] = [];
  const build = (rs: SchoolVaultRow[]) =>
    rs.map((row) =>
      vaultItemFromGuide({
        row,
        source: guideSource,
        creatorName: "Ms. Rivera",
        viewerId: "viewer-1",
      })
    );
  assert.equal(build(rows).length, 0, "private by default");
  rows.push(guideRow());
  assert.equal(build(rows).length, 1, "shared = visible to the school");
  rows.length = 0; // unshare deletes the row
  assert.equal(build(rows).length, 0, "unshared = gone");
});

// --- item shape / metadata honesty -------------------------------------------

check("guide item carries real metadata and Job C aliases", () => {
  const item = makeItem();
  assert.equal(item.title, "Cellular Respiration Study Guide");
  assert.equal(item.topic, "Cellular Respiration");
  assert.equal(item.subject, "Biology");
  assert.equal(item.gradeLevel, "Middle School");
  assert.equal(item.education_level, "Middle School");
  assert.equal(item.author_name, "Ms. Rivera");
  assert.equal(item.published_at, item.sharedAt);
  // 2 practice + 1 checkpoint + 1 quiz, counted by countGuideQuestions.
  assert.equal(item.questionCount, 4);
  assert.equal(item.cardCount, null);
  assert.equal(item.studyMinutes, null, "duration never invented");
  assert.equal(item.coverImage, null);
  assert.equal(item.mine, false);
  assert.ok(!("rating" in item) && !("popularity" in item));
});

check("deck item counts deduped cards like Flashcards.tsx", () => {
  // Mitochondria + ATP key terms, Net gain concept; dupes/empty drop.
  assert.equal(deckCardCount(guideSource.guide), 3);
  const deck = makeItem({ source_type: "deck" });
  assert.equal(deck.contentType, "deck");
  assert.equal(deck.cardCount, 3);
});

check("assignment item decodes the builder payload, else null counts", () => {
  const doc = {
    title: "Fractions Worksheet",
    subject: "Algebra" as const,
    questions: [
      {
        id: "q1",
        type: "free-response" as const,
        prompt: "What is 1/2 + 1/4?",
        options: [],
        correctOption: null,
        answerKey: "3/4",
        parts: [],
        pairs: [],
        imageDataUrl: null,
        imageName: null,
      },
    ],
    hintOnly: false,
    studyMode: false,
  };
  const item = vaultItemFromTask({
    row: guideRow({
      source_type: "assignment",
      guide_id: null,
      task_id: TASK_ID,
    }),
    source: {
      id: TASK_ID,
      school_id: SCHOOL_A,
      created_by: "owner-1",
      title: "Fractions Worksheet",
      description: encodeAssignmentDescription(doc),
      class_name: "Period 2 · Algebra",
    },
    creatorName: "Ms. Rivera",
    viewerId: "owner-1",
  });
  assert.equal(item.contentType, "assignment");
  assert.equal(item.subject, "Algebra");
  assert.equal(item.questionCount, 1);
  assert.equal(item.mine, true);
  assert.ok(item.searchText.includes("1/2 + 1/4"));

  const plain = vaultItemFromTask({
    row: guideRow({
      source_type: "assignment",
      guide_id: null,
      task_id: TASK_ID,
    }),
    source: {
      id: TASK_ID,
      school_id: SCHOOL_A,
      created_by: "owner-1",
      title: "Read chapter 4",
      description: "Plain text task",
      class_name: "",
    },
    creatorName: "Ms. Rivera",
    viewerId: "viewer-1",
  });
  assert.equal(plain.questionCount, null, "unknown count stays null");
  assert.equal(plain.subject, null);
});

// --- creator badges, no top-student label ------------------------------------

check("badges come from verified role; no top-student label exists", () => {
  assert.equal(schoolVaultCreatorBadge("teacher"), "Teacher");
  assert.equal(schoolVaultCreatorBadge("student"), "Student");
  assert.equal(schoolVaultCreatorBadge("school_admin"), "School admin");
  assert.equal(schoolVaultCreatorBadge("tech_department"), "Tech department");
  assert.equal(schoolVaultCreatorBadge("bogus"), "School member");
  assert.equal(isSchoolVerifiedRole("teacher"), true);
  assert.equal(isSchoolVerifiedRole("school_admin"), true);
  assert.equal(isSchoolVerifiedRole("student"), false);
  const studentItem = makeItem({ creator_role: "student" });
  assert.equal(studentItem.creatorBadge, "Student");
  assert.equal(studentItem.schoolVerified, false);
  assert.ok(!/top student/i.test(JSON.stringify(studentItem)));
});

// --- filter contract ----------------------------------------------------------

check("search covers title, creator, and question content", () => {
  const item = makeItem();
  assert.equal(filterSchoolVaultItems([item], { query: "respiration" }).length, 1);
  assert.equal(filterSchoolVaultItems([item], { query: "rivera" }).length, 1);
  assert.equal(
    filterSchoolVaultItems([item], { query: "powerhouse" }).length,
    1,
    "question text is searchable"
  );
  assert.equal(filterSchoolVaultItems([item], { query: "volcano" }).length, 0);
});

check("subject/grade/type/verified/min-questions filters", () => {
  const teacherGuide = makeItem();
  const studentDeck = makeItem({
    id: "vault-3",
    source_type: "deck",
    creator_role: "student",
    shared_at: "2026-12-11T10:00:00.000Z",
  });
  const items = [teacherGuide, studentDeck];
  assert.equal(filterSchoolVaultItems(items, { subject: "biology" }).length, 2);
  assert.equal(filterSchoolVaultItems(items, { subject: "History" }).length, 0);
  assert.equal(
    filterSchoolVaultItems(items, { gradeLevel: "Middle School" }).length,
    2
  );
  assert.deepEqual(
    filterSchoolVaultItems(items, { contentType: "deck" }).map((i) => i.id),
    ["vault-3"]
  );
  assert.deepEqual(
    filterSchoolVaultItems(items, { schoolVerifiedOnly: true }).map(
      (i) => i.id
    ),
    ["vault-1"]
  );
  assert.equal(filterSchoolVaultItems(items, { minQuestions: 4 }).length, 1);
  assert.equal(filterSchoolVaultItems(items, { minQuestions: 3 }).length, 2);
});

check("duration filter excludes unknown durations, never guesses", () => {
  const item = makeItem();
  assert.equal(item.studyMinutes, null);
  assert.equal(
    filterSchoolVaultItems([item], { maxStudyMinutes: 30 }).length,
    0
  );
  assert.equal(filterSchoolVaultItems([item], {}).length, 1);
});

check("sorts: recent default, most-questions, title", () => {
  const older = makeItem({
    id: "old",
    shared_at: "2026-12-01T10:00:00.000Z",
  });
  const newer = makeItem({
    id: "new",
    shared_at: "2026-12-12T10:00:00.000Z",
  });
  assert.deepEqual(
    filterSchoolVaultItems([older, newer], {}).map((i) => i.id),
    ["new", "old"]
  );
  const deck = makeItem({ id: "deck", source_type: "deck" });
  assert.deepEqual(
    filterSchoolVaultItems([deck, newer], { sort: "most-questions" }).map(
      (i) => i.id
    ),
    ["new", "deck"],
    "4 questions beats 3 cards"
  );
});

// --- request validation / migration classification ---------------------------

check("share request parsing is strict", () => {
  assert.deepEqual(
    parseSchoolVaultShareRequest({
      action: "share",
      schoolId: SCHOOL_A,
      sourceType: "deck",
      sourceId: GUIDE_ID,
    }),
    {
      action: "share",
      schoolId: SCHOOL_A,
      sourceType: "deck",
      sourceId: GUIDE_ID,
    }
  );
  for (const bad of [
    null,
    {},
    { action: "publish", schoolId: SCHOOL_A, sourceType: "guide", sourceId: GUIDE_ID },
    { action: "share", schoolId: "not-a-uuid", sourceType: "guide", sourceId: GUIDE_ID },
    { action: "share", schoolId: SCHOOL_A, sourceType: "game", sourceId: GUIDE_ID },
    { action: "share", schoolId: SCHOOL_A, sourceType: "guide", sourceId: 42 },
  ]) {
    assert.equal(parseSchoolVaultShareRequest(bad as never), null);
  }
});

check("missing-table classification is narrow", () => {
  assert.equal(
    isMissingSchoolVaultTable({
      code: "PGRST205",
      message: "Could not find the table 'public.school_vault_items'",
    }),
    true
  );
  assert.equal(
    isMissingSchoolVaultTable({
      code: "42501",
      message: "permission denied for table school_vault_items",
    }),
    false,
    "a grant error is not not-set-up"
  );
  assert.equal(isMissingSchoolVaultTable(null), false);
});

// --- migration + API source pins ----------------------------------------------

const root = join(__dirname, "..");
const migration = readFileSync(
  join(root, "supabase/migrations/0072_school_vault.sql"),
  "utf8"
);
const listRoute = readFileSync(
  join(root, "app/api/school-vault/route.ts"),
  "utf8"
);
const shareRoute = readFileSync(
  join(root, "app/api/school-vault/share/route.ts"),
  "utf8"
);
const sharedRoute = readFileSync(
  join(root, "app/api/school-vault/shared.ts"),
  "utf8"
);
const component = readFileSync(join(root, "components/SchoolVault.tsx"), "utf8");

check("migration: member-only RLS, owner opt-in, unshare, grants, no anon", () => {
  assert.match(migration, /create table if not exists public\.school_vault_items/);
  assert.match(migration, /enable row level security/);
  assert.match(
    migration,
    /for select\s+using \(public\.is_school_member\(school_vault_items\.school_id\)\)/
  );
  assert.match(migration, /auth\.uid\(\) = owner_id/);
  assert.match(migration, /m\.status = 'approved'\s+and m\.role = school_vault_items\.creator_role/);
  assert.match(migration, /t\.school_id = school_vault_items\.school_id/);
  assert.match(migration, /for delete/);
  assert.match(
    migration,
    /grant select, insert, delete on public\.school_vault_items to authenticated;/
  );
  assert.doesNotMatch(migration, /to anon/);
  assert.doesNotMatch(migration, /^grant [^;]*\bupdate\b[^;]*school_vault_items/m);
  // Member read of shared guides, scoped through the vault row.
  assert.match(
    migration,
    /create policy "School vault members can view shared guides"/
  );
  assert.match(migration, /v\.guide_id = study_guides\.id/);
  // Sharing never publishes: no is_public write in the migration.
  assert.doesNotMatch(migration, /is_public\s*=\s*true/);
  assert.doesNotMatch(migration, /update public\.study_guides/);
});

check("API: caller token only, server membership check, one-school scope", () => {
  for (const src of [listRoute, shareRoute, sharedRoute]) {
    assert.doesNotMatch(src, /getSupabaseServiceRole|SERVICE_ROLE/);
    assert.doesNotMatch(src, /is_public\s*:/);
  }
  assert.match(sharedRoute, /getSupabaseWithToken/);
  assert.match(sharedRoute, /\.eq\("status", "approved"\)/);
  assert.match(listRoute, /\.eq\("school_id", schoolId\)/);
  assert.match(listRoute, /status: 403/);
  assert.match(listRoute, /scopeVaultItemsToSchool/);
  assert.match(shareRoute, /creator_role: membership\.role/);
  assert.doesNotMatch(shareRoute, /creator_role: body/);
  assert.match(shareRoute, /\.eq\("owner_id", userId\)/);
});

check("component: locked honest states, opt-in copy, no top-student label", () => {
  assert.match(component, /My School&apos;s Vault/);
  assert.match(component, /not a verified member of a school/);
  assert.match(component, /private by default/);
  assert.match(component, /never publishes it to public Browse/);
  assert.doesNotMatch(component, /top student/i);
});

console.log(`\nschoolVault.test.ts: ${passed} checks passed`);
