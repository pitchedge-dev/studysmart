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

/** Concrete scene for well-known topics the free model otherwise
 *  renders as a generic blob/flower. First keyword match wins. */
const TOPIC_SCENE: Array<[RegExp, string]> = [
  [/photosynthesis/i, "green leaves in sunlight with sun rays and oxygen bubbles"],
  [/water cycle|evaporation|precipitation/i, "rain clouds over mountains, a river and the sun, circular arrows of water"],
  [/quadratic|parabola|algebra|equation/i, "parabola curves, geometric shapes and angles drawn on graph paper"],
  [/linear|exponential|function|graph|slope|coordinate/i, "a straight line and a rising exponential curve plotted on a coordinate grid with axes"],
  [/fraction|decimal|percent/i, "pie charts and fraction bars divided into equal slices"],
  [/geometry|triangle|circle|angle/i, "triangles, circles and angle arcs with a protractor"],
  [/cell|mitosis|dna|gene/i, "a magnified plant cell with nucleus and DNA double helix"],
  [/volcano|earthquake|plate tectonic/i, "an erupting volcano with lava flowing down a mountain"],
  [/solar system|planet|space|astronomy|moon/i, "planets orbiting the sun with stars in deep space"],
  [/human body|heart|brain|anatomy/i, "a stylized human heart and brain with glowing pathways"],
  [/civil war|world war|revolution|ancient|rome|egypt|greece/i, "a historical battlefield scene with flags, old maps and period uniforms"],
  [/shakespeare|poem|poetry|novel|literature/i, "an open storybook with a quill, theatre masks and a castle scene"],
  [/spanish|french|latin|mandarin|language/i, "world landmarks, flags and people talking in a street cafe"],
  [/code|coding|computer|programming/i, "a computer with glowing circuits and colorful code blocks"],
  [/music|instrument|piano|guitar/i, "musical instruments with floating notes and stage lights"],
  [/chemistry|atom|molecule|periodic/i, "molecules, atoms and laboratory flasks with bubbling liquids"],
  [/physics|force|gravity|energy|electric/i, "a pendulum, magnets, lightning and orbiting electrons"],
  [/ecosystem|animal|plant|biology|evolution/i, "a lush forest ecosystem with animals, plants and a river"],
  [/map|geography|continent|country/i, "a world map with mountains, oceans and a compass"],
];

export function autoImagePrompt(opts: { title: string; subject?: string; kind?: AutoImageKind }): string {
  const topic = cleanTopicForImage(opts.title) || "learning";
  const subject = cleanTopicForImage(opts.subject ?? "");
  const scene =
    TOPIC_SCENE.find(([re]) => re.test(topic))?.[1] ?? SUBJECT_SCENE[subject] ?? "";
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

/** Deterministic AI image URL for a topic. Same topic+kind = same image.
 *  Seed hashes the FULL prompt (v4): distinct topics/scenes get
 *  distinct seeds, so a provider/CDN cache keyed by seed can never
 *  serve one topic's image (e.g. a bee) on another topic's card. */
export function autoImageUrl(opts: { title: string; subject?: string; kind?: AutoImageKind }): string {
  const prompt = autoImagePrompt(opts);
  const seed = hash(`v4:${opts.kind ?? "guide"}:${prompt.toLowerCase()}`) % 1000000;
  return (
    `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}` +
    `?width=384&height=256&seed=${seed}&nologo=true&v=4`
  );
}

export function isAutoImageUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && url.startsWith("https://image.pollinations.ai/");
}

/** Current-generation AI image (v4 prompt+seed). Stored v1–v3 URLs
 *  are stale: v1 was vague, v2 lacked the subject scene, and v3's
 *  narrow seed could collide across topics at the provider cache
 *  (math card showed the photosynthesis bee), so all re-derive. */
export function isCurrentAutoImageUrl(url: string | null | undefined): boolean {
  return isAutoImageUrl(url) && (url as string).includes("&v=4");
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
  // A stored AI URL is only trusted when it is exactly the image
  // derived for THIS title/subject/kind. A mismatched stored URL
  // (wrong-topic backfill, renamed item, seed collision) is ignored
  // and re-derived — relevance beats trusting the stored value.
  const derived = autoImageUrl(opts);
  if (opts.storedCover === derived) return opts.storedCover;
  if (opts.guideAutoImage === derived) return opts.guideAutoImage;
  return derived;
}
