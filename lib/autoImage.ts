/**
 * Auto topic image for every saved item (guides, Battle Arena games,
 * history/Class Binder, Browse) — COMPLETE RESET, Wave 58 (Aarav,
 * Dec 25: old images "absolutely horrible… unupdated… not in depth…
 * not accurately related to the topic… sloppy, Google Sites").
 *
 * Why v4 failed (diagnosed Dec 26):
 *  1. Pollinations anonymous free tier = 1 image / 45s PER NETWORK.
 *     A school NAT or a page of 20 cards saturates it instantly;
 *     measured live: repeated HTTP 402 FREE_LIMIT even after waiting
 *     out the window. Most stored v4 URLs never generated at all.
 *  2. So most cards silently showed the crude SVG fallback (tiny
 *     duplicated title text + clip-art motif) — the "Google Sites"
 *     look Aarav rejected. Cards that did load got a muted generic
 *     flat illustration from a prompt built on the raw guide title.
 *  3. The 1.12x watermark-crop scale in AutoCover cropped content.
 *
 * v5 pipeline (free-to-start, no key/card):
 *  topic understanding (strip guide/test suffixes, curated concept
 *  map for common school topics whose literal title searches badly)
 *  → Wikipedia lead image for that concept (real, curated, in-depth:
 *  paintings, photos, proper diagrams) via /api/cover-image, with a
 *  relevance gate (article title must share a content token with the
 *  topic, unless the concept was curated) and long-lived caching
 *  → redesigned professional SVG cover (lib/itemCover) if no
 *  relevant image exists. Never broken, never a generic blob.
 * A user-chosen cover always wins. Sampled 16 diverse topics Dec 26
 * (files/wave58/): 14/16 relevant+professional before concept fixes
 * for the rest; Pollinations could not produce even one sample.
 */

export type AutoImageKind = "guide" | "arena" | "homework" | "worksheet" | "music" | "graph" | string;

export const AUTO_IMAGE_VERSION = 7; // Wave 110: bust CDN-cached wrong covers (Density)

/** Clean a topic: short, no quotes/URLs, no guide/test suffixes. */
export function cleanTopicForImage(title: string): string {
  return title
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/["'`<>{}[\]\\]/g, " ")
    .replace(/\s*[—–-]\s*(study guide|guide|final test|test|quiz|worksheet|homework|battle arena|arena game).*$/i, "")
    .replace(/\b(study guide|final test|worksheet)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

/**
 * Curated concept overrides: topics whose literal Wikipedia search
 * lands on a weak/off-topic lead image (verified in the Dec 26
 * sample: "Spanish verbs" → medieval manuscript, "Ancient Egypt" →
 * pale map, "Newton's laws"/"Jazz" → no lead image at all), plus
 * common school topics mapped to their most recognisable visual.
 * First match wins; value = Wikipedia article title to use.
 */
const CONCEPT_MAP: Array<[RegExp, string]> = [
  [/quadratic|parabola/i, "Parabola"],
  [/linear (and|&) exponential|exponential function/i, "Exponential function"],
  [/fraction|decimal/i, "Fraction"],
  [/geometry|triangle|pythagor/i, "Pythagorean theorem"],
  [/trigonometry|sine|cosine/i, "Trigonometry"],
  [/calculus|derivative|integral/i, "Calculus"],
  [/probability/i, "Probability"],
  [/\bdensity\b|buoyancy/i, "Buoyancy"], // Density article has no lead image; search fell to probability-density boxplot
  [/photosynthesis/i, "Photosynthesis"],
  [/cellular respiration/i, "Cellular respiration"],
  [/water cycle/i, "Water cycle"],
  [/cell|mitosis|meiosis/i, "Cell (biology)"],
  [/dna|gene|heredity|punnett/i, "DNA"],
  [/\bevolution\b|natural selection|darwin/i, "Evolution"],
  [/ecosystem|food web|food chain/i, "Ecosystem"],
  [/volcano/i, "Volcano"],
  [/plate tectonic|earthquake/i, "Plate tectonics"],
  [/solar system|planet/i, "Solar System"],
  [/moon phase|lunar/i, "Moon"],
  [/human heart|heart/i, "Heart"],
  [/human brain|brain|nervous system/i, "Human brain"],
  [/periodic table/i, "Periodic table"],
  [/atom|atomic/i, "Atom"],
  [/chemical reaction|chemistry/i, "Chemical reaction"],
  [/newton|force|gravity|motion/i, "Newton's cradle"],
  [/electric|circuit/i, "Electric circuit"],
  [/magnet/i, "Magnet"],
  [/light|optics|refraction/i, "Refraction"],
  [/sound wave/i, "Sound"],
  [/ancient egypt|egypt/i, "Giza pyramid complex"],
  [/ancient rome|roman empire/i, "Roman Empire"],
  [/ancient greece|athens/i, "Ancient Greece"],
  [/french revolution/i, "French Revolution"],
  [/american revolution/i, "American Revolutionary War"],
  [/civil war/i, "American Civil War"],
  [/world war (i|1|one)\b/i, "World War I"],
  [/world war (ii|2|two)\b/i, "World War II"],
  [/great depression/i, "Great Depression"],
  [/cold war/i, "Cold War"],
  [/constitution|bill of rights/i, "United States Constitution"],
  [/shakespeare/i, "William Shakespeare"],
  [/poetry|poem/i, "Poetry"],
  [/spanish/i, "Spanish language"],
  [/french (language|verb|vocab)/i, "French language"],
  [/latin/i, "Latin"],
  [/binary search/i, "Binary search"],
  [/sorting algorithm|bubble sort/i, "Sorting algorithm"],
  [/python|coding|programming|computer science/i, "Computer programming"],
  [/jazz/i, "Louis Armstrong"],
  [/piano/i, "Piano"],
  [/guitar/i, "Guitar"],
  [/violin/i, "Violin"],
  [/music theory|scales|chords/i, "Music theory"],
  [/map|geography|continent/i, "World map"],
  [/climate|weather/i, "Climate"],
];

/** The visual concept to look up for a topic. */
export function conceptForTopic(title: string): string {
  const topic = cleanTopicForImage(title);
  return CONCEPT_MAP.find(([re]) => re.test(topic))?.[1] ?? topic;
}

const STOP = new Set(["the", "and", "of", "a", "an", "in", "to", "for", "study", "guide", "introduction", "intro", "basics", "chapter", "unit", "part"]);

/** Relevance gate: article title must share a content token with the
 *  topic/concept, so a bad search hit never lands on a card. */
export function isRelevantArticle(topic: string, articleTitle: string): boolean {
  const tokens = (s: string) =>
    new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
  const a = tokens(topic);
  const b = tokens(articleTitle);
  for (const w of a) if (b.has(w) || [...b].some((x) => x.startsWith(w) || w.startsWith(x))) return true;
  return false;
}

/**
 * Deterministic v5 cover URL. Same topic+kind = same URL; the API
 * route resolves it to a real curated image (302) or 404s so the
 * client shows the designed SVG cover. Stored in cover_image_url
 * exactly like v4 was, so every call site keeps working.
 */
export function autoImageUrl(opts: { title: string; subject?: string; kind?: AutoImageKind }): string {
  const p = new URLSearchParams({
    title: cleanTopicForImage(opts.title) || "learning",
    v: String(AUTO_IMAGE_VERSION),
  });
  if (opts.subject) p.set("subject", opts.subject);
  if (opts.kind) p.set("kind", opts.kind);
  return `/api/cover-image?${p.toString()}`;
}

export function isAutoImageUrl(url: string | null | undefined): boolean {
  return (
    typeof url === "string" &&
    (url.startsWith("/api/cover-image?") || url.startsWith("https://image.pollinations.ai/"))
  );
}

/** Current generation = v5. ALL Pollinations URLs (v1–v4) are stale:
 *  invalidated wholesale by the Wave 58 reset. */
export function isCurrentAutoImageUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && url.startsWith("/api/cover-image?") && url.includes(`v=${AUTO_IMAGE_VERSION}`);
}

/** A stored cover needs re-deriving when missing, only the old SVG,
 *  or any stale Pollinations image. */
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
 * user-chosen cover > stored current auto image > freshly derived
 * v5 image (lazy backfill) > SVG fallback (via onError in AutoCover).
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
  const derived = autoImageUrl(opts);
  if (opts.storedCover === derived) return opts.storedCover;
  if (opts.guideAutoImage === derived) return opts.guideAutoImage;
  return derived;
}

/** Legacy v4 prompt builder, kept only so old stored prompts can be
 *  recognised in tests/migrations. Not used to generate anything. */
export function autoImagePrompt(opts: { title: string; subject?: string; kind?: AutoImageKind }): string {
  const topic = cleanTopicForImage(opts.title) || "learning";
  return `detailed flat illustration of ${topic}, ${topic} clearly recognizable as the main subject, no text`;
}
