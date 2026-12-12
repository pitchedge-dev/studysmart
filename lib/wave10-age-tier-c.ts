/**
 * Wave 10, Job 2 (Worker C, group 2) — age-tier vocabulary helpers.
 *
 * Shared by the nine AI routes in this group (warmup, bell-ringer,
 * teach-back, debate, concept-map, snap-to-solve, video-explainer,
 * video-summary, music-part). These live in lib, not in the route
 * files: Next.js route modules may only export handlers and route
 * config, so a prompt builder exported from a route.ts fails the
 * generated route-type check (`next build` / `tsc --noEmit`).
 *
 * Two jobs:
 *
 * 1. Tier resolution — the tier actually comes from the student:
 *    a valid tier in the request body first (the app sends the
 *    signed-in student's profile.age_tier), then the signed-in
 *    caller's profile tier read from their Supabase access token,
 *    then "middle" only when neither is available. Five of the
 *    nine callers send no ageTier today, so without the profile
 *    fallback every one of those generations silently defaulted
 *    to "middle".
 *
 * 2. Prompt builders — one per route, each taking the RESOLVED
 *    tier and interpolating the full tierGuidance() (promptModifier
 *    + tutor tone) into the prompt the provider sees, so the tier
 *    changes the VOCABULARY in the generated content: very simple
 *    words and short sentences for K–2, precise academic language
 *    for 9–12, precise professional language for 18+. The builders
 *    are pure, so lib/wave10-age-tier-c.test.ts pins them without
 *    calling any provider.
 *
 * No vocabulary lists are invented here — every wording instruction
 * comes from lib/ageTier.ts via tierGuidance().
 */
import {
  AGE_TIERS,
  ageTierById,
  tierGuidance,
  type AgeTierId,
} from "./ageTier";
import { getMyProfile, getSupabaseWithToken } from "./supabase";
import type { ExplainerStyle } from "./videoExplainer";
import type { MusicInstrument, MusicPart } from "./musicStudio";

/** A valid tier id, or null when the value is not one of the five
 *  tiers. Unknown / missing values are null, never an error. */
export function validTierId(value: unknown): AgeTierId | null {
  return typeof value === "string" && AGE_TIERS.some((t) => t.id === value)
    ? (value as AgeTierId)
    : null;
}

/** Read the caller's profile tier from their Supabase access token
 *  (same Bearer pattern as /api/classes/mine and lib/planServer).
 *  Null when there is no token, the token is not a signed-in user,
 *  or the profile has no tier. Never throws — any failure means
 *  "no profile tier", and the caller falls back to "middle". */
export async function profileAgeTier(headers: {
  get(name: string): string | null;
}): Promise<string | null> {
  try {
    const token =
      /^Bearer\s+(.+)$/i.exec(headers.get("authorization") ?? "")?.[1]?.trim() ?? null;
    if (!token) return null;
    const sb = getSupabaseWithToken(token);
    if (!sb) return null;
    const { data, error } = await sb.auth.getUser(token);
    const user = !error ? data?.user ?? null : null;
    if (!user) return null;
    const profile = await getMyProfile(user.id).catch(() => null);
    const tier = profile?.age_tier;
    return typeof tier === "string" && tier.trim() ? tier.trim() : null;
  } catch {
    return null;
  }
}

/** Resolve the tier for one request, in priority order: a valid
 *  tier in the body, then the signed-in caller's profile tier, then
 *  "middle". The profile lookup runs only when the body sent no
 *  valid tier, so the common case costs no extra round-trip. */
export async function resolveAgeTierId(
  bodyAgeTier: unknown,
  headers: { get(name: string): string | null }
): Promise<AgeTierId> {
  const bodyTier = validTierId(bodyAgeTier);
  if (bodyTier) return bodyTier;
  return validTierId(await profileAgeTier(headers)) ?? ageTierById(null).id;
}

/** The system prompt for the warmup, built from the resolved tier:
 *  tierGuidance() carries the tier's vocabulary instruction, so the
 *  tier actually changes the words in the questions, not just the
 *  moderation check. */
export function buildWarmupSystemPrompt(input: {
  guideTitle: string;
  conceptText: string;
  tierId: AgeTierId;
}): string {
  return (
    `You write a 5-minute exam-day warmup for the guide "${input.guideTitle}". ` +
    `Write 5 quick multiple-choice questions (3–4 options each, one correct answer, one-sentence explanation) covering the HIGHEST-YIELD concepts below — the ones most likely to be on the test. ` +
    `Every question must come from these concepts only; never invent a fact beyond them. Keep each question short — this is a 5-minute warmup, not a full test. ` +
    `${tierGuidance(input.tierId)} ` +
    `Concepts:\n${input.conceptText}`
  );
}

/** The system prompt for the bell-ringer, built from the resolved
 *  tier: tierGuidance() carries the tier's vocabulary instruction,
 *  so the tier actually changes the words in the questions. */
export function buildBellRingerSystemPrompt(input: {
  className: string;
  summary: string;
  tierId: AgeTierId;
}): string {
  return (
    `You write a bell-ringer for ${input.className}: 3 quick warmup questions from YESTERDAY'S lesson below. ` +
    `Each question is multiple-choice (3–4 options, one correct answer) plus one sentence on why it matters. ` +
    `Every question must come from the lesson summary only — never invent a fact beyond it. If the summary only supports fewer than 3 questions, write fewer and say so in whyItMatters. ` +
    `${tierGuidance(input.tierId)} ` +
    `Yesterday's lesson:\n${input.summary.slice(0, 4000)}`
  );
}

/** The teach-back grader's system prompt, built from the resolved
 *  tier. (Wave 10: the old "every sentence plain" instruction
 *  flattened every tier to the same plain wording, cancelling the
 *  high/college tiers' academic language — the vocabulary is now
 *  governed by the tier instead.) */
export function buildTeachBackSystemPrompt(input: {
  educationLevel: string;
  tierId: AgeTierId;
}): string {
  const levelHint = input.educationLevel
    ? ` The student is at ${input.educationLevel} level — judge the explanation at that level.`
    : "";
  return `You are StudySMART's teach-back grader. A student just tried to explain a concept from memory, as if teaching a beginner, with their notes closed. Grade ONLY against the source material from their own study guide below — never invent facts, and never mark the student down for missing something that is not in the source material. Score generously but honestly: 9-10 means every key point covered in plain words with nothing wrong; 7-8 means the core idea is right with a small gap; 4-6 means partly right with real gaps; 0-3 means the explanation is mostly wrong or empty. Name misconceptions plainly when the student said something incorrect. Keep every list short, and write the feedback in the vocabulary for this student's tier.${levelHint} ${tierGuidance(input.tierId)}`;
}

/** The debate partner's system prompt, built from the resolved
 *  tier: tierGuidance() carries the tier's vocabulary instruction,
 *  so the challenge, the evidence request and any grade are worded
 *  for this student, not just moderated. */
export function buildDebateSystemPrompt(input: {
  subject: string;
  position: string;
  notes: string;
  transcript: string;
  gradeMe: boolean;
  tierId: AgeTierId;
}): string {
  return (
    `You are a devil's-advocate debate partner for a ${input.subject} student. ` +
    `The student's position is: "${input.position}". ` +
    `Your job: argue the OPPOSITE side, find the weakest point in what the student just said, and challenge it with one sharp question that asks for EVIDENCE from their notes — a date, a quote, a source, a fact. ` +
    `Be fair but tough, and keep it short: one challenge, one evidence request. Never invent a historical fact or a quote — if you need a fact, ask the student for it. ` +
    (input.gradeMe
      ? ` The student asked to be graded: score their persuasiveness 1–10 from THIS debate only — how well they used evidence, answered challenges, and stayed consistent — and name one thing that was strong and one thing that was missing.`
      : ` Do not grade yet (grade is null) — just challenge.`) +
    `\nStudent's notes (the only evidence they may draw on):\n${input.notes}` +
    (input.transcript ? `\n\nDebate so far:\n${input.transcript}` : "") +
    `\n${tierGuidance(input.tierId)}`
  );
}

/** The system prompt for the concept map, built from the resolved
 *  tier: tierGuidance() carries the tier's vocabulary instruction,
 *  so the node details and edge labels are worded for this student,
 *  not just moderated. */
export function buildConceptMapSystemPrompt(input: {
  guideTitle: string;
  conceptText: string;
  tierId: AgeTierId;
}): string {
  return (
    `You build a concept map from the concepts below (guide: "${input.guideTitle}"). ` +
    `Return nodes (one per concept, id = its number as a string, label = the concept title, detail = one short phrase saying what it is) and edges (from/to are node ids; label = the relationship in 1–4 words, e.g. "causes", "is a type of", "needs"). ` +
    `Use ONLY the concepts listed — never add a concept, and never invent a relationship the concepts do not support. Keep edges to the clearest relationships (at most 20). ` +
    `${tierGuidance(input.tierId)} ` +
    `Concepts:\n${input.conceptText}`
  );
}

/** The system prompt for the photo reading, built from the resolved
 *  tier: tierGuidance() carries the tier's vocabulary instruction,
 *  so the misconception notes and the new practice problems are
 *  worded for this student, not just moderated. */
export function buildSnapToSolveSystemPrompt(input: {
  topic: string;
  tierId: AgeTierId;
}): string {
  return (
    `You look at a photo of a student's graded work (topic: ${input.topic}). ` +
    `Find the questions that are marked wrong — teacher crosses, circles, corrections, or wrong answers the student can see. ` +
    `For each mistake (at most 5): questionRef (the question number if visible, otherwise the question text as read), whatWentWrong (what the student wrote and why it is wrong), misconception (the likely misunderstanding behind it), confidence (low/medium/high — low when the handwriting or the mark is hard to read), and exactly 3 NEW practice problems on the same skill (question, correctAnswer, explanation) so the student can re-learn it. ` +
    `RULES: never invent a question number or answer you cannot see in the photo. If a mark is unclear, say so with low confidence instead of guessing. If NOTHING in the photo is marked wrong, return an empty mistakes list and say so in unreadableNote. Never claim perfect detection. ` +
    `${tierGuidance(input.tierId)}`
  );
}

const EXPLAINER_STYLE_GUIDANCE: Record<ExplainerStyle, string> = {
  quick:
    "A quick 60-second recap: EXACTLY 2 teach scenes, the essentials only, no worked examples. HARD LENGTH BUDGET: the whole video is about 60 seconds — total narration at most 140 words, each teach scene at most 36 words, hook/recap/closing at most 16–20 words each. Count your words; a longer script will be cut.",
  "deep-dive":
    "A deep-dive explainer (about 4–5 minutes): 5–6 teach scenes, step by step, with one worked example. HARD LENGTH BUDGET: total narration at most 520 words, each teach scene at most 60 words.",
  story:
    "Story-analogy mode (about 3 minutes): 4–5 teach scenes that teach the idea through one everyday story analogy, then name the real concept at the end of each scene. HARD LENGTH BUDGET: total narration at most 340 words, each teach scene at most 50 words.",
};

/** The script-writer's system prompt, built from the resolved tier.
 *  (Wave 10: this route used to interpolate only promptModifier —
 *  no tutor tone — and told the model the narration must be "plain
 *  conversational language", which flattened every tier to the same
 *  plain wording and cancelled the high/college tiers' academic
 *  language. It now uses the full tierGuidance() and the narration
 *  vocabulary is governed by the tier.) */
export function buildVideoExplainerSystemPrompt(input: {
  level: string;
  style: ExplainerStyle;
  topic: string;
  notes: string;
  tierId: AgeTierId;
}): string {
  return (
    `You write scripts for short animated explainer videos for a ${input.level} student, in a punchy narrated-listicle style: a scroll-stopper hook, key ideas taught one at a time with a visual gag each, a recap, and a closing question. ${tierGuidance(input.tierId)} ` +
    `${EXPLAINER_STYLE_GUIDANCE[input.style]} ` +
    `SCRIPT SHAPE — exactly this order: (1) ONE hook scene first (kind "concept", role "hook"): a surprising question or claim about THIS topic that makes the student stop and watch, 10–20 words of narration, on-screen text at most 6 bold words readable with the sound off, and a visual direction with a big expressive character reacting with a shocked face on a dressed set (never an empty room). The hook's claim must come from the topic/notes — never invent a shocking fact. ` +
    `(2) The teach scenes (kind "concept", role "teach", conceptId "concept-1", "concept-2", … in order): each has a short title, narration (spoken aloud, in the vocabulary for this student's age tier, within the style length budget above), on-screen text (at most 8 words — the key phrase only), a visual direction (a dressed set — classroom, garden, lab, space, library or stage, with props — where a big expressive character acts the idea out step by step), and a gag: ONE visual-gag moment tied to this exact idea that would get a laugh while it teaches (the character's face, a prop doing something silly — the gag must illustrate the concept, never mock the student). ` +
    `(3) ONE recap scene (kind "concept", role "recap"): 15–30 words restating ONLY the key phrases already taught, as a visual-gag recap (confetti, the character celebrating on a stage set). ` +
    `(4) ONE closing scene last (kind "concept", role "closing"): 10–20 words asking the student a question in the style of "Which one surprised you most?" — age-appropriate, inviting them to say it out loud or tell a friend. ` +
    `After EACH teach scene (never after the hook, recap or closing), add one practice scene (kind "practice", the SAME conceptId as the teach scene right before it): a small question about that same concept only — never about a different concept — with question, exactly 3 options, correctAnswer (one of the options), and a one-sentence explanation of why it is right, all in the vocabulary for this student's age tier. The practice scene's narration reads the question aloud (15 words or fewer). ` +
    `Teach ONLY what is in the topic and notes below — never invent a fact, study, number or example beyond them. If the notes are thin, keep the video short and say so in the hook scene's narration. ` +
    `Topic: ${input.topic || "(none — use the notes)"}\nNotes:\n${input.notes || "(no notes supplied — explain the topic at a general level and keep it short)"}`
  );
}

/** The video-summary user prompt, built from the resolved tier
 *  (Wave 10): the summary's vocabulary — the TL;DR, takeaways and
 *  vocabulary definitions — is written for this tier.
 *  tierGuidance() carries the tier's own wording instruction, so
 *  the tier changes the words in the summary, not just the
 *  moderation check. */
export function buildVideoSummaryPrompt(input: {
  /** Null when the topic must be derived from the transcript
   *  (transcript-only input — see resolveVideoSummaryTopic). */
  topic: string | null;
  educationLevel: string;
  transcript: string | null;
  videoTitle: string | null;
  sourceNote: string;
  tierId: AgeTierId;
}): string {
  const { topic, educationLevel, transcript, videoTitle, sourceNote, tierId } = input;
  const transcriptBlock =
    transcript !== null
      ? `LECTURE TRANSCRIPT (the video's own words — base the summary on this, not on general knowledge):\n\n${transcript}\n\n`
      : "";
  const topicLine =
    topic !== null
      ? `Summarize a video for a student. Topic: ${topic}.`
      : `Summarize a video for a student. Topic: derive a short title (under 10 words) from the transcript below — the title must come from what the transcript actually covers, never a generic title.`;
  const topicFieldLine =
    topic !== null
      ? `- topic: the topic, as a short title (use "${topic}" unless the transcript shows a clearly different topic).`
      : `- topic: the short title you derived from the transcript.`;
  const chaptersRule =
    transcript !== null
      ? `Chapters: ONLY include chapters whose timestamps appear IN THE TRANSCRIPT ABOVE (timestamps look like [MM:SS] or [HH:MM:SS]). Copy each timestamp exactly, converted to seconds. If the transcript has NO timestamps, return chapters: []. Never invent a timestamp.`
      : `Chapters: return chapters: [] — NO transcript was provided, so no timestamps exist. Never invent timestamps.`;
  return [
    topicLine,
    videoTitle ? `The video is titled "${videoTitle}".` : "",
    `Education level: ${educationLevel} — write at the right level for this student.`,
    `Age-appropriate language: ${tierGuidance(tierId)}`,
    sourceNote,
    "",
    transcriptBlock,
    `Return a JSON object with exactly these fields:`,
    topicFieldLine,
    `- tldr: a summary in EXACTLY 3 sentences — no more, no fewer. Each sentence ends with a period. This is a hard requirement.`,
    `- ${chaptersRule}`,
    `- takeaways: 4 to 6 core takeaways, each one clear sentence.`,
    `- vocabulary: up to 8 key terms from the video/transcript, each with a short definition written for this student's age tier. [] if there are no real terms.`,
    `- formulas: ONLY formulas actually stated in the transcript or central to this topic. [] if there are none — never invent a formula.`,
    ``,
    `HONESTY RULES: Only use facts from the transcript when one was provided. Do not invent studies, quotes, numbers, URLs, timestamps, or formulas. If something is not in the transcript, say so by leaving the field empty — never fill it with a guess.`,
  ]
    .filter((line) => line !== "")
    .join("\n");
}

/** The breakdown's system prompt, built from the resolved tier.
 *  The notes themselves are fixed pitch names, so the tier changes
 *  the words in the fingering hints — the only prose the student
 *  reads. tierGuidance() carries the tier's vocabulary instruction,
 *  and the fingering-hint rule below makes it explicit. */
export function buildMusicPartSystem(input: {
  instrument: MusicInstrument;
  part: MusicPart;
  title: string;
  tierId: AgeTierId;
}): string {
  return [
    "You break down one part of a piece of music note by note, for a student learning an instrument.",
    `Instrument: ${input.instrument}. Part: ${input.part}. Piece: "${input.title}".`,
    // Wording instruction + tutor tone for this tier.
    tierGuidance(input.tierId),
    "Return ONLY a JSON object, no other text, in exactly this shape:",
    '{"notes": [{"note": "C4", "letter": "C", "durationBeats": 1, "fingeringHint": "Right-hand thumb on middle C"}]}',
    "Rules:",
    "- note is scientific pitch notation (letter, optional # or b, octave number, e.g. C4, F#3, Bb4). Every note must be a real, parseable note name.",
    "- letter is the note's letter name (e.g. C, F sharp, B flat).",
    "- durationBeats is the length in beats, a positive number (fractions allowed, e.g. 0.5).",
    "- fingeringHint is one short, practical hint for playing this note on the chosen instrument (which finger, key, string, valve, or position). Write each hint in words this student can understand — simple everyday words for a young student, precise musical terms for an older student.",
    "- Break down ONLY the requested part — do not add other parts or instruments.",
    "- Only include notes supported by the sheet music, the pasted text, or the named piece. If the source does not support a full breakdown, return the notes you can support and no invented ones.",
    "- Keep the breakdown to at most 64 notes.",
  ].join("\n");
}
