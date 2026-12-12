/**
 * Per-section AI service registry (StudySMART "own AIs", Dec 5).
 *
 * WHY: one shared fallback chain meant a Gemini outage killed every
 * section at once, and a quota failure in one section burned the
 * budget every other section needed. Every section now has its OWN
 * named service with its own model preference order (via its
 * category + task weight), its own cache namespace, its own request
 * queue with its own concurrency cap, and its own circuit breaker —
 * so a failure in Guide AI cannot change Tutor AI's provider choice
 * or consume its budget.
 *
 * HONESTY: these are dedicated AI services — independent routing,
 * caching, queues and fallbacks around the existing live provider
 * chains. They are NOT freshly trained neural networks: training a
 * model per section needs training data, GPUs and budget that do not
 * exist on free tiers. No code, UI or test in this layer claims a
 * service is a trained custom model. Any future trained model lives
 * in backend/staging only (dual-track rule) and never switches the
 * live path until it is 100% tested.
 *
 * This file is pure data (no provider imports) so it stays cheap to
 * test. The model chain for a service is resolved in lib/ai/run.ts
 * from the service's category + weight via lib/providers.ts.
 */

import type { GenerationCategory } from "../providers";

export type AiServiceId = string;

export type AiServiceDefinition = {
  /** Stable id — also the cache namespace and the breaker/queue key. */
  id: AiServiceId;
  /** Display name, shown on the AI status view. */
  name: string;
  /** Which existing provider chain this service leads with. */
  category: GenerationCategory;
  /** light = cheap/fast models first; heavy = multimodal/vision first. */
  weight: "light" | "standard" | "heavy";
  /** Max concurrent provider calls for this service (its queue cap). */
  concurrency: number;
  /** Whether identical requests may be served from the shared cache. */
  cacheable: boolean;
  /** How long this service's cached answers live (ms). When
   *  omitted, the 1-hour default in lib/ai/cache.ts applies.
   *  Guide generation keeps 7 days — a generated guide is stable
   *  content, and a repeat topic hours or days later must still
   *  load from cache (Wave 19 Job A). */
  cacheTtlMs?: number;
  /** What the service does, in one plain sentence. */
  description: string;
};

export const AI_SERVICES: AiServiceDefinition[] = [
  {
    id: "guide-generation",
    name: "Guide AI",
    category: "guides",
    weight: "standard",
    concurrency: 2,
    cacheable: true,
    cacheTtlMs: 7 * 24 * 60 * 60 * 1000, // 7 days
    description: "Builds full study guides from notes, text or images.",
  },
  {
    id: "tutor-chat",
    name: "Tutor AI",
    category: "chat",
    weight: "light",
    concurrency: 6,
    cacheable: true,
    description: "Homework Help tutor — hints and short answers, never the final answer.",
  },
  {
    id: "builder-bot",
    name: "Builder Bot AI",
    category: "guides",
    weight: "standard",
    concurrency: 2,
    cacheable: true,
    description: "Edits, simplifies and adds to the student's own study guides.",
  },
  {
    id: "feedback",
    name: "Feedback AI",
    category: "practice",
    weight: "light",
    concurrency: 4,
    cacheable: false,
    description: "Grades student answers and triages improvement suggestions.",
  },
  {
    id: "teach-back",
    name: "Teach-Back AI",
    category: "practice",
    weight: "standard",
    concurrency: 3,
    cacheable: true,
    description: "Grades a student's explain-it-back answer against their own guide.",
  },
  {
    id: "homework-tools",
    name: "Homework Tools AI",
    category: "chat",
    weight: "light",
    concurrency: 4,
    cacheable: true,
    description: "Homework Help sub-tools: hints, mnemonics, thesis, word problems, code hints.",
  },
  {
    id: "arena-generation",
    name: "Arena AI",
    category: "games",
    weight: "standard",
    concurrency: 3,
    cacheable: true,
    description: "Generates full Battle Arena games — questions, matching cards, Blitz sets.",
  },
  {
    id: "music",
    name: "Music AI",
    category: "reasoning",
    weight: "heavy",
    concurrency: 2,
    cacheable: false,
    description: "Breaks sheet music into instrument parts and checks pitch note by note.",
  },
  {
    id: "video-explainer",
    name: "Video Studio AI",
    category: "guides",
    weight: "standard",
    concurrency: 2,
    cacheable: true,
    description: "Turns notes into narrated explainer video scripts and scenes.",
  },
  {
    id: "video-summary",
    name: "Video Research AI",
    category: "chat",
    weight: "light",
    concurrency: 3,
    cacheable: true,
    description: "Summarizes YouTube videos and transcripts with timestamps.",
  },
  {
    id: "teacher-material",
    name: "Teacher AI",
    category: "guides",
    weight: "standard",
    concurrency: 3,
    cacheable: true,
    description: "Generates remediation material, standards tags and AI material for teachers.",
  },
  {
    id: "syllabus-scan",
    name: "Syllabus AI",
    category: "reasoning",
    weight: "heavy",
    concurrency: 2,
    cacheable: false,
    description: "Reads syllabus photos and PDFs to extract quiz and test dates.",
  },
  {
    id: "snap-to-solve",
    name: "Snap-to-Solve AI",
    category: "reasoning",
    weight: "heavy",
    concurrency: 2,
    cacheable: false,
    description: "Reads a photo of homework to build targeted practice drills.",
  },
  {
    id: "warmup",
    name: "Warmup AI",
    category: "chat",
    weight: "light",
    concurrency: 4,
    cacheable: true,
    description: "Five-minute bell-ringers and exam-day warmups.",
  },
  {
    id: "debate",
    name: "Debate AI",
    category: "chat",
    weight: "light",
    concurrency: 3,
    cacheable: true,
    description: "Devil's-advocate debate partner for history and English.",
  },
  {
    id: "concept-map",
    name: "Concept Map AI",
    category: "chat",
    weight: "light",
    concurrency: 3,
    cacheable: true,
    description: "Builds interactive drag-and-drop concept maps from a guide.",
  },
  {
    id: "check-lines",
    name: "Step Checker AI",
    category: "practice",
    weight: "light",
    concurrency: 4,
    cacheable: true,
    description: "Checks each algebra step live and flags the exact line with the error.",
  },
  {
    id: "check-reasoning",
    name: "Reasoning Checker AI",
    category: "reasoning",
    weight: "standard",
    concurrency: 3,
    cacheable: false,
    description: "Checks worked reasoning, with vision when the student uploads a photo.",
  },
  {
    id: "exit-tickets",
    name: "Exit Ticket AI",
    category: "chat",
    weight: "light",
    concurrency: 4,
    cacheable: true,
    description: "Three-minute exit tickets and retake tickets for a class period.",
  },
  {
    id: "panic-mode",
    name: "Panic Mode AI",
    category: "chat",
    weight: "light",
    concurrency: 4,
    cacheable: true,
    description: "Strips a guide to the top 20% highest-probability facts before a test.",
  },
  {
    id: "personalized-practice",
    name: "Practice AI",
    category: "practice",
    weight: "standard",
    concurrency: 3,
    cacheable: true,
    description: "Generates similar problems, top-up questions and personal practice sets.",
  },
  {
    id: "transcribe",
    name: "Transcribe AI",
    category: "reasoning",
    weight: "heavy",
    concurrency: 2,
    cacheable: false,
    description: "Transcribes audio and video into text for study material.",
  },
  {
    id: "guide-extras",
    name: "Guide Extras AI",
    category: "guides",
    weight: "standard",
    concurrency: 3,
    cacheable: true,
    description: "Guide extras: relevel, spot-the-lie, career links, what-if, compare, hints.",
  },
  {
    id: "image-extraction",
    name: "Image Extraction AI",
    category: "reasoning",
    weight: "heavy",
    concurrency: 3,
    cacheable: false,
    description:
      "Reads uploaded photos in chunks (100+ image batches) and transcribes them for generation.",
  },
  {
    id: "default",
    name: "Study AI",
    category: "chat",
    weight: "light",
    concurrency: 4,
    cacheable: true,
    description: "Default service for any AI route without its own dedicated service.",
  },
];

const BY_ID = new Map(AI_SERVICES.map((s) => [s.id, s]));

/** Look up a service by id; unknown ids fall back to the default service. */
export function getService(serviceId: string): AiServiceDefinition {
  return BY_ID.get(serviceId) ?? BY_ID.get("default")!;
}

/** True when the id names a real registered service. */
export function isKnownService(serviceId: string): boolean {
  return BY_ID.has(serviceId);
}

/** Display names for the health endpoint, keyed by service id. */
export function serviceNames(): Record<string, string> {
  const names: Record<string, string> = {};
  for (const s of AI_SERVICES) names[s.id] = s.name;
  return names;
}

/**
 * Which service owns each API route. The nine high-traffic routes are
 * wired first; every other AI route maps here too so it runs through
 * its own service instead of the shared chain.
 */
export const ROUTE_SERVICE_MAP: Record<string, AiServiceId> = {
  "/api/generate": "guide-generation",
  "/api/enrich": "guide-generation",
  "/api/more-practice": "personalized-practice",
  "/api/chat": "tutor-chat",
  "/api/builder-bot": "builder-bot",
  "/api/feedback/triage": "feedback",
  "/api/teach-back": "teach-back",
  "/api/guide-extra": "guide-extras",
  "/api/generate-game": "arena-generation",
  "/api/infinite-practice": "arena-generation",
  "/api/music-part": "music",
  "/api/video-explainer": "video-explainer",
  "/api/video-summary": "video-summary",
  "/api/videos": "video-summary",
  "/api/school/ai-material": "teacher-material",
  "/api/tag-standards": "teacher-material",
  "/api/syllabus-scan": "syllabus-scan",
  "/api/snap-to-solve": "snap-to-solve",
  "/api/warmup": "warmup",
  "/api/bell-ringer": "warmup",
  "/api/debate": "debate",
  "/api/concept-map": "concept-map",
  "/api/check-lines": "check-lines",
  "/api/check-reasoning": "check-reasoning",
  "/api/exit-tickets": "exit-tickets",
  "/api/panic": "panic-mode",
  "/api/personalized-practice": "personalized-practice",
  "/api/transcribe": "transcribe",
  "/api/extract-images": "image-extraction",
};

/** Service for a route path, or "default" when the route has no dedicated service. */
export function serviceForRoute(routePath: string): AiServiceId {
  return ROUTE_SERVICE_MAP[routePath] ?? "default";
}
