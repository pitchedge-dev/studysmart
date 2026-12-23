/**
 * Auto-generated topic image for every saved item (Aarav, Dec 23):
 * study guides, Battle Arena games, and anything saved in history
 * (Class Binder) get a small, subtle AI image relevant to the topic.
 *
 * Route: Pollinations image API — free, no key/card (free-to-start).
 * The URL is deterministic per topic+kind (seeded), so the same topic
 * dedupes to the same image and the CDN caches it immutably; storing
 * the URL is storing the image. Generation happens on first load of
 * the URL (async by nature — cards render instantly, image fades in).
 *
 * Honest fallback: if generation fails, the <AutoCover> component
 * swaps to the deterministic SVG cover (lib/itemCover) — never a
 * broken image. A user-chosen cover always wins over the AI image.
 */

export type AutoImageKind = "guide" | "arena" | "homework" | "worksheet" | "music" | "graph" | string;

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** Clean a topic for use in an image prompt: short, no quotes/URLs. */
export function cleanTopicForImage(title: string): string {
  return title
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/["'`<>{}[\]\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

/** Concrete visual scene per subject so the model draws something
 *  recognizable instead of a generic abstract blob (v1 prompt was
 *  too vague: unrelated topics all came out as the same flower). */
const SUBJECT_SCENE: Record<string, string> = {
  Math: "geometric shapes, parabola curves and angles on graph paper",
  Science: "nature and laboratory scene with plants, animals and planets",
  "History & Social Studies": "historical scene with old maps, monuments and period clothing",
  "English & Literature": "open storybook with a quill and a scene from a story",
  "Foreign Languages": "world landmarks, flags and people talking in a street cafe",
  "Computer Science": "computer with glowing circuits and abstract code blocks",
  "Music & Arts": "musical instruments, paint palette and stage lights",
  "Test Prep/SSAT": "study desk with pencils, clock and practice papers",
};

export function autoImagePrompt(opts: { title: string; subject?: string; kind?: AutoImageKind }): string {
  const topic = cleanTopicForImage(opts.title) || "learning";
  const subject = cleanTopicForImage(opts.subject ?? "");
  const scene = SUBJECT_SCENE[subject] ?? "";
  const arena = opts.kind === "arena" ? ", playful game arena setting" : "";
  // Topic first and repeated as the main subject: the free model
  // follows concrete nouns, not "illustration about X" phrasing.
  return (
    `detailed flat illustration of ${topic}` +
    (scene ? `, ${scene}` : subject ? `, ${subject}` : "") +
    `, ${topic} clearly recognizable as the main subject${arena}, ` +
    `soft muted colors, simple centered composition, ` +
    `no text, no words, no letters, no close-up faces`
  );
}

/** Deterministic AI image URL for a topic. Same topic+kind = same image. */
export function autoImageUrl(opts: { title: string; subject?: string; kind?: AutoImageKind }): string {
  const prompt = autoImagePrompt(opts);
  const seed =
    hash(
      `${opts.kind ?? "guide"}:${cleanTopicForImage(opts.subject ?? "").toLowerCase()}:` +
        cleanTopicForImage(opts.title).toLowerCase()
    ) % 100000;
  return (
    `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}` +
    `?width=640&height=400&seed=${seed}&nologo=true&v=2`
  );
}

export function isAutoImageUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && url.startsWith("https://image.pollinations.ai/");
}

/** Current-generation AI image (v2 prompt). Stored v1 URLs are stale:
 *  their vague prompt produced generic images, so they re-derive. */
export function isCurrentAutoImageUrl(url: string | null | undefined): boolean {
  return isAutoImageUrl(url) && (url as string).includes("&v=2");
}

/** A stored cover needs the AI image when missing, only the old SVG,
 *  or a stale v1 AI image. */
export function needsAutoImage(cover: string | null | undefined): boolean {
  if (!cover) return true;
  if (isCurrentAutoImageUrl(cover)) return false;
  if (isAutoImageUrl(cover)) return true;
  return cover.startsWith("data:image/svg");
}

/** User-chosen cover = a real uploaded image data URL (not our SVG). */
export function isUserCover(cover: string | null | undefined): boolean {
  return (
    typeof cover === "string" &&
    cover.startsWith("data:image/") &&
    !cover.startsWith("data:image/svg")
  );
}

/**
 * Resolve the image to show for a saved item, in priority order:
 * user-chosen cover > stored AI image > freshly derived AI image
 * (lazy backfill for pre-feature rows) > SVG fallback (via onError).
 */
export function resolveItemImage(opts: {
  title: string;
  subject?: string;
  kind?: AutoImageKind;
  storedCover?: string | null;
  guideCover?: string | null;
  guideAutoImage?: string | null;
}): string {
  if (isUserCover(opts.guideCover)) return opts.guideCover as string;
  if (isCurrentAutoImageUrl(opts.storedCover)) return opts.storedCover as string;
  if (isCurrentAutoImageUrl(opts.guideAutoImage)) return opts.guideAutoImage as string;
  return autoImageUrl(opts);
}
