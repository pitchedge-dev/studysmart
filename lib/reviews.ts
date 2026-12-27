/**
 * Leave a Review + "Praise for StudySMART" (Wave 38 Job B, Dec 11 2026).
 *
 * The rules that matter, in one place:
 *   - Reviews are REAL or they do not exist. Nothing in this module
 *     (or the UI built on it) invents a review, a testimonial, a star
 *     average, or a reviewer. Until migration 0058 is applied live
 *     AND real users submit reviews, every surface shows an honest
 *     empty / not-ready state with NO average badge.
 *   - The automatic popup asks ONCE per account, ever, and only at a
 *     milestone moment (after a Graded Final Test, a 60-Second Brain
 *     Dump, a Music Studio score of 85+/100, or a teacher's first
 *     Study Kit / Study Mode session) — never during active studying
 *     or a test. "Don't ask again" and a shown popup both silence it
 *     for good (per-account localStorage + the review_popup_state
 *     table when it exists). The manual "Leave a Review" links in
 *     Profile Settings and the footer always work.
 *   - The verified role tag and the "First name L." byline are
 *     DERIVED server-side from the real account (approved school
 *     membership role, onboarding role, age tier, profile name) —
 *     the reviewer never picks their own tag, so nobody can claim to
 *     be a teacher or an administrator they are not. The school name
 *     shows only when the account has an APPROVED membership there.
 *   - One review per account (unique user_id in 0058): no duplicate
 *     spam. A safety-blocked submission may be edited and resent —
 *     it was never public.
 *   - QA/test accounts can NEVER publish a review (Wave 43, owner
 *     order after a test-account review reached the wall): the
 *     submit route blocks known throwaway/test identities
 *     server-side (isTestReviewAccount below — disposable email
 *     domains, grouptest-prefixed / signup<digits> identities), and the
 *     public GET filters any such review out of BOTH the featured
 *     wall and the average as a backstop, pinned or not. Reviews
 *     are 100% genuine or they do not show.
 *   - Curation (selectFeaturedReviews): safety-blocked and
 *     founder-hidden reviews NEVER show; founder-pinned win; then
 *     5-star reviews, with 4-star reviews featured ONLY when fewer
 *     than 6 five-star reviews qualify; concrete feature/outcome
 *     mentions and a 60–220 character length score higher; the final
 *     order round-robins Students / Teachers / Leaders so the wall
 *     is not all one role.
 *
 * Submission requires sign-in (the tag/byline must come from a real
 * account, and one-per-account needs an identity). Signed-out
 * visitors can read the praise wall; the Leave a Review link asks
 * them to sign in first instead of accepting an anonymous review
 * with an unverifiable tag.
 */

import { getSupabase } from "./supabase";
import type { AgeTierId } from "./ageTier";

/**
 * The live table names (Wave 39 Job A root cause): migration 0058
 * was applied live as public.study_reviews +
 * public.review_popup_state, but the Wave 38 code queried
 * "reviews" / "review_prompt_state" — names that exist only in
 * the repo copy of 0058_reviews.sql. Every submit therefore hit
 * PostgREST PGRST205 (table not in schema cache) and the route
 * honestly-but-wrongly answered "Reviews aren't set up yet".
 * These constants are the ONLY place the names live now; every
 * route imports them, and migration
 * 0060_reviews_live_table_names.sql reconciles any environment
 * where 0058 created the old names (rename, grants, RLS, schema
 * reload) so code and database cannot drift apart again.
 */
export const REVIEWS_TABLE = "study_reviews";
export const REVIEW_POPUP_STATE_TABLE = "review_popup_state";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ReviewMilestone =
  | "final-test"
  | "brain-dump"
  | "music-studio"
  | "teacher-first";

export const REVIEW_MILESTONES: ReviewMilestone[] = [
  "final-test",
  "brain-dump",
  "music-studio",
  "teacher-first",
];

export function isReviewMilestone(value: unknown): value is ReviewMilestone {
  return (
    typeof value === "string" &&
    (REVIEW_MILESTONES as string[]).includes(value)
  );
}

/** published = public-eligible; blocked = safety filter (never public);
 *  hidden = founder hid it in /admin (never public). */
export type ReviewStatus = "published" | "blocked" | "hidden";

/** Diversity bucket for curation. Derived from the real role, below. */
export type ReviewRoleGroup = "student" | "teacher" | "leader";

/** One review as the public praise wall sees it. Never carries user_id. */
export type PublicReview = {
  id: string;
  rating: number;
  comment: string;
  displayName: string;
  roleTag: string;
  roleGroup: ReviewRoleGroup;
  schoolName: string | null;
  pinned: boolean;
  createdAt: string;
};

/** One review as the founder admin sees it (all statuses). */
export type AdminReview = PublicReview & {
  status: ReviewStatus;
  blockReason: string | null;
  milestone: ReviewMilestone | null;
};

export const REVIEW_QUESTION = "How is StudySMART helping you?";
export const REVIEW_COMMENT_PROMPT =
  "What is your favorite StudySMART feature or how has it helped your grades/classroom?";
export const MAX_REVIEW_COMMENT = 600;

/** Validate a submission before it is sent. Returns an error or null. */
export function validateReviewInput(args: {
  rating: number;
  comment: string;
}): string | null {
  if (!Number.isInteger(args.rating) || args.rating < 1 || args.rating > 5) {
    return "Pick a star rating first.";
  }
  if (args.comment.trim().length > MAX_REVIEW_COMMENT) {
    return `Keep your review under ${MAX_REVIEW_COMMENT} characters.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Safety filter — blocked reviews are stored as 'blocked' and NEVER
// shown publicly. The reviewer is told honestly and may edit + resend.
// ---------------------------------------------------------------------------

export type ReviewBlockReason =
  | "profanity"
  | "inappropriate"
  | "spam-link"
  | "contact-info"
  | "off-topic";

export type ReviewSafetyResult =
  | { ok: true }
  | { ok: false; reason: ReviewBlockReason };

const PROFANITY_WORDS = [
  "fuck", "shit", "bitch", "bastard", "damn", "crap", "dick",
  "pussy", "whore", "slut", "cunt", "asshole", "nigger", "nigga",
  "faggot", "retard",
];

const INAPPROPRIATE_WORDS = [
  "porn", "sexy", "nude", "naked", "erotic", "kill yourself",
  "suicide", "self-harm", "cut yourself", "shoot up",
];

/** Innocent words that contain a blocked substring — stripped before
 *  the squeezed-letters check so they never trip it. */
const INNOCENT_CONTAINERS = ["shiitake", "scunthorpe", "cocktail", "peacock"];

/** Leetspeak folding so "sh1t" / "f@ck" / "b!tch" read as the word. */
function foldLeetspeak(text: string): string {
  return text
    .toLowerCase()
    .replace(/0/g, "o")
    .replace(/1/g, "i")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/5/g, "s")
    .replace(/7/g, "t")
    .replace(/@/g, "a")
    .replace(/\$/g, "s")
    .replace(/!/g, "i");
}

function containsBlockedWord(folded: string, words: string[]): boolean {
  for (const word of words) {
    const pattern = new RegExp(
      `\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`,
      "i"
    );
    if (pattern.test(folded)) return true;
  }
  // Squeezed check: "f u c k" / "s.h.i.t" / "shiiit" — letters only,
  // repeated letters collapsed, then substring. Only for words long
  // enough that a substring hit is meaningful.
  let squeezed = folded.replace(/[^a-z]/g, "");
  for (const innocent of INNOCENT_CONTAINERS) {
    squeezed = squeezed.split(innocent).join("");
  }
  const collapsed = squeezed.replace(/(.)\1+/g, "$1");
  for (const word of words) {
    if (word.includes(" ") || word.includes("-")) continue;
    const target = word.replace(/(.)\1+/g, "$1");
    if (target.length >= 4 && collapsed.includes(target)) return true;
  }
  return false;
}

/** Words that make a comment plausibly ABOUT StudySMART / school /
 *  learning. A comment with none of these (and real length) is an
 *  off-topic joke or spam, not a review. Deliberately broad — the
 *  filter exists to keep junk off a kids' praise wall, not to judge
 *  writing quality. */
const RELEVANCE_WORDS = [
  "studysmart", "study", "learn", "grade", "grades", "test", "quiz",
  "guide", "homework", "class", "classroom", "teacher", "student",
  "school", "music", "arena", "brain", "calculator", "flashcard",
  "flashcards", "score", "exam", "subject", "math", "science",
  "history", "english", "biology", "chemistry", "physics", "band",
  "orchestra", "choir", "instrument", "practice", "memorize",
  "remember", "understand", "help", "helps", "helped", "helpful",
  "app", "feature", "great", "love", "amazing", "awesome", "best",
  "excellent", "fantastic", "good", "useful", "recommend", "fun",
  "easy", "faster", "better", "improved", "raised", "stars",
  "star", "use", "using", "used", "daily", "every", "day", "week",
  "kids", "daughter", "son", "child", "children", "lesson",
  "assignment", "project", "reading", "writing", "vocabulary",
  "spanish", "french", "algebra", "geometry", "calculus",
];

const JOKE_MARKERS = [
  "lol", "lmao", "haha", "hahaha", "meme", "joke", "jk", "rofl",
  "banana", "potato", "skibidi", "rizz", "gyatt", "sigma",
];

/**
 * Is this comment safe to show on the public praise wall?
 * Star-only reviews (empty comment) are safe — they just never get
 * featured. Checks, in order: spam links, personal contact info,
 * profanity (incl. leetspeak / spaced letters), inappropriate
 * content, off-topic jokes / gibberish.
 */
export function checkReviewSafety(comment: string): ReviewSafetyResult {
  const text = comment.trim();
  if (!text) return { ok: true };
  const lower = text.toLowerCase();

  // Personal contact info first (an email contains a domain, and
  // the contact message is the more specific one): email,
  // phone-like digit runs, social handles / "text me" invitations.
  // Never publish a child's contact.
  if (
    /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(text) ||
    /(?:\+?1[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?){2}\d{4}\b/.test(text) ||
    /\b\d{7,}\b/.test(text.replace(/[\s.-]/g, "")) ||
    /\b(instagram|snapchat|tiktok|whatsapp|telegram|discord)\b[^.]{0,30}@/i.test(
      text
    ) ||
    /\b(text|call|dm|message|email) me\b/i.test(text) ||
    /\bmy (phone|number|email|snap|insta|ig) is\b/i.test(text)
  ) {
    return { ok: false, reason: "contact-info" };
  }

  // Spam links: any URL or bare domain. A praise wall for kids never
  // needs a link, and links are the spam vector.
  if (
    /https?:\/\//i.test(text) ||
    /\bwww\./i.test(text) ||
    /\b[a-z0-9-]+\.(com|net|org|io|gg|xyz|info|biz|co|me|tv|link|click|top|site|online)\b/i.test(
      text
    )
  ) {
    return { ok: false, reason: "spam-link" };
  }

  const folded = foldLeetspeak(text);
  if (containsBlockedWord(folded, PROFANITY_WORDS)) {
    return { ok: false, reason: "profanity" };
  }
  if (containsBlockedWord(folded, INAPPROPRIATE_WORDS)) {
    return { ok: false, reason: "inappropriate" };
  }

  // Off-topic jokes / gibberish: joke markers with zero relevance,
  // no relevance words at all in a real-length comment, repeated-word
  // spam, or letter salad with almost no vowels.
  const words = lower.match(/[a-z']+/g) ?? [];
  const relevant = words.some((w) => RELEVANCE_WORDS.includes(w));
  const joking = words.some((w) => JOKE_MARKERS.includes(w));
  if (joking && !relevant) return { ok: false, reason: "off-topic" };
  if (!relevant && words.length >= 4) return { ok: false, reason: "off-topic" };
  if (words.length >= 5) {
    const counts = new Map<string, number>();
    for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
    const maxRepeat = Math.max(...counts.values());
    if (maxRepeat / words.length > 0.6) {
      return { ok: false, reason: "off-topic" };
    }
  }
  const letters = lower.replace(/[^a-z]/g, "");
  if (letters.length >= 12) {
    const vowels = (letters.match(/[aeiou]/g) ?? []).length;
    if (vowels / letters.length < 0.12) {
      return { ok: false, reason: "off-topic" };
    }
  }

  return { ok: true };
}

/** Plain-words explanation shown to a reviewer whose comment was
 *  blocked — honest, specific, and invites an edit. */
export function reviewBlockMessage(reason: ReviewBlockReason): string {
  switch (reason) {
    case "profanity":
    case "inappropriate":
      return "Your review has language we can't show publicly. Edit it and send again — your stars are saved either way.";
    case "spam-link":
      return "Reviews can't include links. Remove the link and send again.";
    case "contact-info":
      return "Reviews can't include personal contact info like emails, phone numbers, or social handles. Remove it and send again.";
    case "off-topic":
      return "That doesn't look like it's about StudySMART. Tell us what feature helped you, and send again.";
  }
}

// ---------------------------------------------------------------------------
// Genuine-review guard — QA/test accounts never publish (Wave 43).
//
// Owner order (Dec 12): every public review must be 100% genuine;
// a QA test account's review reached the praise wall, so test
// identities are now blocked at submit time AND filtered out of
// the public wall/average as a backstop. The identity checked here
// is ALWAYS derived server-side (auth email from the session token,
// username/display name from the profile row) — never anything the
// client sends. This module only holds the pure pattern decision.
//
// What counts as a test account, deliberately conservative so a
// genuine student is never blocked:
//   - Email on a known disposable/throwaway domain (list below —
//     well-known public disposable-inbox services only, plus the
//     RFC-reserved example.* domains, which can never receive mail
//     and so can never be a real person's account). Subdomains of
//     a listed domain count. Ordinary providers (Gmail, Outlook,
//     iCloud, Proton, school domains…) are NOT listed and pass.
//   - A grouptest* identity: email localpart, username, or display
//     name starting "grouptest" followed by a separator, a digit,
//     or nothing (grouptest-b1129, grouptest1129). "grouptester"
//     is a different word and passes.
//   - A signup<digits> identity, exact-ish: signup83, signup-52.
//     "signup", "signupfan", "signups2026" pass.
// A username like maya85tester is NOT blocked on its own — a real
// student named Maya must never be refused; QA accounts using such
// names have always carried disposable-domain emails, which the
// domain rule catches.
// ---------------------------------------------------------------------------

/** Known disposable/throwaway email domains. Exact domain or any
 *  subdomain matches. Keep this to well-known public disposable
 *  inbox services (plus RFC-reserved example.*) — never a general
 *  mail provider a real student or teacher might use. */
export const TEST_REVIEW_EMAIL_DOMAINS: readonly string[] = [
  "mailinator.com",
  "guerrillamail.com",
  "guerrillamail.net",
  "guerrillamail.org",
  "guerrillamail.biz",
  "guerrillamail.info",
  "guerrillamail.de",
  "guerrillamailblock.com",
  "sharklasers.com",
  "grr.la",
  "10minutemail.com",
  "10minutemail.net",
  "temp-mail.org",
  "tempmail.com",
  "tempmail.net",
  "yopmail.com",
  "yopmail.fr",
  "yopmail.net",
  "throwawaymail.com",
  "maildrop.cc",
  "mailnesia.com",
  "trashmail.com",
  "dispostable.com",
  "fakeinbox.com",
  "mintemail.com",
  "mytemp.email",
  "tempinbox.com",
  "emailondeck.com",
  "mohmal.com",
  "inboxkitten.com",
  "getnada.com",
  // RFC 2606 reserved — undeliverable by definition, so no genuine
  // account can ever be behind one.
  "example.com",
  "example.org",
  "example.net",
];

/** grouptest, grouptest-b1129, grouptest1129, grouptest_a — but not
 *  grouptester / grouptesting (a letter right after "grouptest"
 *  makes it a different word). */
const GROUPTEST_IDENTITY_RE = /^grouptest(?:[-_.]|[0-9]|$)/;
/** signup83, signup-52, signup_72 — exact-ish, nothing after the
 *  digits. */
const SIGNUP_IDENTITY_RE = /^signup[-_.]?[0-9]+$/;

function isTestIdentityToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const normalized = token.trim().toLowerCase();
  if (!normalized) return false;
  return (
    GROUPTEST_IDENTITY_RE.test(normalized) ||
    SIGNUP_IDENTITY_RE.test(normalized)
  );
}

export type TestReviewAccountCheck = {
  /** Auth email, derived server-side from the session token. */
  email?: string | null;
  /** Profile username, read server-side. */
  username?: string | null;
  /** Profile display name (or the review's byline snapshot). */
  displayName?: string | null;
};

export type TestReviewAccountReason = "disposable-email" | "test-identity";

/**
 * Why this account counts as a QA/test account for review
 * purposes, or null when it looks genuine. Pure — the routes feed
 * it server-derived identity only.
 */
export function testReviewAccountReason(
  check: TestReviewAccountCheck
): TestReviewAccountReason | null {
  const email = (check.email ?? "").trim().toLowerCase();
  if (email.includes("@")) {
    const at = email.lastIndexOf("@");
    const localpart = email.slice(0, at).split("+")[0];
    const domain = email.slice(at + 1).replace(/\.$/, "");
    if (
      domain &&
      TEST_REVIEW_EMAIL_DOMAINS.some(
        (listed) => domain === listed || domain.endsWith(`.${listed}`)
      )
    ) {
      return "disposable-email";
    }
    // Reserved/undeliverable TLDs (RFC 2606): .test, .invalid,
    // .localhost can never be a real person's mailbox.
    if (/\.(test|invalid|localhost)$/.test(domain)) {
      return "disposable-email";
    }
    if (isTestIdentityToken(localpart)) return "test-identity";
  }
  if (isTestIdentityToken(check.username)) return "test-identity";
  // Display names carry spaces: "Grouptest B1129" reads as the
  // grouptest-b1129 identity; "Group Tester" and "Maya R." do not
  // match anything.
  const displayToken = (check.displayName ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-");
  if (isTestIdentityToken(displayToken)) return "test-identity";
  return null;
}

export function isTestReviewAccount(
  check: TestReviewAccountCheck
): boolean {
  return testReviewAccountReason(check) !== null;
}

/** Plain-words refusal shown to a test account that tries to
 *  publish a review. Nothing is saved as published. */
export const TEST_ACCOUNT_REVIEW_MESSAGE =
  "Reviews can't be published from test or throwaway accounts. Sign in with your real school or personal account to leave a review.";

/** Server-side author identity for the public-wall backstop. Held
 *  only on the server — emails/usernames never enter the public
 *  response (see filterGenuineReviews). */
export type ReviewAuthorIdentity = {
  email: string | null;
  username: string | null;
  displayName: string | null;
};

/**
 * Backstop for the public wall + average: drop every review whose
 * author is a known test account, pinned or not, BEFORE curation
 * and averaging. `authorsByUserId` is resolved server-side (auth
 * email via the service role, username/display name from profiles);
 * the review's own byline snapshot is checked too, so a
 * grouptest-prefixed / signup<digits> byline is caught even when the author
 * lookup came back empty. A row whose author simply could not be
 * resolved (lookup unavailable) and whose byline looks genuine is
 * kept — the submit-time guard is the airtight line for new
 * reviews, and this filter must never blank the wall for real
 * reviewers because a lookup hiccuped.
 */
export function filterGenuineReviews<
  T extends { userId?: string | null; displayName: string },
>(rows: T[], authorsByUserId: Map<string, ReviewAuthorIdentity>): T[] {
  return rows.filter((row) => {
    const author = row.userId ? authorsByUserId.get(row.userId) : undefined;
    if (
      author &&
      isTestReviewAccount({
        email: author.email,
        username: author.username,
        displayName: author.displayName,
      })
    ) {
      return false;
    }
    return !isTestReviewAccount({ displayName: row.displayName });
  });
}

// ---------------------------------------------------------------------------
// Verified role tag + byline — derived from the real account only.
// ---------------------------------------------------------------------------

export type ReviewIdentityInput = {
  /** Approved school membership role, when one exists. Wins over all. */
  membershipRole?: string | null;
  /** Onboarding role (student/teacher/administration/tech_department). */
  onboardingRole?: string | null;
  /** Site version the account uses (student/teacher/free). */
  siteVersion?: string | null;
  ageTier?: AgeTierId | string | null;
  /** Exact grade, only when a real source provides it (none today —
   *  never guessed from the tier). */
  grade?: number | null;
  /** The milestone that prompted the review, when known. A student
   *  reviewing right after an 85+ Music Studio score is a real
   *  Band/Music Student; the tag says so. */
  milestone?: ReviewMilestone | null;
};

function ordinal(n: number): string {
  const suffix =
    n % 100 >= 11 && n % 100 <= 13
      ? "th"
      : n % 10 === 1
        ? "st"
        : n % 10 === 2
          ? "nd"
          : n % 10 === 3
            ? "rd"
            : "th";
  return `${n}${suffix}`;
}

/**
 * The verified role tag for a review. Priority: approved membership
 * role → onboarding role → site version → student by age tier.
 * Examples: "8th Grade Student" (only with a real grade),
 * "Middle School Student", "High School AP Student",
 * "Classroom Teacher", "School Administrator", "Band/Music Student".
 */
export function deriveReviewRoleTag(input: ReviewIdentityInput): {
  roleTag: string;
  roleGroup: ReviewRoleGroup;
} {
  const role =
    input.membershipRole ?? input.onboardingRole ?? null;
  if (role === "school_admin" || role === "administration") {
    return { roleTag: "School Administrator", roleGroup: "leader" };
  }
  if (role === "tech_department") {
    return { roleTag: "School Tech Department", roleGroup: "leader" };
  }
  if (role === "teacher" || (role === null && input.siteVersion === "teacher")) {
    return { roleTag: "Classroom Teacher", roleGroup: "teacher" };
  }
  // Student (explicit, or the honest default for an individual learner).
  if (input.milestone === "music-studio") {
    return { roleTag: "Band/Music Student", roleGroup: "student" };
  }
  if (
    typeof input.grade === "number" &&
    Number.isInteger(input.grade) &&
    input.grade >= 1 &&
    input.grade <= 12
  ) {
    return {
      roleTag: `${ordinal(input.grade)} Grade Student`,
      roleGroup: "student",
    };
  }
  switch (input.ageTier) {
    case "early-elementary":
    case "upper-elementary":
      return { roleTag: "Elementary School Student", roleGroup: "student" };
    case "middle":
      return { roleTag: "Middle School Student", roleGroup: "student" };
    case "high":
      return { roleTag: "High School AP Student", roleGroup: "student" };
    case "college-adult":
      return { roleTag: "College Student", roleGroup: "student" };
    default:
      return { roleTag: "Student", roleGroup: "student" };
  }
}

/**
 * "Aarav K." — first name + last initial, from the profile display
 * name (falling back to the username). A single-word name stays as
 * that word; no name at all reads "Verified member" — a label, not
 * an invented person.
 */
export function reviewDisplayName(
  displayName: string | null | undefined,
  username?: string | null
): string {
  const raw = (displayName ?? "").trim() || (username ?? "").trim();
  if (!raw) return "Verified member";
  const parts = raw.split(/\s+/).filter(Boolean);
  const first = parts[0];
  if (parts.length === 1) return first;
  const lastInitial = parts[parts.length - 1].replace(/[^A-Za-z]/g, "")[0];
  return lastInitial ? `${first} ${lastInitial.toUpperCase()}.` : first;
}

// ---------------------------------------------------------------------------
// Curation — which real reviews the praise wall features, in what order.
// ---------------------------------------------------------------------------

/** Concrete feature / outcome mentions that make a review specific
 *  and credible. Each distinct hit boosts the score. */
const FEATURE_PATTERNS: RegExp[] = [
  /music studio/i,
  /battle arena/i,
  /brain dump/i,
  /graphing calculator/i,
  /\bcalculator\b/i,
  /study mode/i,
  /study kit/i,
  /flashcards?/i,
  /homework (helper|help)/i,
  /final test/i,
  /study guide/i,
  /raised (my|our|the) (test |quiz )?(score|grade)/i,
  /improved (my|our|the) (score|grade|grades)/i,
  /(test|quiz) score/i,
  /my grades? (went up|improved|rose)/i,
  /hint-only/i,
  /60-second|60 second/i,
];

/** Quality score for featuring. Higher is better; only ever compared
 *  within the eligible pool (see selectFeaturedReviews). */
export function scoreReviewForPraise(review: {
  rating: number;
  comment: string;
}): number {
  let score = review.rating === 5 ? 50 : review.rating === 4 ? 30 : review.rating * 4;
  const comment = review.comment.trim();
  const length = comment.length;
  const wordCount = comment ? comment.split(/\s+/).length : 0;
  if (length >= 60 && length <= 220) score += 25;
  else if ((length >= 40 && length < 60) || (length > 220 && length <= 320)) score += 12;
  else if (length >= 20 && length < 40) score += 5;
  if (wordCount <= 2) score -= 40; // one-word reviews never feature well
  if (length > 400) score -= 20; // walls of text don't read on a card
  let featureHits = 0;
  for (const pattern of FEATURE_PATTERNS) {
    if (pattern.test(comment)) featureHits++;
  }
  score += Math.min(featureHits * 8, 32);
  return score;
}

export type CuratableReview = PublicReview & { status: ReviewStatus };

/**
 * Pick the featured reviews for the praise wall.
 *   - Only published, safety-passing, commented reviews can feature.
 *     Blocked/hidden never show, pinned or not.
 *   - Founder-pinned reviews come first, in score order — pinning is
 *     the founder's explicit override (it can feature a 4-star even
 *     when 6+ five-stars exist).
 *   - Otherwise 5-star only; 4-star reviews join the pool ONLY when
 *     fewer than 6 five-star reviews qualify.
 *   - The unpinned remainder round-robins Students → Teachers →
 *     Leaders (each group internally by score) for role diversity.
 */
export function selectFeaturedReviews(
  reviews: CuratableReview[],
  limit = 12
): PublicReview[] {
  const eligible = reviews.filter(
    (r) =>
      r.status === "published" &&
      r.comment.trim().length > 0 &&
      checkReviewSafety(r.comment).ok
  );
  const byScore = (a: CuratableReview, b: CuratableReview) =>
    scoreReviewForPraise(b) - scoreReviewForPraise(a) ||
    b.createdAt.localeCompare(a.createdAt) ||
    a.id.localeCompare(b.id);

  const pinned = eligible.filter((r) => r.pinned).sort(byScore);
  const unpinned = eligible.filter((r) => !r.pinned);
  const fiveStar = unpinned.filter((r) => r.rating === 5);
  const pool =
    fiveStar.length >= 6
      ? fiveStar
      : unpinned.filter((r) => r.rating >= 4);

  const groups: Record<ReviewRoleGroup, CuratableReview[]> = {
    student: pool.filter((r) => r.roleGroup === "student").sort(byScore),
    teacher: pool.filter((r) => r.roleGroup === "teacher").sort(byScore),
    leader: pool.filter((r) => r.roleGroup === "leader").sort(byScore),
  };
  const ordered: CuratableReview[] = [...pinned];
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const group of ["student", "teacher", "leader"] as ReviewRoleGroup[]) {
      const next = groups[group].shift();
      if (next) {
        ordered.push(next);
        progressed = true;
      }
    }
  }
  return ordered.slice(0, Math.max(0, limit)).map(toPublicReview);
}

function toPublicReview(r: CuratableReview): PublicReview {
  return {
    id: r.id,
    rating: r.rating,
    comment: r.comment,
    displayName: r.displayName,
    roleTag: r.roleTag,
    roleGroup: r.roleGroup,
    schoolName: r.schoolName,
    pinned: r.pinned,
    createdAt: r.createdAt,
  };
}

/**
 * The live average over REAL published reviews only — blocked and
 * hidden reviews never count, and with no published reviews the
 * average is null (the UI shows no badge rather than a fake one).
 */
export function reviewAverage(
  reviews: Array<{ rating: number; status: ReviewStatus }>
): { average: number; count: number } | null {
  const published = reviews.filter((r) => r.status === "published");
  if (published.length === 0) return null;
  const sum = published.reduce((acc, r) => acc + r.rating, 0);
  return {
    average: Math.round((sum / published.length) * 10) / 10,
    count: published.length,
  };
}

// ---------------------------------------------------------------------------
// Praise wall state — honest empty / not-ready, never invented praise.
// ---------------------------------------------------------------------------

export type PraiseWallState =
  | { kind: "loading" }
  | { kind: "not_ready" }
  | { kind: "error" }
  | { kind: "empty" }
  | {
      kind: "ready";
      featured: PublicReview[];
      average: { average: number; count: number } | null;
    };

/** Fewest featured reviews for the auto-scrolling marquee. Below
 *  this the wall is a static centered row: a marquee duplicates its
 *  cards for the seamless loop, and duplicating one or two real
 *  reviews makes a single review look like many — exactly the
 *  inflated-praise look the genuine-review rule forbids. */
export const PRAISE_MARQUEE_MIN_FEATURED = 3;

export type PraiseMarqueeMode = "empty" | "static" | "marquee";

/** How the featured row renders for a given featured count:
 *  0 = honest empty state, 1–2 = static centered row (each review
 *  shown exactly once), 3+ = marquee loop. */
export function praiseMarqueeMode(featuredCount: number): PraiseMarqueeMode {
  if (featuredCount <= 0) return "empty";
  if (featuredCount < PRAISE_MARQUEE_MIN_FEATURED) return "static";
  return "marquee";
}

export function praiseStateFromFetch(args: {
  loading: boolean;
  needsMigration?: boolean;
  error?: boolean;
  featured?: PublicReview[];
  average?: { average: number; count: number } | null;
}): PraiseWallState {
  if (args.loading) return { kind: "loading" };
  if (args.needsMigration) return { kind: "not_ready" };
  if (args.error) return { kind: "error" };
  const featured = args.featured ?? [];
  const average = args.average ?? null;
  // No real reviews yet (or none that can feature and no average to
  // show honestly) — the empty state, never placeholder praise.
  if (featured.length === 0 && average === null) return { kind: "empty" };
  return { kind: "ready", featured, average };
}

// ---------------------------------------------------------------------------
// The once-per-account milestone popup.
// ---------------------------------------------------------------------------

export const REVIEW_MILESTONE_EVENT = "studysmart:review-milestone";

/**
 * Announce a milestone moment (final test submitted, brain dump
 * saved, Music Studio 85+, teacher's first Study Kit / Study Mode).
 * ReviewPromptHost listens and decides — this never opens anything
 * by itself, and it is only ever called AFTER the activity finished,
 * never during studying or a test.
 */
export function announceReviewMilestone(milestone: ReviewMilestone): void {
  try {
    window.dispatchEvent(
      new CustomEvent(REVIEW_MILESTONE_EVENT, { detail: { milestone } })
    );
  } catch {
    // A milestone announcement never blocks the activity that earned it.
  }
}

export type ReviewPromptState = {
  /** ISO time the automatic popup was shown, or null. */
  shownAt: string | null;
  dontAskAgain: boolean;
  reviewed: boolean;
};

export const EMPTY_REVIEW_PROMPT_STATE: ReviewPromptState = {
  shownAt: null,
  dontAskAgain: false,
  reviewed: false,
};

/**
 * Should the automatic popup open for this milestone? Only when the
 * user is signed in, has not reviewed, has never been shown the
 * popup, has not said "Don't ask again", and is not actively
 * studying / mid-test. Once per account, ever.
 */
export function shouldShowReviewPrompt(args: {
  signedIn: boolean;
  milestone: unknown;
  state: ReviewPromptState;
  activeStudying?: boolean;
}): boolean {
  if (!args.signedIn) return false;
  if (!isReviewMilestone(args.milestone)) return false;
  if (args.activeStudying) return false;
  if (args.state.reviewed || args.state.dontAskAgain) return false;
  if (args.state.shownAt) return false;
  return true;
}

/** Merge local + server prompt state: any silencing signal wins, so a
 *  popup shown on one device never re-asks on another once the
 *  server row exists. */
export function mergeReviewPromptState(
  a: ReviewPromptState,
  b: ReviewPromptState | null | undefined
): ReviewPromptState {
  if (!b) return a;
  return {
    shownAt: a.shownAt ?? b.shownAt,
    dontAskAgain: a.dontAskAgain || b.dontAskAgain,
    reviewed: a.reviewed || b.reviewed,
  };
}

type PromptStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

export function reviewPromptStorageKey(userId: string): string {
  return `studysmart-review-prompt:${userId}`;
}

export function readReviewPromptState(
  storage: PromptStorage | null,
  userId: string | null
): ReviewPromptState {
  if (!storage || !userId) return { ...EMPTY_REVIEW_PROMPT_STATE };
  try {
    const raw = storage.getItem(reviewPromptStorageKey(userId));
    if (!raw) return { ...EMPTY_REVIEW_PROMPT_STATE };
    const parsed = JSON.parse(raw) as Partial<ReviewPromptState>;
    return {
      shownAt: typeof parsed.shownAt === "string" ? parsed.shownAt : null,
      dontAskAgain: parsed.dontAskAgain === true,
      reviewed: parsed.reviewed === true,
    };
  } catch {
    return { ...EMPTY_REVIEW_PROMPT_STATE };
  }
}

export function writeReviewPromptState(
  storage: PromptStorage | null,
  userId: string | null,
  state: ReviewPromptState
): void {
  if (!storage || !userId) return;
  try {
    storage.setItem(reviewPromptStorageKey(userId), JSON.stringify(state));
  } catch {
    // Storage unavailable — the server row (when 0058 is live) is
    // the durable copy; never block the user on localStorage.
  }
}

export function localReviewStorage(): PromptStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Missing-table detection (same two shapes as lib/feedback.ts).
//
// NARROW on purpose (Wave 39 Job A): "Reviews aren't set up yet"
// is only honest when a review table genuinely does not exist —
// Postgres 42P01 (undefined_table) or PostgREST PGRST205 (table
// absent from the schema cache). Everything else is a real error
// and must surface as a plain retry message, never not-set-up:
// 42501 (grant/RLS), 23505 (duplicate), 23514 (check constraint),
// 42703 / PGRST204 (missing COLUMN — schema drift, not a missing
// table), PGRST116 (no rows), network failures, etc. The
// message-only fallback additionally requires one of OUR table
// names, so an unrelated relation error can never masquerade as
// reviews-not-set-up.
// ---------------------------------------------------------------------------

const REVIEW_TABLE_NAME_RE =
  /\b(?:study_reviews|review_popup_state|review_prompt_state|reviews)\b/i;

export function isMissingReviewsTable(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  if (error.code === "42P01" || error.code === "PGRST205") {
    // The code says "a table is missing". When PostgREST/Postgres
    // also names the table, it must be one of ours; a bare code
    // with no table named can only come from the review-table
    // query this check guards.
    return !message || REVIEW_TABLE_NAME_RE.test(message);
  }
  if (!REVIEW_TABLE_NAME_RE.test(message)) return false;
  return (
    /relation .* does not exist/i.test(message) ||
    /could not find the table .* in the schema cache/i.test(message)
  );
}

/**
 * Server-log shape for a review DB error: code + message only.
 * Never log `details`/`hint` — PostgREST details can carry row
 * values (user ids, comment text); code + message is enough to
 * tell a grant gap (42501) from schema drift (42703/PGRST204)
 * from a genuinely missing table (42P01/PGRST205) in the logs.
 */
export function reviewDbErrorLog(
  error: { code?: string; message?: string } | null | undefined
): { code: string; message: string } {
  return {
    code: typeof error?.code === "string" && error.code ? error.code : "unknown",
    message:
      typeof error?.message === "string" && error.message
        ? error.message
        : "no message",
  };
}

// ---------------------------------------------------------------------------
// Client helpers — talk to the API routes, never straight to Supabase.
// ---------------------------------------------------------------------------

async function sessionToken(): Promise<string | null> {
  try {
    const session = await getSupabase()?.auth.getSession();
    return session?.data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

export type SubmitReviewResult =
  | { ok: true; status: "published" }
  | { ok: false; blocked: true; reason: ReviewBlockReason; message: string }
  | { ok: false; needsMigration: true; message: string }
  | { ok: false; alreadyReviewed: true; message: string }
  | { ok: false; message: string };

/** Send one review to the server. Never throws. */
export async function submitReview(args: {
  rating: number;
  comment: string;
  milestone?: ReviewMilestone | null;
  showSchool?: boolean;
}): Promise<SubmitReviewResult> {
  const validation = validateReviewInput(args);
  if (validation) return { ok: false, message: validation };
  const accessToken = await sessionToken();
  if (!accessToken) {
    return {
      ok: false,
      message: "Sign in first — reviews carry your verified role tag.",
    };
  }
  try {
    const res = await fetch("/api/reviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rating: args.rating,
        comment: args.comment.trim(),
        milestone: args.milestone ?? undefined,
        showSchool: args.showSchool === true,
        accessToken,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      status?: string;
      blocked?: boolean;
      reason?: ReviewBlockReason;
      needsMigration?: boolean;
      alreadyReviewed?: boolean;
      error?: string;
    };
    if (res.ok && data.ok) return { ok: true, status: "published" };
    if (data.blocked && data.reason) {
      return {
        ok: false,
        blocked: true,
        reason: data.reason,
        message: data.error ?? reviewBlockMessage(data.reason),
      };
    }
    if (data.needsMigration) {
      return {
        ok: false,
        needsMigration: true,
        message:
          data.error ??
          "Reviews aren't set up yet — please try again later.",
      };
    }
    if (data.alreadyReviewed) {
      return {
        ok: false,
        alreadyReviewed: true,
        message: data.error ?? "You've already left a review — thank you!",
      };
    }
    return {
      ok: false,
      message:
        typeof data.error === "string" && data.error
          ? data.error
          : "Could not send your review. Try again.",
    };
  } catch {
    return {
      ok: false,
      message: "Could not reach StudySMART. Check your connection and try again.",
    };
  }
}

export type PraiseFetchResult =
  | {
      ok: true;
      featured: PublicReview[];
      average: { average: number; count: number } | null;
    }
  | { ok: false; needsMigration: true }
  | { ok: false; message: string };

/** Read the curated praise wall. Never throws, never invents rows. */
export async function fetchPraise(): Promise<PraiseFetchResult> {
  try {
    // Wave 102: never leave grey skeletons forever — a hung/slow
    // reviews endpoint (seen signed-out on Friends) must resolve to
    // the honest error/empty state within a few seconds.
    const res = await fetch("/api/reviews", {
      signal: AbortSignal.timeout(6000),
    });
    const data = (await res.json().catch(() => ({}))) as {
      featured?: PublicReview[];
      average?: { average: number; count: number } | null;
      needsMigration?: boolean;
      error?: string;
    };
    if (res.ok && Array.isArray(data.featured)) {
      return {
        ok: true,
        featured: data.featured,
        average: data.average ?? null,
      };
    }
    if (data.needsMigration) return { ok: false, needsMigration: true };
    return {
      ok: false,
      message:
        typeof data.error === "string" && data.error
          ? data.error
          : "Could not load reviews.",
    };
  } catch {
    return { ok: false, message: "Could not load reviews." };
  }
}

export type MyReviewState = {
  signedIn: boolean;
  hasReviewed: boolean;
  promptState: ReviewPromptState;
  needsMigration: boolean;
};

/** The signed-in account's review/prompt state from the server.
 *  Signed out or table-not-applied both degrade honestly: the host
 *  falls back to the per-account localStorage state. Never throws. */
export async function fetchMyReviewState(): Promise<MyReviewState> {
  const accessToken = await sessionToken();
  if (!accessToken) {
    return {
      signedIn: false,
      hasReviewed: false,
      promptState: { ...EMPTY_REVIEW_PROMPT_STATE },
      needsMigration: false,
    };
  }
  try {
    const res = await fetch("/api/reviews/me", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "state", accessToken }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      signedIn?: boolean;
      hasReviewed?: boolean;
      promptState?: ReviewPromptState;
      needsMigration?: boolean;
    };
    return {
      signedIn: data.signedIn === true,
      hasReviewed: data.hasReviewed === true,
      promptState: data.promptState ?? { ...EMPTY_REVIEW_PROMPT_STATE },
      needsMigration: data.needsMigration === true,
    };
  } catch {
    return {
      signedIn: true,
      hasReviewed: false,
      promptState: { ...EMPTY_REVIEW_PROMPT_STATE },
      needsMigration: false,
    };
  }
}

/** Persist "popup shown" / "Don't ask again" to the account row
 *  (best-effort: localStorage is written by the caller either way). */
export function recordReviewPromptState(args: {
  shown?: boolean;
  dontAskAgain?: boolean;
  milestone?: ReviewMilestone | null;
}): void {
  void (async () => {
    const accessToken = await sessionToken();
    if (!accessToken) return;
    try {
      await fetch("/api/reviews/me", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "prompt-state",
          shown: args.shown === true,
          dontAskAgain: args.dontAskAgain === true,
          milestone: args.milestone ?? undefined,
          accessToken,
        }),
      });
    } catch {
      // Best-effort — the local per-account state already silences
      // this device; the server row catches the next one.
    }
  })();
}
