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

/**
 * The topic of a generated guide, from its title
 * ("French Revolution Study Guide" -> "french revolution").
 * Null when the title carries no usable topic.
 */
export function topicFromTitle(title: string): string | null {
  const topic = stripGuideSuffix(
    title.toLowerCase().replace(/\s+/g, " ").trim()
  );
  if (!topic || topic.length > MAX_TOPIC_CHARS) return null;
  return topic;
}

/**
 * The topic of a generation request, when the request IS a short
 * topic ("French Revolution" -> "french revolution"). Long notes
 * return null — their topic is only known once the guide has a
 * title, which is when the topic key is written.
 */
export function topicFromText(text: string): string | null {
  const canonical = canonicalCacheText(text);
  if (!canonical || canonical.length > MAX_TOPIC_CHARS) return null;
  return stripGuideSuffix(canonical) || null;
}
