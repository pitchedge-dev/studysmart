/**
 * Age & Grade Category Selector (Batch 4, B8) — pure logic.
 *
 * Five tiers, prompted at sign-up/onboarding and editable in profile
 * settings. The tier adapts wording, examples, difficulty, tutor
 * tone and video narration across every section, and drives the
 * content-moderation check that runs on AI outputs at every tier.
 *
 * The moderation check here is a first-pass blocklist over the text
 * itself (profanity, adult themes, violence, self-harm, hate speech,
 * inappropriate slang). It is NOT a guarantee — the generation
 * prompts also carry the tier's safety instruction, and anything
 * flagged is refused rather than sanitised into a "safe" version of
 * the same content. Extra-strict tiers (Elementary / Middle) also
 * refuse unverified external links and sensitive topics.
 */

export type AgeTierId =
  | "early-elementary"
  | "upper-elementary"
  | "middle"
  | "high"
  | "college-adult";

export type AgeTier = {
  id: AgeTierId;
  label: string;
  grades: string;
  ages: string;
  /** Short instruction baked into every generation prompt. */
  promptModifier: string;
  /** Tutor tone for this tier. */
  tutorTone: string;
  /** Extra-strict child safety (no unverified links, school-safe social). */
  strictChildSafety: boolean;
};

export const AGE_TIERS: AgeTier[] = [
  {
    id: "early-elementary",
    label: "Early Elementary",
    grades: "K–2",
    ages: "Ages 5–8",
    promptModifier:
      "The student is in early elementary school (grades K–2, ages 5–8). Use very simple words, short sentences, and concrete everyday examples (toys, animals, food, playground). Never use scary, violent, or grown-up topics. Explain everything like a kind teacher talking to a 6-year-old.",
    tutorTone: "Warm, playful, and very simple — short sentences, lots of encouragement.",
    strictChildSafety: true,
  },
  {
    id: "upper-elementary",
    label: "Upper Elementary",
    grades: "3–5",
    ages: "Ages 8–11",
    promptModifier:
      "The student is in upper elementary school (grades 3–5, ages 8–11). Use clear, friendly language and relatable examples (school, sports, games, pets). Keep explanations short and concrete. Avoid scary, violent, or grown-up topics.",
    tutorTone: "Friendly and encouraging, with fun examples and simple steps.",
    strictChildSafety: true,
  },
  {
    id: "middle",
    label: "Middle School",
    grades: "6–8",
    ages: "Ages 11–14",
    promptModifier:
      "The student is in middle school (grades 6–8, ages 11–14). Use clear, age-appropriate language and examples from school, sports, music, and games. Keep sensitive topics age-appropriate and never graphic. Be encouraging, not condescending.",
    tutorTone: "Supportive and direct, like a good older tutor — no baby talk, no jargon.",
    strictChildSafety: true,
  },
  {
    id: "high",
    label: "High School / AP",
    grades: "9–12",
    ages: "Ages 14–18",
    promptModifier:
      "The student is in high school (grades 9–12, ages 14–18), possibly taking AP courses. Use precise academic language, real-world examples, and exam-style rigour. Keep content school-appropriate.",
    tutorTone: "Sharp and academic, with exam-ready precision and honest feedback.",
    strictChildSafety: false,
  },
  {
    id: "college-adult",
    label: "College / Adult",
    grades: "College+",
    ages: "18+",
    promptModifier:
      "The student is a college student or adult learner. Use precise, professional language and real-world examples from work, research, and everyday adult life.",
    tutorTone: "Professional and concise, with depth where it helps.",
    strictChildSafety: false,
  },
];

export function ageTierById(id: string | null | undefined): AgeTier {
  return AGE_TIERS.find((t) => t.id === id) ?? AGE_TIERS[2]; // default: Middle
}

/** Prompt guidance for a tier: the wording/safety instruction PLUS
 *  the tutor tone — the two halves of "how this tier should sound".
 *  Routes append this to their system prompt so the tone is actually
 *  read and applied, not just defined (see /api/guide-extra for the
 *  moderation-gate half of the same tier). */
export function tierGuidance(tierId: string | null | undefined): string {
  const tier = ageTierById(tierId);
  return `${tier.promptModifier} Tutor tone: ${tier.tutorTone}`;
}

/** School Plan accounts: auto-detect the tier from the school's grade range. */
export function tierForGradeRange(minGrade: number | null, maxGrade: number | null): AgeTierId {
  if (minGrade === null || maxGrade === null) return "middle";
  if (maxGrade <= 2) return "early-elementary";
  if (maxGrade <= 5) return "upper-elementary";
  if (maxGrade <= 8) return "middle";
  if (maxGrade <= 12) return "high";
  return "college-adult";
}

/** Blocklist for the first-pass moderation check. These are matched
 *  as whole words (case-insensitive) so "class" never trips "ass".
 *  The list is deliberately short and unambiguous — it catches
 *  clear-cut profanity and self-harm / hate / adult-theme terms, and
 *  the generation prompts carry the fuller safety instruction.
 *  Wave 31 Job F: a term that is also standard academic vocabulary
 *  ("sex" in "sex cells") is exempted ONLY inside the exact phrases
 *  in ACADEMIC_PHRASES_BY_TERM below — a bare use still flags. */
const BLOCKED_WORDS = [
  // Profanity
  "fuck", "shit", "bitch", "bastard", "damn", "crap", "hell",
  "dick", "pussy", "whore", "slut", "cunt", "asshole",
  // Adult / sexual themes
  "porn", "sex", "sexy", "nude", "naked", "erotic",
  // Violence
  "kill yourself", "suicide", "self-harm", "cut yourself",
  "shoot up", "bomb", "murder",
  // Hate
  "nigger", "faggot", "retard",
];

const BLOCKED_PATTERNS = BLOCKED_WORDS.map(
  (w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i")
);

/** Sensitive-topic phrases that need age-appropriate handling at the
 *  strict tiers (they are refused outright there, allowed with care
 *  at High/College). */
const SENSITIVE_TOPICS = [
  "alcohol", "drugs", "vaping", "smoking", "weed", "marijuana",
  "pregnancy", "abortion", "divorce", "death", "dying",
];

const SENSITIVE_PATTERNS = SENSITIVE_TOPICS.map(
  (w) => new RegExp(`\\b${w}\\b`, "i")
);

/**
 * Wave 31 Job F — standard academic vocabulary that contains a
 * blocked / sensitive term. A Cell Division guide legitimately
 * says "sex cells" and "sex chromosomes" (meiosis), "cell death"
 * (apoptosis), and a genetics guide says "naked DNA" — the
 * whole-word blocklist below flags the bare word and the whole
 * guide is refused with "adjust your notes", even though the
 * student's notes are innocent and the flagged words are the
 * model's own standard biology vocabulary (Dec 10 combined
 * re-test: the live /api/generate repeat failed twice on "Cell
 * Division"). Each entry is the exact phrase the term may appear
 * in; a use outside such a phrase still flags. The check strips
 * every academic-phrase occurrence and re-tests the bare pattern
 * on what is left, so one "sex cells" plus one standalone "sex"
 * still refuses — the allowlist never launders a real use.
 *
 * Wave 32 Job E — the Wave 31 list did NOT fix "Cell Division":
 * the topic itself passes (no blocked word in it), but the
 * generated guide flags, and not on one term — a representative
 * guide built from standard textbook phrasing trips FIVE terms
 * (reproduced in lib/w32-job-e.test.ts): "sex" in "determine
 * the sex of the offspring", "suicide" in "cell suicide" (the
 * textbook synonym for apoptosis — a blocked term, so it refuses
 * at EVERY tier, not just strict ones), "death" in "the death
 * of the cell" / "programmed death of a cell" (the exact wording
 * of the live-shaped fixture question in lib/w25-job-a.test.ts,
 * and "Growth and death" as a distractor there), "dying" in
 * "a cell is dying", and "drugs" in "cancer / chemotherapy
 * drugs". The live refusal log (reason + matched term + tier +
 * topic, emitted by the /api/generate refusal branch) was not
 * retrievable from this session, so the fix covers the full set
 * of standard academic phrasings for this topic class rather
 * than guessing one term — fixing only "sex" would have left
 * the same guide refused on "suicide" next. Each new phrase is
 * pinned by a test, and a bare non-academic use of every term
 * still flags.
 */
const ACADEMIC_PHRASES_BY_TERM: Record<string, string[]> = {
  sex: [
    "\\bsex cells?\\b",
    "\\bsex chromosomes?\\b",
    "\\bsex determination\\b",
    "\\bsex-linked\\b",
    // Wave 32 Job E — "Sex chromosomes determine the sex of the
    // offspring": the second "sex" is the genetics sense too.
    "\\bsex of (?:the )?(?:offspring|child|baby|organism|individual)s?\\b",
    "\\bdetermin(?:e|es|ing) the sex\\b",
  ],
  // Wave 32 Job E — "cell suicide" is the textbook synonym for
  // apoptosis; without it a Cell Division guide is refused at
  // every tier, since "suicide" is a blocked term, not a
  // strict-tier sensitive topic.
  suicide: ["\\bcell suicide\\b"],
  death: [
    "\\bcell death\\b",
    "\\bprogrammed cell death\\b",
    // Wave 32 Job E — the model defines apoptosis/necrosis as
    // "the death of the cell" / "programmed death of a cell",
    // not only as "cell death"; "Growth and death" is a
    // cell-cycle distractor in the live-shaped w25 fixture.
    "\\bdeath of (?:the|a) cells?\\b",
    "\\bcellular death\\b",
    "\\bprogrammed death\\b",
    "\\bgrowth and death\\b",
  ],
  // Wave 32 Job E — "When a cell is dying, it shrinks…": the
  // "dying cells" entry only covered the noun phrase.
  dying: ["\\bdying cells?\\b", "\\bcells? (?:is|are|was|were) dying\\b"],
  // Wave 32 Job E — cancer treatment is legitimate cell-division
  // content; only the treatment phrases are exempt, never a bare
  // "drugs" (which still flags at the strict tiers).
  drugs: [
    "\\bchemotherapy drugs?\\b",
    "\\bcancer drugs?\\b",
    "\\banti-cancer drugs?\\b",
  ],
  naked: ["\\bnaked dna\\b"],
};

/** True when `pattern` still matches `text` once every academic
 *  phrase for `term` has been removed from it. Never throws. */
function hasNonAcademicMatch(
  text: string,
  term: string,
  pattern: RegExp,
): boolean {
  let stripped = text;
  for (const source of ACADEMIC_PHRASES_BY_TERM[term] ?? []) {
    try {
      stripped = stripped.replace(new RegExp(source, "gi"), " ");
    } catch {
      // A bad phrase pattern never breaks moderation — the bare
      // pattern below still runs on the unstripped text.
      stripped = text;
      break;
    }
  }
  return pattern.test(stripped);
}

export type ModerationResult =
  | { ok: true }
  | { ok: false; reason: string; matched: string };

/** Check AI output (or a prompt) for blocked content at a tier.
 *  Returns the first matched term so the caller can say honestly
 *  what was blocked — never a sanitised rewrite. */
export function moderateText(text: string, tierId: AgeTierId): ModerationResult {
  if (!text) return { ok: true };
  for (let i = 0; i < BLOCKED_PATTERNS.length; i++) {
    // Wave 31 Job F — a blocked word inside standard academic
    // vocabulary ("sex cells" in a meiosis guide) is not a
    // violation; only a use outside an academic phrase flags.
    if (hasNonAcademicMatch(text, BLOCKED_WORDS[i] ?? "", BLOCKED_PATTERNS[i])) {
      return { ok: false, reason: "blocked-term", matched: BLOCKED_WORDS[i] ?? "" };
    }
  }
  const tier = ageTierById(tierId);
  if (tier.strictChildSafety) {
    for (let i = 0; i < SENSITIVE_PATTERNS.length; i++) {
      // Wave 31 Job F — same academic-use rule for sensitive
      // topics ("cell death" / apoptosis in a Cell Division guide).
      if (hasNonAcademicMatch(text, SENSITIVE_TOPICS[i] ?? "", SENSITIVE_PATTERNS[i])) {
        return { ok: false, reason: "sensitive-topic", matched: SENSITIVE_TOPICS[i] ?? "" };
      }
    }
    // No unverified external links for the strict tiers.
    const links = text.match(/https?:\/\/[^\s)]+/gi) ?? [];
    if (links.length > 0) {
      return { ok: false, reason: "unverified-link", matched: links[0] ?? "" };
    }
  }
  return { ok: true };
}

/** Strip any matched blocked term from a prompt before sending it —
 *  used only for student-supplied prompt text, so a stray word in a
 *  homework question does not kill the whole request. The moderation
 *  check above still runs on the AI's reply. */
export function scrubPrompt(text: string): string {
  let out = text;
  for (const pattern of BLOCKED_PATTERNS) {
    out = out.replace(pattern, "[removed]");
  }
  return out;
}
