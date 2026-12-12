/**
 * Tests for lib/reviews.ts (Wave 38 Job B — Leave a Review).
 *
 * Run: npx tsx lib/reviews.test.ts
 * (Plain node:assert.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EMPTY_REVIEW_PROMPT_STATE,
  checkReviewSafety,
  deriveReviewRoleTag,
  filterGenuineReviews,
  isMissingReviewsTable,
  isTestReviewAccount,
  mergeReviewPromptState,
  praiseMarqueeMode,
  praiseStateFromFetch,
  readReviewPromptState,
  reviewAverage,
  reviewDisplayName,
  scoreReviewForPraise,
  selectFeaturedReviews,
  shouldShowReviewPrompt,
  testReviewAccountReason,
  validateReviewInput,
  writeReviewPromptState,
  type CuratableReview,
  type ReviewAuthorIdentity,
} from "./reviews";

// --- validateReviewInput ---------------------------------------------------

assert.strictEqual(validateReviewInput({ rating: 5, comment: "Great" }), null);
assert.ok(validateReviewInput({ rating: 0, comment: "" }));
assert.ok(validateReviewInput({ rating: 6, comment: "" }));
assert.ok(validateReviewInput({ rating: 4.5, comment: "" }));
assert.ok(validateReviewInput({ rating: 5, comment: "x".repeat(601) }));
// Star-only is allowed.
assert.strictEqual(validateReviewInput({ rating: 4, comment: "" }), null);

// --- safety filter: clean reviews pass -------------------------------------

for (const clean of [
  "",
  "Battle Arena made studying for my science test actually fun, and my score went up!",
  "Music Studio helped me practice my band piece every day this week.",
  "The 60-second Brain Dump shows me what I really remember before a quiz.",
  "Activate Study Mode keeps my whole class focused during homework time.",
  "Great app, helps a lot with homework.",
  "Shiitake mushrooms aside, the flashcards helped me learn biology vocabulary.",
  "My class loves the graphing calculator for algebra homework.",
]) {
  assert.deepStrictEqual(
    checkReviewSafety(clean),
    { ok: true },
    `clean review should pass: ${clean}`
  );
}

// --- safety filter: profanity, incl. leetspeak / spaced --------------------

for (const dirty of [
  "This app is shit for studying",
  "sh1t homework helper",
  "f u c k this study guide",
  "what a b!tch of a test, great app though",
  "damn good flashcards for my class",
]) {
  assert.deepStrictEqual(
    checkReviewSafety(dirty),
    { ok: false, reason: "profanity" },
    `profanity should block: ${dirty}`
  );
}

// --- safety filter: spam links ---------------------------------------------

for (const spam of [
  "Great study app, visit https://free-stuff.example.com now",
  "Love it! www.cheap-homework.example.org",
  "Best app ever, go to studysmartdeals.com for prizes",
]) {
  assert.deepStrictEqual(
    checkReviewSafety(spam),
    { ok: false, reason: "spam-link" },
    `spam link should block: ${spam}`
  );
}

// --- safety filter: personal contact info ----------------------------------

for (const contact of [
  "Great app, email me at kid123@example.com to study together",
  "Love the arena, text me at 555-123-4567",
  "My phone is 5551234567, great flashcards",
  "DM me on instagram @coolkid99, love this app",
  "text me for homework answers, best app",
]) {
  assert.deepStrictEqual(
    checkReviewSafety(contact),
    { ok: false, reason: "contact-info" },
    `contact info should block: ${contact}`
  );
}

// --- safety filter: off-topic jokes / gibberish ----------------------------

for (const junk of [
  "lol banana potato meme",
  "skibidi rizz gyatt sigma",
  "asdfghjkl qwerty zxcvbn",
  "buy buy buy buy buy buy",
  "purple elephant dances sideways quietly",
]) {
  assert.deepStrictEqual(
    checkReviewSafety(junk),
    { ok: false, reason: "off-topic" },
    `off-topic should block: ${junk}`
  );
}

// --- role derivation ---------------------------------------------------------

assert.deepStrictEqual(
  deriveReviewRoleTag({ membershipRole: "school_admin" }),
  { roleTag: "School Administrator", roleGroup: "leader" }
);
assert.deepStrictEqual(
  deriveReviewRoleTag({ onboardingRole: "administration" }),
  { roleTag: "School Administrator", roleGroup: "leader" }
);
assert.deepStrictEqual(
  deriveReviewRoleTag({ membershipRole: "tech_department" }),
  { roleTag: "School Tech Department", roleGroup: "leader" }
);
assert.deepStrictEqual(
  deriveReviewRoleTag({ membershipRole: "teacher", ageTier: "middle" }),
  { roleTag: "Classroom Teacher", roleGroup: "teacher" }
);
assert.deepStrictEqual(
  deriveReviewRoleTag({ siteVersion: "teacher" }),
  { roleTag: "Classroom Teacher", roleGroup: "teacher" }
);
// Membership wins over onboarding/site version: a student member
// cannot read as a teacher by flipping their site version.
assert.deepStrictEqual(
  deriveReviewRoleTag({
    membershipRole: "student",
    onboardingRole: "teacher",
    siteVersion: "teacher",
    ageTier: "middle",
  }),
  { roleTag: "Middle School Student", roleGroup: "student" }
);
assert.deepStrictEqual(
  deriveReviewRoleTag({ ageTier: "high" }),
  { roleTag: "High School AP Student", roleGroup: "student" }
);
assert.deepStrictEqual(
  deriveReviewRoleTag({ ageTier: "upper-elementary" }),
  { roleTag: "Elementary School Student", roleGroup: "student" }
);
assert.deepStrictEqual(
  deriveReviewRoleTag({ ageTier: "college-adult" }),
  { roleTag: "College Student", roleGroup: "student" }
);
// Exact grade only from a real grade value.
assert.deepStrictEqual(
  deriveReviewRoleTag({ ageTier: "middle", grade: 8 }),
  { roleTag: "8th Grade Student", roleGroup: "student" }
);
assert.deepStrictEqual(
  deriveReviewRoleTag({ ageTier: "high", grade: 11 }),
  { roleTag: "11th Grade Student", roleGroup: "student" }
);
// Music milestone → Band/Music Student (students only).
assert.deepStrictEqual(
  deriveReviewRoleTag({ ageTier: "middle", milestone: "music-studio" }),
  { roleTag: "Band/Music Student", roleGroup: "student" }
);
assert.deepStrictEqual(
  deriveReviewRoleTag({ membershipRole: "teacher", milestone: "music-studio" }),
  { roleTag: "Classroom Teacher", roleGroup: "teacher" }
);
// Nothing known → honest generic, never an invented grade/role.
assert.deepStrictEqual(deriveReviewRoleTag({}), {
  roleTag: "Student",
  roleGroup: "student",
});

// --- byline ------------------------------------------------------------------

assert.strictEqual(reviewDisplayName("Aarav Khanna"), "Aarav K.");
assert.strictEqual(reviewDisplayName("Mary Jane Watson"), "Mary W.");
assert.strictEqual(reviewDisplayName("Aarav"), "Aarav");
assert.strictEqual(reviewDisplayName(null, "signup83"), "signup83");
assert.strictEqual(reviewDisplayName("", ""), "Verified member");
assert.strictEqual(reviewDisplayName(null, null), "Verified member");

// --- curation scoring --------------------------------------------------------

const specific =
  "Battle Arena and the 60-second Brain Dump raised my test score in science class this week.";
const vague = "Great app, helps a lot.";
assert.ok(
  scoreReviewForPraise({ rating: 5, comment: specific }) >
    scoreReviewForPraise({ rating: 5, comment: vague }),
  "concrete feature/outcome mentions score higher"
);
assert.ok(
  scoreReviewForPraise({ rating: 5, comment: "Awesome!" }) <
    scoreReviewForPraise({ rating: 5, comment: vague }),
  "one-word reviews score low"
);
assert.ok(
  scoreReviewForPraise({ rating: 5, comment: specific }) >
    scoreReviewForPraise({ rating: 4, comment: specific }),
  "5-star beats 4-star at equal quality"
);

// --- curation selection ------------------------------------------------------

let seq = 0;
function review(partial: Partial<CuratableReview>): CuratableReview {
  seq += 1;
  return {
    id: `r${seq}`,
    rating: 5,
    comment:
      "Study guides and flashcards helped me learn faster and my grades improved this term.",
    displayName: "Test T.",
    roleTag: "Middle School Student",
    roleGroup: "student",
    schoolName: null,
    pinned: false,
    createdAt: `2026-12-${String(1 + (seq % 28)).padStart(2, "0")}T00:00:00Z`,
    status: "published",
    ...partial,
  };
}

// Blocked / hidden / star-only never feature — pinned or not.
{
  const featured = selectFeaturedReviews([
    review({ status: "blocked", pinned: true }),
    review({ status: "hidden", pinned: true }),
    review({ comment: "" }),
    review({ comment: "shit app for studying lol" }),
    review({}),
  ]);
  assert.strictEqual(featured.length, 1);
  assert.ok(!("status" in featured[0]), "public shape never carries status");
}

// 4-star fallback: only when fewer than 6 five-star qualify.
{
  const four = review({ rating: 4 });
  const five = Array.from({ length: 5 }, () => review({}));
  assert.ok(
    selectFeaturedReviews([...five, four]).some((r) => r.id === four.id),
    "4-star features when only 5 five-stars exist"
  );
  const six = Array.from({ length: 6 }, () => review({}));
  assert.ok(
    !selectFeaturedReviews([...six, four]).some((r) => r.id === four.id),
    "4-star does NOT feature once 6 five-stars exist"
  );
  // Pinned 4-star still wins — the founder's explicit override.
  const pinnedFour = review({ rating: 4, pinned: true });
  const withPin = selectFeaturedReviews([...six, pinnedFour]);
  assert.strictEqual(withPin[0].id, pinnedFour.id);
}

// Low ratings never feature unpinned.
{
  const featured = selectFeaturedReviews([
    review({ rating: 3 }),
    review({ rating: 1 }),
    review({ rating: 5 }),
  ]);
  assert.strictEqual(featured.length, 1);
  assert.strictEqual(featured[0].rating, 5);
}

// Role diversity: students, teachers, leaders round-robin instead
// of an all-student wall.
{
  const students = Array.from({ length: 6 }, () =>
    review({ roleGroup: "student" })
  );
  const teacher = review({
    roleGroup: "teacher",
    roleTag: "Classroom Teacher",
    comment: "Activate Study Mode keeps my classroom focused and homework completion is up.",
  });
  const leader = review({
    roleGroup: "leader",
    roleTag: "School Administrator",
    comment: "Our teachers use Study Kits weekly and student test scores improved school-wide.",
  });
  const featured = selectFeaturedReviews([...students, teacher, leader], 6);
  const groups = featured.map((r) => r.roleGroup);
  assert.ok(groups.includes("teacher"), "teacher in first 6");
  assert.ok(groups.includes("leader"), "leader in first 6");
  assert.ok(
    groups.indexOf("teacher") <= 2 && groups.indexOf("leader") <= 3,
    `diversity round-robin, got ${groups.join(",")}`
  );
}

// Limit honoured.
assert.strictEqual(
  selectFeaturedReviews(Array.from({ length: 20 }, () => review({})), 12)
    .length,
  12
);

// --- average: real published only, null when none ----------------------------

assert.strictEqual(reviewAverage([]), null);
assert.strictEqual(
  reviewAverage([
    { rating: 5, status: "blocked" },
    { rating: 1, status: "hidden" },
  ]),
  null
);
assert.deepStrictEqual(
  reviewAverage([
    { rating: 5, status: "published" },
    { rating: 4, status: "published" },
    { rating: 1, status: "hidden" },
  ]),
  { average: 4.5, count: 2 }
);

// --- praise wall state: honest empty, never invented -------------------------

assert.deepStrictEqual(praiseStateFromFetch({ loading: true }), {
  kind: "loading",
});
assert.deepStrictEqual(
  praiseStateFromFetch({ loading: false, needsMigration: true }),
  { kind: "not_ready" }
);
assert.deepStrictEqual(
  praiseStateFromFetch({ loading: false, featured: [], average: null }),
  { kind: "empty" }
);
{
  const state = praiseStateFromFetch({
    loading: false,
    featured: [],
    average: { average: 5, count: 1 },
  });
  assert.strictEqual(state.kind, "ready");
}

// --- once-per-account popup decision -----------------------------------------

const fresh = { ...EMPTY_REVIEW_PROMPT_STATE };
assert.strictEqual(
  shouldShowReviewPrompt({
    signedIn: true,
    milestone: "final-test",
    state: fresh,
  }),
  true
);
for (const milestone of [
  "final-test",
  "brain-dump",
  "music-studio",
  "teacher-first",
]) {
  assert.strictEqual(
    shouldShowReviewPrompt({ signedIn: true, milestone, state: fresh }),
    true,
    milestone
  );
}
assert.strictEqual(
  shouldShowReviewPrompt({
    signedIn: false,
    milestone: "final-test",
    state: fresh,
  }),
  false,
  "signed out never prompts"
);
assert.strictEqual(
  shouldShowReviewPrompt({
    signedIn: true,
    milestone: "guide-generated",
    state: fresh,
  }),
  false,
  "non-milestones never prompt"
);
assert.strictEqual(
  shouldShowReviewPrompt({
    signedIn: true,
    milestone: "brain-dump",
    state: fresh,
    activeStudying: true,
  }),
  false,
  "never during active studying/tests"
);
assert.strictEqual(
  shouldShowReviewPrompt({
    signedIn: true,
    milestone: "final-test",
    state: { ...fresh, shownAt: "2026-12-01T00:00:00Z" },
  }),
  false,
  "shown once = never again"
);
assert.strictEqual(
  shouldShowReviewPrompt({
    signedIn: true,
    milestone: "final-test",
    state: { ...fresh, dontAskAgain: true },
  }),
  false
);
assert.strictEqual(
  shouldShowReviewPrompt({
    signedIn: true,
    milestone: "final-test",
    state: { ...fresh, reviewed: true },
  }),
  false
);

// Merge: any silencing signal wins across devices.
assert.deepStrictEqual(
  mergeReviewPromptState(fresh, {
    shownAt: "2026-12-01T00:00:00Z",
    dontAskAgain: false,
    reviewed: false,
  }),
  { shownAt: "2026-12-01T00:00:00Z", dontAskAgain: false, reviewed: false }
);
assert.deepStrictEqual(mergeReviewPromptState(fresh, null), fresh);

// Local per-account storage round-trip; other accounts unaffected.
{
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  writeReviewPromptState(storage, "user-a", {
    shownAt: "2026-12-11T00:00:00Z",
    dontAskAgain: true,
    reviewed: false,
  });
  assert.deepStrictEqual(readReviewPromptState(storage, "user-a"), {
    shownAt: "2026-12-11T00:00:00Z",
    dontAskAgain: true,
    reviewed: false,
  });
  assert.deepStrictEqual(
    readReviewPromptState(storage, "user-b"),
    EMPTY_REVIEW_PROMPT_STATE
  );
  assert.deepStrictEqual(
    readReviewPromptState(null, "user-a"),
    EMPTY_REVIEW_PROMPT_STATE
  );
}

// --- missing table shapes ------------------------------------------------------

assert.strictEqual(isMissingReviewsTable({ code: "42P01" }), true);
assert.strictEqual(isMissingReviewsTable({ code: "PGRST205" }), true);
assert.strictEqual(
  isMissingReviewsTable({
    message: 'relation "public.reviews" does not exist',
  }),
  true
);
assert.strictEqual(
  isMissingReviewsTable({ code: "42501", message: "permission denied" }),
  false
);
assert.strictEqual(isMissingReviewsTable(null), false);

// --- genuine-review guard: test accounts never publish (Wave 43) ------------

// Disposable/throwaway email domains block, incl. subdomains and
// the QA shapes that actually reached the wall.
for (const email of [
  "grouptest-b1129@mailinator.com",
  "maya85tester@mailinator.com",
  "someone@inbox.mailinator.com",
  "kid@guerrillamail.com",
  "kid@sharklasers.com",
  "kid@10minutemail.com",
  "kid@temp-mail.org",
  "kid@yopmail.com",
  "kid@throwawaymail.com",
  "kid@maildrop.cc",
  "kid@example.com",
  "kid@school.test",
  "KID@MAILINATOR.COM",
]) {
  assert.strictEqual(
    testReviewAccountReason({ email }),
    "disposable-email",
    `disposable email should block: ${email}`
  );
}

// grouptest* / signup<digits> identities block on any domain, via
// email localpart, username, or display name.
for (const check of [
  { email: "grouptest-a1129@gmail.com" },
  { email: "grouptest1129@rivers.org" },
  { email: "signup83@gmail.com" },
  { email: "signup-52@outlook.com" },
  { username: "grouptest-b1129" },
  { username: "grouptest" },
  { username: "signup83" },
  { username: "SIGNUP72" },
  { username: "signup_65" },
  { displayName: "Grouptest B1129" },
  { displayName: "signup83" },
]) {
  assert.strictEqual(
    testReviewAccountReason(check),
    "test-identity",
    `test identity should block: ${JSON.stringify(check)}`
  );
}

// Genuine users are unaffected: ordinary providers, school
// domains, privacy mail, and names/usernames that merely resemble
// the test patterns. A real student named Maya — even maya85tester
// as a bare username — is never blocked on the name alone; QA
// accounts with such names carry disposable emails (caught above).
for (const check of [
  { email: "maya.k@gmail.com", username: "maya85tester", displayName: "Maya R." },
  { email: "student@rivers.org", username: "sam84tester", displayName: "Sam T." },
  { email: "teacher@weston.k12.ma.us", username: "lena87tester" },
  { email: "kid@outlook.com", username: "grouptester" },
  { email: "kid@icloud.com", username: "signupfan" },
  { email: "kid@proton.me", username: "signups2026" },
  { email: "aarav.khanna@gmail.com", username: "aarav", displayName: "Aarav K." },
  { username: "signup" },
  { displayName: "Group Tester" },
  { displayName: "Maya Tester" },
  {},
  { email: null, username: null, displayName: null },
]) {
  assert.strictEqual(
    isTestReviewAccount(check),
    false,
    `genuine account should pass: ${JSON.stringify(check)}`
  );
}

// Backstop filter: test-author reviews drop out before curation /
// averaging, pinned or not; genuine reviews stay; an unresolvable
// author with a genuine byline stays (lookup hiccup ≠ blank wall),
// but a test-pattern byline drops even without an author record.
{
  const rows = [
    { id: "genuine", userId: "u-genuine", displayName: "Aarav K.", rating: 5, status: "published" as const },
    { id: "qa-mailinator", userId: "u-qa", displayName: "Maya R.", rating: 5, status: "published" as const },
    { id: "qa-username", userId: "u-signup", displayName: "Verified member", rating: 5, status: "published" as const },
    { id: "qa-byline", userId: "u-unknown", displayName: "signup83", rating: 5, status: "published" as const },
    { id: "unknown-author", userId: "u-missing", displayName: "Priya S.", rating: 4, status: "published" as const },
  ];
  const authors = new Map<string, ReviewAuthorIdentity>([
    ["u-genuine", { email: "aarav@gmail.com", username: "aarav", displayName: "Aarav Khanna" }],
    ["u-qa", { email: "maya85tester@mailinator.com", username: "maya85tester", displayName: "Maya R" }],
    ["u-signup", { email: "kid@gmail.com", username: "signup83", displayName: null }],
  ]);
  const genuine = filterGenuineReviews(rows, authors);
  assert.deepStrictEqual(
    genuine.map((r) => r.id),
    ["genuine", "unknown-author"]
  );
  // The average over the filtered set never counts a test review.
  assert.deepStrictEqual(reviewAverage(genuine), { average: 4.5, count: 2 });
}

// --- praise marquee: never duplicate 1–2 real reviews (Wave 43) --------------

assert.strictEqual(praiseMarqueeMode(0), "empty");
assert.strictEqual(praiseMarqueeMode(1), "static");
assert.strictEqual(praiseMarqueeMode(2), "static");
assert.strictEqual(praiseMarqueeMode(3), "marquee");
assert.strictEqual(praiseMarqueeMode(12), "marquee");

// --- audit pins: no hardcoded/seeded reviews; guard wired in routes ----------
//
// Run from the worktree root (same convention as
// lib/schoolsPartner.test.ts). These pins keep placeholder
// testimonials from ever creeping back in and keep the submit /
// backstop guards wired where they belong.
{
  const root = process.cwd();
  const read = (rel: string) => readFileSync(join(root, rel), "utf8");
  const praiseSource = read("components/PraiseForStudySMART.tsx");
  const partnerSource = read("app/schools-partner/page.tsx");
  const reviewsSource = read("lib/reviews.ts");
  const routeSource = read("app/api/reviews/route.ts");
  const serverSource = read("lib/reviewsServer.ts");

  // No hardcoded review/testimonial objects in the wall, the
  // partner page, or the reviews module: no literal bylines, and
  // the wall's only data source is the real /api/reviews fetch.
  for (const [name, source] of [
    ["PraiseForStudySMART", praiseSource],
    ["schools-partner", partnerSource],
    ["lib/reviews", reviewsSource],
  ] as const) {
    assert.ok(
      !/displayName:\s*["']/.test(source),
      `${name} must not hardcode a reviewer byline`
    );
    assert.ok(
      !/roleTag:\s*["']/.test(source) || name === "lib/reviews",
      `${name} must not hardcode a testimonial role tag`
    );
  }
  assert.ok(
    praiseSource.includes("fetchPraise()"),
    "praise wall reads real reviews via fetchPraise"
  );
  assert.ok(
    partnerSource.includes("<PraiseForStudySMART />"),
    "schools-partner mirrors the same real wall, no own testimonials"
  );

  // Marquee duplication exists only inside the >=3 branch; the
  // 1–2 static row renders each card once, centered.
  const staticAt = praiseSource.indexOf('praiseMarqueeMode(state.featured.length) === "static"');
  const marqueeAt = praiseSource.indexOf('praiseMarqueeMode(state.featured.length) === "marquee"');
  const dupAt = praiseSource.indexOf("dup-${review.id}");
  assert.ok(staticAt >= 0 && marqueeAt > staticAt, "static branch before marquee branch");
  assert.ok(dupAt > marqueeAt, "card duplication only inside the marquee branch");
  assert.ok(
    praiseSource.includes("flex flex-wrap justify-center"),
    "static row is centered"
  );
  assert.ok(
    praiseSource.includes('aria-hidden="true"'),
    "marquee duplicate stays hidden from screen readers"
  );

  // POST guard: server-derived identity, plain 403, before any write.
  assert.ok(routeSource.includes("isTestReviewAccount({"), "POST guard wired");
  assert.ok(routeSource.includes("email: caller.email"), "guard uses auth-token email");
  assert.ok(routeSource.includes("TEST_ACCOUNT_REVIEW_MESSAGE"), "plain refusal message");
  assert.ok(routeSource.includes("status: 403"), "test-account refusal is a 403");
  assert.ok(
    serverSource.includes("data.user.email"),
    "caller email derived from the auth token, never the client"
  );

  // GET backstop: identities resolved server-side, filter applied
  // before curation AND averaging, and the public response never
  // carries user_id/email/username.
  const filterAt = routeSource.indexOf("filterGenuineReviews(rows, authors)");
  const featuredAt = routeSource.indexOf("selectFeaturedReviews(genuineRows)");
  const averageAt = routeSource.indexOf("reviewAverage(genuineRows)");
  assert.ok(filterAt >= 0 && featuredAt > filterAt, "backstop filters before curation");
  assert.ok(averageAt > filterAt, "backstop filters before averaging");
  assert.ok(
    routeSource.includes("resolveReviewAuthorIdentities"),
    "author identities resolved server-side"
  );
  assert.ok(
    !/NextResponse\.json\(\s*\{[^}]*\b(user_id|email|username)\b/.test(routeSource),
    "public response never carries author identity"
  );
}

console.log("reviews.test.ts: all assertions passed");
