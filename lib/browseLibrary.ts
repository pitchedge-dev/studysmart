/**
 * Wave 64 — Browse as the public SEO guide library (Aarav Dec 26:
 * "that's the purpose of browse, update browse so it's like that").
 *
 * Pure logic only: the publish quality gate, honest SEO copy built
 * from the guide's real fields, related-guide picking, cover URL
 * resolution, and subject-shelf grouping. Nothing here invents
 * content — every string is derived from the row the owner chose
 * to publish, and private rows never reach this module (callers
 * filter is_public server-side; see lib/browseServer.ts).
 */

import { autoImageUrl, isCurrentAutoImageUrl } from "./autoImage";
import { browseMetaOf, browseTitleOf, type BrowseRowLike } from "./browseSearch";
import { countGuideQuestions } from "./questionCount";

export type PublicRowLike = BrowseRowLike & {
  cover_image_url?: string | null;
  subtopic?: string | null;
  is_public?: boolean;
};

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}
function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function asString(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/* ------------------------------------------------------------------ */
/* Publish quality gate                                                */
/* ------------------------------------------------------------------ */

/**
 * Personal-information patterns that must never go public. Applied
 * to the visible text (title/topic/summary/key terms/author). This
 * is a seatbelt, not a guarantee — the publish copy still tells the
 * owner anyone on Google can find it and to check first.
 */
const PII_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: "an email address", re: /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i },
  // SSN-shaped xxx-xx-xxxx
  { label: "an ID number", re: /\b\d{3}-\d{2}-\d{4}\b/ },
  // US phone: (555) 123-4567 / 555-123-4567 / +1 555 123 4567
  {
    label: "a phone number",
    re: /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\b\d{3})[\s.-]\d{3}[\s.-]\d{4}\b/,
  },
  // Street address: "30 Cherry Brook Rd" / "123 Main Street"
  {
    label: "a street address",
    re: /\b\d{1,6}\s+[A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,3}\s+(?:St|Street|Rd|Road|Ave|Avenue|Blvd|Ln|Lane|Dr|Drive|Ct|Court|Way|Pl|Place)\b/,
  },
  { label: "a password or code", re: /\b(?:password|passcode|otp|verification code)\s*(?:is|:|=)\s*\S+/i },
];

export function findPersonalInfo(text: string): string | null {
  for (const { label, re } of PII_PATTERNS) {
    if (re.test(text)) return label;
  }
  return null;
}

/** Minimums for the public library. Guides are built to a 20-question
 *  floor; 10 is the publish floor so a real, complete guide is never
 *  blocked by a top-up shortfall, while a stub/empty generation is.
 *  Games generate 10-100; 5 is their floor. */
export const PUBLISH_MIN_GUIDE_QUESTIONS = 10;
export const PUBLISH_MIN_GAME_QUESTIONS = 5;
export const PUBLISH_MIN_GUIDE_TEXT_CHARS = 200;

export type PublishGateResult = { ok: boolean; reasons: string[] };

/**
 * Can this row go public? Checked at publish time (lib/supabase
 * setGuidePublic) so every publish surface — GuideView, YourGuides,
 * Battle Arena — is gated the same way. Unpublishing is never gated.
 * Already-public rows are grandfathered: this only runs on publish.
 */
export function publishQualityGate(row: {
  topic?: string | null;
  kind?: string | null;
  guide?: unknown;
  game?: unknown;
  quiz?: unknown;
  author_name?: string | null;
}): PublishGateResult {
  const reasons: string[] = [];
  const guide = asRecord(row.guide) ?? {};
  const title = asString(guide.guideTitle) || asString(guide.title) || asString(row.topic);

  if (title.length < 3) {
    reasons.push("Give the guide a clear topic title before publishing.");
  }
  // A topic that is a whole pasted note dump makes a junk public page.
  if (asString(row.topic).length > 300 || title.length > 140) {
    reasons.push(
      "The topic looks like pasted notes rather than a topic name — rename it to the topic before publishing."
    );
  }

  if (row.kind === "game") {
    const questions = asArray(asRecord(row.game)?.questions).length;
    if (questions < PUBLISH_MIN_GAME_QUESTIONS) {
      reasons.push(
        `Battle Arena games need at least ${PUBLISH_MIN_GAME_QUESTIONS} questions to publish (this one has ${questions}).`
      );
    }
  } else {
    let questions = countGuideQuestions(guide).total;
    if (!Array.isArray(guide.quiz) && Array.isArray(row.quiz)) {
      questions += (row.quiz as unknown[]).filter(
        (q) => asString(asRecord(q)?.question) !== ""
      ).length;
    }
    if (questions < PUBLISH_MIN_GUIDE_QUESTIONS) {
      reasons.push(
        `Guides need at least ${PUBLISH_MIN_GUIDE_QUESTIONS} practice questions to publish (this one has ${questions}). Regenerate or top it up first.`
      );
    }
    const textChars =
      asString(guide.summary).length + asString(guide.studyGuide).length;
    const modules = asArray(guide.modules).length;
    if (textChars < PUBLISH_MIN_GUIDE_TEXT_CHARS && modules < 2) {
      reasons.push(
        "This guide is too thin to publish — it needs a real summary and study content first."
      );
    }
  }

  const visibleText = [
    title,
    asString(row.topic),
    asString(row.author_name),
    asString(guide.summary),
    ...asArray(guide.keyTerms).flatMap((t) => {
      const rec = asRecord(t);
      return [asString(rec?.term), asString(rec?.definition)];
    }),
  ].join("\n");
  const pii = findPersonalInfo(visibleText);
  if (pii) {
    reasons.push(
      `This looks like it contains ${pii}. Remove personal information before publishing — anyone on Google will be able to find it.`
    );
  }

  return { ok: reasons.length === 0, reasons };
}

/* ------------------------------------------------------------------ */
/* Covers                                                              */
/* ------------------------------------------------------------------ */

/**
 * The cover to show for a public item (path or absolute URL).
 * Stored v5 cover wins; a stored https cover is used as-is; anything
 * stale/missing re-derives the v5 /api/cover-image URL. User-uploaded
 * data-URL covers are NOT used on public pages (they can be huge and
 * are not shareable URLs) — the derived topic cover stands in.
 */
export function publicCoverPath(row: PublicRowLike): string {
  const stored = row.cover_image_url ?? "";
  if (isCurrentAutoImageUrl(stored)) return stored;
  if (/^https:\/\//i.test(stored) && !stored.includes("pollinations")) return stored;
  return autoImageUrl({
    title: browseTitleOf(row),
    subject: row.subject_tag ?? undefined,
    kind: row.kind === "game" ? "arena" : "guide",
  });
}

/* ------------------------------------------------------------------ */
/* Honest SEO copy from real fields                                    */
/* ------------------------------------------------------------------ */

export function cleanTopicLabel(row: PublicRowLike): string {
  const title = browseTitleOf(row)
    .replace(/\bstudy guide\b/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return title || asString(row.topic) || "Study guide";
}

/** Meta description: the guide's own summary when it has one, else a
 *  factual sentence built from real counts/subject/level. ≤160 chars. */
export function publicGuideDescription(row: PublicRowLike): string {
  const guide = asRecord(row.guide) ?? {};
  const summary = asString(guide.summary).replace(/\s+/g, " ");
  const meta = browseMetaOf(row);
  const topic = cleanTopicLabel(row);
  const fallback =
    row.kind === "game"
      ? `Play a free ${topic} Battle Arena game on StudySMART — ${meta.questionCount} questions${meta.subjectLabel ? `, ${meta.subjectLabel}` : ""}. Make your own game from any topic free.`
      : `Free ${topic} study guide on StudySMART — key concepts, key terms and ${meta.questionCount} practice questions${meta.levelLabel ? ` for ${meta.levelLabel}` : ""}. Make your own guide from your notes free.`;
  const text = summary.length >= 60 ? summary : fallback;
  return text.length > 160 ? `${text.slice(0, 157).trimEnd()}…` : text;
}

export type PublicFaq = { q: string; a: string };

/**
 * FAQ structured data, honest by construction: the guide's own
 * generated FAQ when present, plus factual questions answered from
 * real fields (question count, coverage list). Never invented facts.
 */
export function publicGuideFaqs(row: PublicRowLike, limit = 6): PublicFaq[] {
  const guide = asRecord(row.guide) ?? {};
  const topic = cleanTopicLabel(row);
  const meta = browseMetaOf(row);
  const faqs: PublicFaq[] = [];

  for (const item of asArray(guide.faq)) {
    const rec = asRecord(item);
    const q = asString(rec?.question) || asString(rec?.q);
    const a = asString(rec?.answer) || asString(rec?.a);
    if (q && a) faqs.push({ q, a });
    if (faqs.length >= limit) return faqs;
  }

  const modules = asArray(guide.modules)
    .map((m) => asString(asRecord(m)?.title))
    .filter(Boolean);
  if (modules.length > 0 && faqs.length < limit) {
    faqs.push({
      q: `What does this ${topic} study guide cover?`,
      a: `It covers ${modules.join(", ")}.`,
    });
  }
  if (meta.questionCount > 0 && faqs.length < limit) {
    faqs.push({
      q: `How many practice questions are in this ${topic} guide?`,
      a: `This guide has ${meta.questionCount} practice questions with hints, built for active-recall studying on StudySMART.`,
    });
  }
  if (faqs.length < limit) {
    faqs.push({
      q: `Can I make my own ${topic} study guide?`,
      a: `Yes — StudySMART turns your own notes, a photo, or just the topic "${topic}" into a personal study guide with practice questions, free to start.`,
    });
  }
  return faqs.slice(0, limit);
}

/* ------------------------------------------------------------------ */
/* Related guides + subject shelves                                    */
/* ------------------------------------------------------------------ */

/**
 * Related public items for internal linking: same subject_tag first
 * (the backfilled classifier tag), then same kind, newest first
 * within each tier. Excludes the item itself. Real rows only.
 */
export function relatedPublicGuides<T extends PublicRowLike>(
  row: PublicRowLike,
  all: T[],
  limit = 6
): T[] {
  const others = all.filter((r) => r.id !== row.id);
  const byRecent = (a: T, b: T) =>
    Date.parse(b.published_at ?? b.created_at) -
    Date.parse(a.published_at ?? a.created_at);
  const sameSubject = others
    .filter((r) => row.subject_tag && r.subject_tag === row.subject_tag)
    .sort(byRecent);
  const sameKind = others
    .filter((r) => !sameSubject.includes(r) && r.kind === row.kind)
    .sort(byRecent);
  const rest = others
    .filter((r) => !sameSubject.includes(r) && !sameKind.includes(r))
    .sort(byRecent);
  return [...sameSubject, ...sameKind, ...rest].slice(0, limit);
}

export type SubjectShelf<T> = { subject: string; items: T[] };

/**
 * Group public items into subject shelves using the stored
 * subject_tag (backfilled on every row Dec 26). Untagged items land
 * on an honest "More subjects" shelf, never a guessed subject.
 * Shelves ordered by size, biggest first.
 */
export function subjectShelves<T extends PublicRowLike>(rows: T[]): SubjectShelf<T>[] {
  const bySubject = new Map<string, T[]>();
  for (const row of rows) {
    const subject = asString(row.subject_tag) || "More subjects";
    const list = bySubject.get(subject) ?? [];
    list.push(row);
    bySubject.set(subject, list);
  }
  return [...bySubject.entries()]
    .map(([subject, items]) => ({ subject, items }))
    .sort((a, b) => b.items.length - a.items.length || a.subject.localeCompare(b.subject));
}
