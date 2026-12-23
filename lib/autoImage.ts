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

export function autoImagePrompt(opts: { title: string; subject?: string; kind?: AutoImageKind }): string {
  const topic = cleanTopicForImage(opts.title) || "learning";
  const subject = cleanTopicForImage(opts.subject ?? "");
  const arena = opts.kind === "arena" ? ", playful game arena scene" : "";
  return (
    `soft subtle educational illustration about ${topic}` +
    (subject && subject.toLowerCase() !== topic.toLowerCase() ? `, ${subject}` : "") +
    `${arena}, gentle muted colors, calm simple composition, ` +
    `no text, no words, no letters, no people faces close up`
  );
}

/** Deterministic AI image URL for a topic. Same topic+kind = same image. */
export function autoImageUrl(opts: { title: string; subject?: string; kind?: AutoImageKind }): string {
  const prompt = autoImagePrompt(opts);
  const seed = hash(`${opts.kind ?? "guide"}:${cleanTopicForImage(opts.title).toLowerCase()}`) % 100000;
  return (
    `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}` +
    `?width=640&height=400&seed=${seed}&nologo=true&model=flux`
  );
}

export function isAutoImageUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && url.startsWith("https://image.pollinations.ai/");
}

/** A stored cover needs the AI image when it is missing or only the old SVG. */
export function needsAutoImage(cover: string | null | undefined): boolean {
  if (!cover) return true;
  if (isAutoImageUrl(cover)) return false;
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
  if (isAutoImageUrl(opts.storedCover)) return opts.storedCover as string;
  if (isAutoImageUrl(opts.guideAutoImage)) return opts.guideAutoImage as string;
  return autoImageUrl(opts);
}
