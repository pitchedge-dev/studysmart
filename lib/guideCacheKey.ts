/**
 * Guide-generation cache keys (Wave 16 Job C, Dec 8 2026).
 *
 * The Dec 8 re-test showed a repeat topic rebuilding from scratch
 * in ~55 s instead of loading from cache. The cache itself was
 * fine — the KEY was exact-prompt only:
 *
 *  - A file upload reaches /api/generate as text wrapped in
 *    `--- From file: <name> ---` markers, so the same notes
 *    re-uploaded under a different filename hashed differently.
 *  - A topic retyped as a short phrase ("French Revolution")
 *    hashed differently from the long notes the first guide was
 *    built from, even though the student plainly wants the same
 *    guide.
 *
 * So the key is now canonicalised (wrapper lines stripped, case
 * and whitespace folded) and a second, topic-level key is kept:
 * the guide is also stored under its title's topic, and a short
 * retyped topic looks that key up. Both keys carry the same
 * toggles/tier, so a different age tier or quiz setting never
 * shares a guide. Nothing here invents content — a topic hit
 * returns a guide that was genuinely generated for that topic.
 *
 * Wave 19 Job A (Dec 8): the topic key STILL missed live — the
 * repeat of "Water Cycle" rebuilt from scratch. Two more key
 * defects, both in how the title-derived topic and the retyped
 * topic were compared:
 *
 *  1. The title carries its article — "The Water Cycle Study
 *     Guide" gives the topic "the water cycle", while the retyped
 *     "Water Cycle" gives "water cycle". Different strings, so the
 *     stored topic key and the lookup key never matched.
 *     canonicalTopic strips a leading article (the/a/an) on both
 *     sides, so a title and a retype of the same topic agree.
 *  2. The topic lookup was skipped whenever the request WAS the
 *     topic (`requestTopic === keyFields.text`), on the assumption
 *     that the exact key already IS the topic key. It is not: the
 *     stored topic key was built from the TITLE, which can differ
 *     from the request text (see 1) — so the exact lookup missed
 *     and no topic lookup ever ran. The topic lookup now runs on
 *     every exact miss when the request has a topic.
 */

/** One uploaded-file marker line, as app/page.tsx wraps file text. */
const FILE_MARKER_RE = /^--- From file: .* ---$/;

/** The cache key's text: file-wrapper lines removed, whitespace
 *  collapsed, case folded, trimmed — so the same notes hash the
 *  same whatever the file was named or how the text was pasted. */
export function canonicalCacheText(text: string): string {
  return text
    .split("\n")
    .filter((line) => !FILE_MARKER_RE.test(line.trim()))
    .join("\n")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** A topic string is short enough to be a topic, not notes. */
const MAX_TOPIC_CHARS = 150;

/** Strip a trailing "study guide" from a title/topic string. */
function stripGuideSuffix(topic: string): string {
  return topic.replace(/\s+study\s+guide$/, "").trim();
}

/** A leading article a guide title can carry ("The Water Cycle
 *  Study Guide") that a retyped topic does not ("Water Cycle"). */
const LEADING_ARTICLE_RE = /^(the|a|an)\s+/;

/**
 * One canonical form for a topic, shared by the title side
 * (topicFromTitle) and the request side (topicFromText): lower
 * case, single spaces, no "study guide" suffix, no leading
 * article. "The Water Cycle Study Guide" and "Water Cycle" both
 * become "water cycle" — so a guide stored under its title is
 * found by retyping its topic.
 */
export function canonicalTopic(topic: string): string {
  return stripGuideSuffix(
    topic.toLowerCase().replace(/\s+/g, " ").trim(),
  )
    .replace(LEADING_ARTICLE_RE, "")
    .trim();
}

/**
 * The topic of a generated guide, from its title
 * ("The Water Cycle Study Guide" -> "water cycle").
 * Null when the title carries no usable topic.
 */
export function topicFromTitle(title: string): string | null {
  const topic = canonicalTopic(title);
  if (!topic || topic.length > MAX_TOPIC_CHARS) return null;
  return topic;
}

/**
 * The topic of a generation request, when the request IS a short
 * topic ("Water Cycle" -> "water cycle"). Long notes return null
 * — their topic is only known once the guide has a title, which
 * is when the topic key is written.
 */
export function topicFromText(text: string): string | null {
  const topic = canonicalTopic(canonicalCacheText(text));
  if (!topic || topic.length > MAX_TOPIC_CHARS) return null;
  return topic;
}

/**
 * The fields a guide-generation cache key is built from
 * (/api/generate's keyFields): the request text plus every
 * toggle that changes the guide (quiz, concepts, level, timing,
 * study hours, age tier). Images/files are NOT in the topic key
 * — a file upload of Water Cycle notes and a typed "Water Cycle"
 * are the same topic — but they stay in the exact key, so two
 * different homework photos never share a guide.
 *
 * KEY COMPOSITION — Wave 20 Job A (Dec 8 2026). Read this before
 * re-testing a cache hit, because the composition is the whole
 * reason a repeat can miss:
 *
 *   EXACT key  = JSON of { text, images, files, includeQuiz,
 *                  extractConcepts, educationLevel, testTiming,
 *                  studyHours, ageTier }
 *   TOPIC key  = JSON of { text: <canonical topic>, includeQuiz,
 *                  extractConcepts, educationLevel, testTiming,
 *                  studyHours, ageTier }   (no images/files)
 *
 * The key INCLUDES the form settings — level, test timing,
 * study hours, age tier, quiz and concepts toggles. That is
 * deliberate: a Middle-School "Water Cycle" guide and a
 * High-School one are different guides and must never share a
 * cache entry. Consequence: a repeat loads from cache ONLY when
 * the request is IDENTICAL — same topic AND same level, timing,
 * study hours, age tier and toggles. The Dec 8 re-test repeated
 * "Water Cycle" with DEFAULT form settings while the original
 * guide's exact settings were never recorded, so a miss there
 * proves nothing about the cache — it is correct-by-design
 * behaviour for a different-settings request. To verify a hit,
 * repeat with the SAME settings the original was built with
 * (the form defaults — level/timing/hours blank, quiz and
 * concepts on — are the settings to use when the original was
 * also built with defaults; the age tier must match too — Wave 33
 * Job C: the tier comes from the form's level pick first, then
 * the body tier, then the signed-in account's profile tier, so a
 * repeat with a different level pick, or a different account when
 * no level is picked, is a different key by design).
 *
 * Both keys are built ONLY through exactCacheKeyInput /
 * topicCacheKeyInput below, on both the store side and the
 * lookup side of /api/generate, so the two sides can never
 * drift apart again. (Dec 8 history: the original "Water
 * Cycle" guide was stored the day before under the old 1-hour
 * TTL, so it had expired by the re-test, and under the
 * pre-Wave-19 topic key that kept the title's leading article
 * — both fixed since, TTL is now 7 days and canonicalTopic
 * strips the article on both sides.)
 */
export type GuideCacheKeyFields = {
  text: string;
  images: string[];
  files: unknown;
  includeQuiz: boolean;
  extractConcepts: boolean;
  educationLevel: string;
  testTiming: string;
  studyHours: string;
  ageTier: string;
};

/**
 * The exact cache key for a request: the JSON of every field in
 * GuideCacheKeyFields, in declaration order. Two requests share
 * this key only when they agree on text AND images/files AND
 * every setting — see KEY COMPOSITION above.
 */
export function exactCacheKeyInput(keyFields: GuideCacheKeyFields): string {
  return JSON.stringify(keyFields);
}

/**
 * The topic-level cache key for a request: the topic plus the
 * toggles that change the guide (quiz, concepts, level, timing,
 * study hours, age tier) — but NOT the images or files. A file
 * upload of Water Cycle notes and a typed "Water Cycle" are the
 * same topic, so they must share the topic key; the exact key
 * still carries images/files, so two different homework photos
 * never share a guide. Null when there is no topic (long notes —
 * their topic key is written from the title once the guide
 * exists). The store side and the lookup side MUST both build
 * the key here, so a stored topic key and a lookup topic key can
 * never drift apart again.
 */
export function topicCacheKeyInput(
  keyFields: GuideCacheKeyFields,
  topic: string | null,
): string | null {
  if (!topic) return null;
  return JSON.stringify({
    text: topic,
    includeQuiz: keyFields.includeQuiz,
    extractConcepts: keyFields.extractConcepts,
    educationLevel: keyFields.educationLevel,
    testTiming: keyFields.testTiming,
    studyHours: keyFields.studyHours,
    ageTier: keyFields.ageTier,
  });
}
