import { z } from "zod";

/**
 * Video & Research Hub — pure helpers (no network, no keys, no React).
 *
 * STANDING RULE (the whole file exists to enforce it): nothing here
 * invents content. Every link is built from a URL pattern verified
 * against the real site (see the notes on each builder), every
 * timestamp comes from a supplied transcript, and every video shown
 * in the UI was verified to exist by /api/videos (oEmbed / YouTube
 * Data API) — the builders below only ever produce SEARCH links,
 * labelled as searches, never a fabricated video.
 *
 * URL patterns verified 2026-12-04:
 *  - YouTube search: https://www.youtube.com/results?search_query=…
 *    (same pattern components/GuideVideos.tsx already uses).
 *  - YouTube watch with timestamp: https://www.youtube.com/watch?v=ID&t=Ns
 *    (YouTube's own documented format).
 *  - Britannica: https://www.britannica.com/search?query=… — confirmed
 *    from Britannica's own search-box documentation (askdavetaylor
 *    quoting the live search URL: britannica.com/search?query=van+gogh).
 *  - CK-12: https://www.ck12.org/search/?q=… — confirmed from CK-12's
 *    own translation list (ck12info.org) which links that exact
 *    pattern. A direct fetch of the page 403s (bot-blocked), so the
 *    link is a search link, never a claimed article.
 *  - Smithsonian: https://www.si.edu/search?search_api_fulltext=… —
 *    the search_api_fulltext parameter is confirmed on si.edu
 *    subdomains (siarchives.si.edu search URLs use it).
 *  - OpenStax: NO topic-search URL could be verified (the search
 *    page fetch returned no readable content), so OpenStax links go
 *    to the verified browse page https://openstax.org/subjects and
 *    are labelled "browse", never presented as a topic search.
 *  - PhET: NO topic-search URL could be verified, so PhET links go
 *    to the verified filter/browse page
 *    https://phet.colorado.edu/en/simulations/filter and are labelled
 *    "browse"; the link is only offered for STEM topics.
 *  - Khan Academy site search: https://www.khanacademy.org/search?
 *    page_search_query=… — the same pattern GuideVideos uses.
 */

// ---------------------------------------------------------------------------
// Education levels — the EXACT options from Study Hub (app/page.tsx).
// Do not add, rename, or reorder them here; the hub matches Study Hub.
// ---------------------------------------------------------------------------

export const EDUCATION_LEVELS = [
  "Elementary School",
  "Middle School",
  "High School",
  "College / University",
  "Adult learning",
] as const;

export type EducationLevel = (typeof EDUCATION_LEVELS)[number];

export function isEducationLevel(value: string): value is EducationLevel {
  return (EDUCATION_LEVELS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Summary shape
// ---------------------------------------------------------------------------

export type VideoChapter = {
  /** Seconds from the start of the video. ONLY ever from a supplied
   *  transcript — never invented (see validateChapters). */
  timestampSeconds: number;
  title: string;
};

export type VocabItem = { term: string; definition: string };

export type VideoSummary = {
  topic: string;
  /** Exactly 3 sentences, enforced by normalizeTldr + validateVideoSummary. */
  tldr: string;
  /** Only ever non-empty when a transcript was supplied. */
  chapters: VideoChapter[];
  takeaways: string[];
  vocabulary: VocabItem[];
  formulas: string[];
};

/** The zod schema the /api/video-summary route asks the model for.
 *  Every field is required (possibly an empty array) — optional
 *  fields break Pollinations' strict JSON Schema handling, so the
 *  prompt tells the model to return [] instead of omitting a field.
 *  The strict rules (exactly-3-sentence TL;DR, chapters only from a
 *  transcript) are enforced by validateVideoSummary below, not by
 *  this schema alone. */
export const VideoSummarySchema = z.object({
  topic: z.string(),
  tldr: z.string(),
  chapters: z.array(
    z.object({
      timestampSeconds: z.number(),
      title: z.string(),
    })
  ),
  takeaways: z.array(z.string()),
  vocabulary: z.array(
    z.object({
      term: z.string(),
      definition: z.string(),
    })
  ),
  formulas: z.array(z.string()),
});

// ---------------------------------------------------------------------------
// YouTube URL handling
// ---------------------------------------------------------------------------

export const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Parse a YouTube video ID out of a pasted URL. Handles watch,
 * youtu.be, /embed/, /shorts/, /live/ and music.youtube.com links.
 * Returns null for anything that is not a YouTube URL with a valid
 * 11-character ID — never a guessed ID.
 */
export function parseYouTubeVideoId(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const isYouTube =
    host === "youtube.com" ||
    host === "youtu.be" ||
    host === "music.youtube.com" ||
    host.endsWith(".youtube.com");
  if (!isYouTube) return null;

  let id: string | null = null;
  if (host === "youtu.be") {
    id = parsed.pathname.split("/").filter(Boolean)[0] ?? null;
  } else {
    const v = parsed.searchParams.get("v");
    if (v) {
      id = v;
    } else {
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (
        (parts[0] === "embed" ||
          parts[0] === "shorts" ||
          parts[0] === "live" ||
          parts[0] === "v") &&
        parts[1]
      ) {
        id = parts[1];
      }
    }
  }
  if (!id || !VIDEO_ID_RE.test(id)) return null;
  return id;
}

/** Plain watch URL, with an optional start timestamp (seconds). */
export function youTubeWatchUrl(
  videoId: string,
  startSeconds?: number
): string {
  const base = `https://www.youtube.com/watch?v=${videoId}`;
  if (
    typeof startSeconds === "number" &&
    Number.isFinite(startSeconds) &&
    startSeconds > 0
  ) {
    return `${base}&t=${Math.floor(startSeconds)}s`;
  }
  return base;
}

/**
 * Identify a YouTube video's real title via oEmbed (no key needed)
 * — the same verification /api/videos uses. The title becomes the
 * topic when the student pasted only a link and no transcript: the
 * summary is then about a REAL video, not a guessed one. Returns
 * null when the URL is not a YouTube URL or oEmbed cannot confirm
 * it. Never invents a title.
 */
export async function youTubeTitleFor(
  videoUrl: string
): Promise<string | null> {
  const id = parseYouTubeVideoId(videoUrl);
  if (!id) return null;
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${id}`
      )}&format=json`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { title?: string };
    const title = typeof data.title === "string" ? data.title.trim() : "";
    return title || null;
  } catch {
    return null;
  }
}

/**
 * Pick the summary's topic, honestly, in this order: the student's
 * own typed topic, then the video's REAL title (resolved via
 * oEmbed). Returns null when neither exists — the caller must then
 * ask the student to type the topic instead of guessing one.
 *
 * REGRESSION (live test 2026-12-04): a valid YouTube URL + a
 * timestamped transcript + NO typed topic used to fail with "that
 * video link couldn't be identified", even though the embed had
 * already resolved the video's title. The title is a real,
 * verified topic, so it is the fallback in every case — transcript
 * or not — not only when there is no transcript.
 */
export function resolveSummaryTopic(input: {
  topicInput: string;
  videoTitle: string | null;
}): string | null {
  const typed = input.topicInput.trim();
  if (typed) return typed;
  const title = (input.videoTitle ?? "").trim();
  if (title) return title;
  return null;
}

export type VideoSummaryTopicResolution =
  | { kind: "topic"; topic: string }
  | { kind: "derive-from-transcript" }
  | { kind: "missing" };

/**
 * Decide what the summary's topic is, in this order: the student's
 * own typed topic, then the video's REAL title (resolved via
 * oEmbed), then — when a transcript was supplied — the topic the
 * model derives from the transcript text itself.
 *
 * REGRESSION (live test 2026-12-05): transcript-only (no link, no
 * typed topic) failed with "That video link couldn't be identified",
 * even though the help text says the topic comes from the video
 * title or the transcript. The route can genuinely derive a topic
 * from a transcript — its prompt already tells the model to use
 * the transcript's topic when it differs — so transcript-only now
 * resolves to "derive-from-transcript" instead of failing. Only
 * an unidentifiable link with no transcript and no typed topic is
 * still "missing" (nothing real to derive a topic from).
 */
export function resolveVideoSummaryTopic(input: {
  topicInput: string;
  videoTitle: string | null;
  hasTranscript: boolean;
}): VideoSummaryTopicResolution {
  const topic = resolveSummaryTopic({
    topicInput: input.topicInput,
    videoTitle: input.videoTitle,
  });
  if (topic) return { kind: "topic", topic };
  if (input.hasTranscript) return { kind: "derive-from-transcript" };
  return { kind: "missing" };
}

/**
 * Flashcard deck counter position ("N of M"). N is the number of
 * cards answered in this run + 1 (the card now showing), clamped
 * to the run total — NOT `cards.length - queue.length + 1`, which
 * lags one card behind: Hard/Good cards rejoin the queue, so the
 * queue never shrinks on those marks and the counter stays stuck
 * on the previous card (live test 2026-12-04: "N of 13" lagged
 * after advancing). When recycled Hard cards come back after a
 * full pass, the counter stays at the total instead of running
 * past it.
 */
export function deckCounterPosition(
  answered: number,
  runTotal: number
): number {
  if (runTotal <= 0) return 0;
  return Math.min(Math.max(answered, 0) + 1, runTotal);
}

/**
 * The watch URL for one chapter: only buildable when the pasted
 * video URL really is a YouTube URL. Returns null otherwise — a
 * chapter on a non-YouTube link gets no timestamp link.
 */
export function chapterWatchUrl(
  videoUrl: string,
  timestampSeconds: number
): string | null {
  const id = parseYouTubeVideoId(videoUrl);
  if (!id) return null;
  return youTubeWatchUrl(id, timestampSeconds);
}

/** "0:42", "12:05", "1:02:30". */
export function formatTimestamp(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) return `${hours}:${mm}:${ss}`;
  return `${minutes}:${ss}`;
}

// ---------------------------------------------------------------------------
// TL;DR — exactly 3 sentences
// ---------------------------------------------------------------------------

/** Common abbreviations / initials that end in a period but do not
 *  end a sentence — a naive split on ". " would cut "e.g. plants"
 *  into two "sentences". */
const ABBREV_ENDINGS = [
  "e.g",
  "i.e",
  "mr",
  "mrs",
  "ms",
  "dr",
  "prof",
  "sr",
  "jr",
  "st",
  "vs",
  "etc",
  "u.s",
  "u.k",
];

/** Split text into sentences. Merges fragments cut after an
 *  abbreviation back onto the following fragment. */
export function splitSentences(text: string): string[] {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  // Protect multi-period abbreviations (e.g. / i.e. / U.S.) from
  // the split, then restore them in the final sentences.
  const protectedText = cleaned
    .replace(/\be\.g\./gi, "e\x00g\x00")
    .replace(/\bi\.e\./gi, "i\x00e\x00")
    .replace(/\bU\.S\./g, "U\x00S\x00")
    .replace(/\bU\.K\./g, "U\x00K\x00");
  const restore = (s: string): string => s.replace(/\x00/g, ".");
  const raw =
    protectedText.match(/[^.!?]+[.!?]+["')\]]*\s*/g) ?? [protectedText];
  const sentences: string[] = [];
  for (const piece of raw) {
    const sentence = restore(piece.trim());
    if (!sentence) continue;
    const prev = sentences[sentences.length - 1];
    if (prev) {
      const lower = prev.toLowerCase();
      const endsWithAbbrev = ABBREV_ENDINGS.some((a) =>
        lower.endsWith(`${a}.`)
      );
      // A single letter + period ("J. Smith") is an initial, not
      // a sentence end — but only when the next fragment starts
      // with a real word. "A. B. C." is three one-letter sentences,
      // not three initials, so a fragment that is itself just a
      // single letter never merges.
      const endsWithInitial = /(?:^| )[A-Za-z]\.$/.test(prev);
      const nextIsWord = /^[A-Za-z]{2,}/.test(sentence);
      if (endsWithAbbrev || (endsWithInitial && nextIsWord)) {
        sentences[sentences.length - 1] = `${prev} ${sentence}`;
        continue;
      }
    }
    sentences.push(sentence);
  }
  // A trailing fragment with no terminal punctuation is still a
  // sentence for counting purposes (the model forgot the period).
  const joined = sentences.join(" ");
  const remainder = cleaned.slice(joined.length).trim();
  if (remainder) sentences.push(remainder);
  return sentences.filter(Boolean);
}

export function countSentences(text: string): number {
  return splitSentences(text).length;
}

/**
 * Normalize a TL;DR to exactly 3 sentences: more than 3 is cut to
 * the first 3; fewer than 3 is returned as-is with valid: false —
 * a missing sentence must never be invented to fill the count.
 */
export function normalizeTldr(text: string): {
  tldr: string;
  sentenceCount: number;
  valid: boolean;
} {
  const sentences = splitSentences(text);
  if (sentences.length <= 3) {
    return {
      tldr: sentences.join(" "),
      sentenceCount: sentences.length,
      valid: sentences.length === 3,
    };
  }
  return {
    tldr: sentences.slice(0, 3).join(" "),
    sentenceCount: 3,
    valid: true,
  };
}

// ---------------------------------------------------------------------------
// Summary validation — the route runs this on every model response
// and treats a null as a retryable failure (next model in the chain).
// ---------------------------------------------------------------------------

const MAX_TAKEAWAYS = 8;
const MAX_VOCAB = 10;
const MAX_FORMULAS = 8;
const MAX_CHAPTERS = 12;

function cleanStrings(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed) out.push(trimmed);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Validate + clean one chapter list. When there is NO transcript,
 * chapters are ALWAYS [] — timestamps may only come from a supplied
 * transcript, never from the model's memory of a video. Otherwise
 * invalid entries are dropped, the list is sorted by timestamp, and
 * duplicate timestamps keep only their first title.
 */
export function validateChapters(
  chapters: unknown,
  hasTranscript: boolean
): VideoChapter[] {
  if (!hasTranscript) return [];
  if (!Array.isArray(chapters)) return [];
  const seen = new Set<number>();
  const out: VideoChapter[] = [];
  for (const c of chapters) {
    if (typeof c !== "object" || c === null) continue;
    const rec = c as Record<string, unknown>;
    const seconds = rec.timestampSeconds;
    const title = typeof rec.title === "string" ? rec.title.trim() : "";
    if (
      typeof seconds !== "number" ||
      !Number.isFinite(seconds) ||
      seconds < 0 ||
      !title
    ) {
      continue;
    }
    const whole = Math.floor(seconds);
    if (seen.has(whole)) continue;
    seen.add(whole);
    out.push({ timestampSeconds: whole, title });
    if (out.length >= MAX_CHAPTERS) break;
  }
  out.sort((a, b) => a.timestampSeconds - b.timestampSeconds);
  return out;
}

/**
 * Validate a raw model response into a VideoSummary, or null when
 * it is unusable: no topic, a TL;DR that is not exactly 3 sentences
 * after normalization, or fewer than 3 takeaways. Vocabulary and
 * formulas may legitimately be empty (not every topic has either);
 * chapters are validated separately (see validateChapters).
 */
export function validateVideoSummary(
  raw: unknown,
  hasTranscript: boolean
): VideoSummary | null {
  if (typeof raw !== "object" || raw === null) return null;
  const rec = raw as Record<string, unknown>;

  const topic = typeof rec.topic === "string" ? rec.topic.trim() : "";
  if (!topic || topic.length > 200) return null;

  const tldrRaw = typeof rec.tldr === "string" ? rec.tldr.trim() : "";
  if (!tldrRaw) return null;
  const { tldr, valid } = normalizeTldr(tldrRaw);
  if (!valid) return null;

  const takeaways = cleanStrings(rec.takeaways, MAX_TAKEAWAYS);
  if (takeaways.length < 3) return null;

  const vocabulary: VocabItem[] = [];
  if (Array.isArray(rec.vocabulary)) {
    for (const item of rec.vocabulary) {
      if (typeof item !== "object" || item === null) continue;
      const entry = item as Record<string, unknown>;
      const term = typeof entry.term === "string" ? entry.term.trim() : "";
      const definition =
        typeof entry.definition === "string"
          ? entry.definition.trim()
          : "";
      if (term && definition) vocabulary.push({ term, definition });
      if (vocabulary.length >= MAX_VOCAB) break;
    }
  }

  const formulas = cleanStrings(rec.formulas, MAX_FORMULAS);
  const chapters = validateChapters(rec.chapters, hasTranscript);

  return { topic, tldr, chapters, takeaways, vocabulary, formulas };
}

/**
 * Plain-text rendering of a summary, for the "Turn Into Study
 * Guide" callback. Contains only what the summary already says —
 * no invented facts, no invented source claims. The source line
 * names only what the student actually supplied.
 */
export function summaryToPlainText(
  summary: VideoSummary,
  sourceLabel: string
): string {
  const lines: string[] = [
    `Topic: ${summary.topic}`,
    `Source: ${sourceLabel}`,
    "",
    `TL;DR: ${summary.tldr}`,
    "",
  ];
  if (summary.chapters.length > 0) {
    lines.push("Chapters:");
    for (const ch of summary.chapters) {
      lines.push(`- [${formatTimestamp(ch.timestampSeconds)}] ${ch.title}`);
    }
    lines.push("");
  }
  lines.push("Core takeaways:");
  for (const t of summary.takeaways) lines.push(`- ${t}`);
  lines.push("");
  if (summary.vocabulary.length > 0) {
    lines.push("Vocabulary:");
    for (const v of summary.vocabulary) {
      lines.push(`- ${v.term}: ${v.definition}`);
    }
    lines.push("");
  }
  if (summary.formulas.length > 0) {
    lines.push("Formulas:");
    for (const f of summary.formulas) lines.push(`- ${f}`);
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

// ---------------------------------------------------------------------------
// Flashcards — built from the summary only, client-side
// ---------------------------------------------------------------------------

export type FlashcardKind = "vocabulary" | "takeaway" | "formula";

export type Flashcard = {
  id: string;
  kind: FlashcardKind;
  /** The question side (term, or a takeaway/formula to recall). */
  front: string;
  /** The answer side. Takeaway/formula backs are study prompts, not
   *  invented facts: the front already carries the content. */
  back: string;
};

const MAX_FLASHCARDS = 20;

/** Build a flip-card deck from a summary. Vocabulary cards are
 *  term → definition; takeaway and formula cards show the content
 *  on the front and ask the student to explain it in their own
 *  words on the back — the back never invents new content. */
export function buildFlashcards(summary: VideoSummary): Flashcard[] {
  const cards: Flashcard[] = [];
  summary.vocabulary.forEach((v, i) => {
    cards.push({ id: `vocab-${i}`, kind: "vocabulary", front: v.term, back: v.definition });
  });
  summary.takeaways.forEach((t, i) => {
    cards.push({
      id: `takeaway-${i}`,
      kind: "takeaway",
      front: t,
      back: "Key takeaway — can you explain this in your own words?",
    });
  });
  summary.formulas.forEach((f, i) => {
    cards.push({
      id: `formula-${i}`,
      kind: "formula",
      front: f,
      back: "Formula from the video — say what it is used for in your own words.",
    });
  });
  return cards.slice(0, MAX_FLASHCARDS);
}

export type CardMark = "hard" | "good" | "easy";

/**
 * Resurface weak cards: the marked card leaves its spot; Easy
 * removes it from the queue (done), Hard sends it to the back of
 * the queue, Good puts it 3 places later so it comes back soon but
 * not immediately. Pure — the component keeps the queue in state.
 */
export function applyCardMark(
  queue: string[],
  cardId: string,
  mark: CardMark
): string[] {
  if (!queue.includes(cardId)) return [...queue];
  const rest = queue.filter((id) => id !== cardId);
  if (mark === "easy") return rest;
  if (mark === "hard") return [...rest, cardId];
  // good: 3 places later (or at the end when fewer remain)
  const at = Math.min(3, rest.length);
  return [...rest.slice(0, at), cardId, ...rest.slice(at)];
}

// ---------------------------------------------------------------------------
// Watch Next — channel search links (honest fallback) + verified videos
//
// The component fetches REAL verified videos from /api/videos (the
// existing resolver: AI suggestions verified with oEmbed, so a
// hallucinated ID can never be shown). The links built here are the
// fallback the task allows: a YouTube / Khan Academy search URL for
// that channel + topic, labelled as a search, never presented as a
// specific video. 3Blue1Brown and The Organic Chemistry Tutor are
// only offered where they are relevant to the topic — never forced.
// ---------------------------------------------------------------------------

export type WatchNextLink = {
  id: string;
  channel: string;
  /** Label shown on the link — always says "search", never a video title. */
  label: string;
  url: string;
  /** Why this channel helps — a factual description of the channel,
   *  never a claim about a specific video. */
  why: string;
};

export function youTubeSearchUrl(query: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

export function khanAcademySearchUrl(topic: string): string {
  return `https://www.khanacademy.org/search?page_search_query=${encodeURIComponent(topic)}`;
}

const MATH_PHYSICS_CS_RE =
  /\b(math|algebra|geometry|calculus|trigonometry|statistics|probability|linear algebra|physics|mechanics|quantum|relativity|electricity|magnetism|optics|thermodynamics|computer|programming|algorithm|calculus|derivative|integral|vector|matrix|neural|machine learning)\b/i;

const CHEMISTRY_MATH_RE =
  /\b(chem|organic|inorganic|reaction|molecule|atom|periodic|acid|base|stoichiometry|equilibrium|kinetics|algebra|calculus|trigonometry|geometry|physics|math)\b/i;

export function isMathPhysicsCsTopic(topic: string): boolean {
  return MATH_PHYSICS_CS_RE.test(topic);
}

export function isChemistryMathTopic(topic: string): boolean {
  return CHEMISTRY_MATH_RE.test(topic);
}

/** Channel search links for one topic: Khan Academy, CrashCourse
 *  and TED-Ed always; The Organic Chemistry Tutor for chemistry /
 *  maths topics; 3Blue1Brown for maths / physics / CS topics. */
export function buildWatchNextLinks(topic: string): WatchNextLink[] {
  const t = topic.trim();
  if (!t) return [];
  const links: WatchNextLink[] = [
    {
      id: "khan",
      channel: "Khan Academy",
      label: `Search Khan Academy for ${t}`,
      url: khanAcademySearchUrl(t),
      why: "Free step-by-step lessons that walk through the topic slowly, with practice questions.",
    },
    {
      id: "crashcourse",
      channel: "CrashCourse",
      label: `Search YouTube: CrashCourse ${t}`,
      url: youTubeSearchUrl(`CrashCourse ${t}`),
      why: "A fast, engaging overview — good for a first pass or a refresher before the details.",
    },
    {
      id: "ted-ed",
      channel: "TED-Ed",
      label: `Search YouTube: TED-Ed ${t}`,
      url: youTubeSearchUrl(`TED-Ed ${t}`),
      why: "Short animated explainers that make the idea stick.",
    },
  ];
  if (isChemistryMathTopic(t)) {
    links.push({
      id: "organic-chemistry-tutor",
      channel: "The Organic Chemistry Tutor",
      label: `Search YouTube: The Organic Chemistry Tutor ${t}`,
      url: youTubeSearchUrl(`The Organic Chemistry Tutor ${t}`),
      why: "Worked examples and practice problems, step by step.",
    });
  }
  if (isMathPhysicsCsTopic(t)) {
    links.push({
      id: "3blue1brown",
      channel: "3Blue1Brown",
      label: `Search YouTube: 3Blue1Brown ${t}`,
      url: youTubeSearchUrl(`3Blue1Brown ${t}`),
      why: "Visual, intuition-first explanations — you see why the maths works, not just the formula.",
    });
  }
  return links;
}

// ---------------------------------------------------------------------------
// Read More — trustworthy sources, Quick Overview vs Deep Dive
// ---------------------------------------------------------------------------

export type ReadMoreGroup = "quick" | "deep";

export type ReadMoreLink = {
  id: string;
  source: string;
  /** Label shown on the link. Search links say "search"; browse
   *  links say "browse"; article links name the specific article
   *  (Wikipedia only — its title came from Wikipedia's own search
   *  API, see lib/wikiArticle.ts). */
  label: string;
  url: string;
  group: ReadMoreGroup;
  /** "search" opens that source's search for the topic; "browse"
   *  opens a verified browse page (the source has no verified
   *  topic-search URL); "article" opens one specific article whose
   *  URL was verified against the source's own API — see
   *  READ_MORE_DISCLAIMER. */
  kind: "search" | "browse" | "article";
  /** Plain note about what the link does. Search/browse notes only
   *  ever say what searching or browsing that source will find;
   *  article notes name the article the link opens. */
  note: string;
};

/**
 * The one honest line for the Read More section (the component
 * renders this under the heading): these links are searches, not
 * direct articles. A verified-article resolver would need a server
 * route that fetches and parses each source's search page (a
 * browser fetch is CORS-blocked and the sources' search pages are
 * not oEmbed-verifiable the way /api/videos verifies YouTube
 * videos), so until such a route exists the section says plainly
 * what the links are instead of claiming articles it never
 * verified.
 */
export const READ_MORE_DISCLAIMER =
  "Most links below open that source's search for your topic — open a search and pick the article that matches. When Wikipedia has an article for your topic it appears first as a direct link to that article.";

export function britannicaSearchUrl(topic: string): string {
  return `https://www.britannica.com/search?query=${encodeURIComponent(topic)}`;
}

export function ck12SearchUrl(topic: string): string {
  return `https://www.ck12.org/search/?q=${encodeURIComponent(topic)}`;
}

export function smithsonianSearchUrl(topic: string): string {
  return `https://www.si.edu/search?search_api_fulltext=${encodeURIComponent(topic)}`;
}

/** OpenStax has no verified topic-search URL, so this is the
 *  verified browse page — pick the subject that matches the topic. */
export const OPENSTAX_SUBJECTS_URL = "https://openstax.org/subjects";

/** PhET has no verified topic-search URL, so this is the verified
 *  filter/browse page for its simulations. */
export const PHET_BROWSE_URL = "https://phet.colorado.edu/en/simulations/filter";

const STEM_RE =
  /\b(physics|chemistry|biology|math|science|earth|energy|force|atom|molecule|cell|electric|magnet|wave|motion|gravity|quantum|calculus|algebra|geometry|statistic|ecology|geology|astronomy|planet|climate|chemical|organic|electron|photon|heat|thermodynamic|optic|mechanic|genetic|evolution|anatomy|physiology|neuroscience|computer|programming|engineering|robot|light|sound|mass|velocity|acceleration|pressure|temperature|density|current|voltage|circuit|photosynthesis|respiration|chlorophyll|enzyme|protein|dna|rna|bacteria|virus|plant|animal|species|ecosystem|ocean|rock|mineral|soil|weather|carbon|nitrogen|oxygen|hydrogen|solar|volcano|earthquake|fossil|nutrient|vitamin|hormone|immune|vaccine|disease)\b/i;

/** True when the topic is science / technology / engineering /
 *  maths — the only topics PhET simulations cover. */
export function isStemTopic(topic: string): boolean {
  return STEM_RE.test(topic);
}

/** Read More links for one topic. Quick Overview is always
 *  Britannica + CK-12 (real search URLs). Deep Dive is OpenStax
 *  (browse by subject — no verified topic search exists) +
 *  Smithsonian (real search URL) + PhET (browse page, STEM topics
 *  only). Every link's label says "Search" or "Browse" and its note
 *  describes searching that source — none of them names a specific
 *  article, because no article URL was verified for this topic.
 *  A verified direct article (Wikipedia, resolved by
 *  /api/wiki-article) is added separately by the hub via
 *  wikipediaArticleLink below — it goes first in Quick Overview. */
export function buildReadMoreLinks(topic: string): ReadMoreLink[] {
  const t = topic.trim();
  if (!t) return [];
  const links: ReadMoreLink[] = [
    {
      id: "britannica",
      source: "Britannica",
      label: `Search Britannica for ${t}`,
      url: britannicaSearchUrl(t),
      group: "quick",
      kind: "search",
      note: "Search Britannica's fact-checked articles for a short overview of your topic.",
    },
    {
      id: "ck12",
      source: "CK-12",
      label: `Search CK-12 for ${t}`,
      url: ck12SearchUrl(t),
      group: "quick",
      kind: "search",
      note: "Search CK-12's free textbook-style lessons and practice for your topic.",
    },
    {
      id: "openstax",
      source: "OpenStax",
      label: "Browse OpenStax textbooks by subject",
      url: OPENSTAX_SUBJECTS_URL,
      group: "deep",
      kind: "browse",
      note: "OpenStax has no topic search link we could verify — browse its free textbooks and pick the subject that matches.",
    },
    {
      id: "smithsonian",
      source: "Smithsonian",
      label: `Search the Smithsonian for ${t}`,
      url: smithsonianSearchUrl(t),
      group: "deep",
      kind: "search",
      note: "Search the Smithsonian's articles, objects and explainers for your topic.",
    },
  ];
  if (isStemTopic(t)) {
    links.push({
      id: "phet",
      source: "PhET Simulations",
      label: "Browse PhET interactive simulations",
      url: PHET_BROWSE_URL,
      group: "deep",
      kind: "browse",
      note: "Hands-on science and maths simulations from the University of Colorado — browse and pick the one for your topic.",
    });
  }
  return links;
}

/**
 * The Quick Overview link for a Wikipedia article resolved by
 * /api/wiki-article. The title and URL come from Wikipedia's own
 * search API (lib/wikiArticle.ts) — the link opens that exact
 * article, not a search page. The hub prepends this to the search
 * links; when there is no article it adds nothing.
 */
export function wikipediaArticleLink(article: { title: string; url: string }): ReadMoreLink {
  return {
    id: "wikipedia",
    source: "Wikipedia",
    label: `Read: ${article.title}`,
    url: article.url,
    group: "quick",
    kind: "article",
    note: `The Wikipedia article for ${article.title} — the full article, not a search page.`,
  };
}

/** Format a file size for display ("1.2 MB", "843 KB"). */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
