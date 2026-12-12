/**
 * Viral marketing engine — pure seed structure (Wave 46, spec
 * Dec 12 16:27 EST; hidden_files/marketing-engine-spec-2026-12-12.md).
 *
 * Zero-budget, founder-approved only: this module defines the
 * 3 original series, the 5 audience formats (A–E), and the exact
 * 7-day posting calendar, and builds one week's ready-for-approval
 * queue rows from ORIGINAL hooks written here. It contains no
 * trend data at all — trend_notes starts empty and is only ever
 * filled by the Sunday-night live trend scan (marketing_trend_scans,
 * migration 0077). Nothing here posts anywhere; there are no
 * posting integrations. The owner approves exact wording/video in
 * /admin/marketing before anything goes public under his name.
 *
 * Production rules baked into every script outline (spec): zero
 * off-topic screens, real StudySMART screens/graphics only,
 * glowing circles/callouts, burned-in captions, warm voiceover.
 */

// ---------------------------------------------------------------------------
// Series (original, spec verbatim names)
// ---------------------------------------------------------------------------

export type MarketingSeriesId =
  | "beat-the-topic"
  | "big-red-button"
  | "juggling-subscriptions";

export interface MarketingSeries {
  id: MarketingSeriesId;
  name: string;
  premise: string;
}

export const MARKETING_SERIES: MarketingSeries[] = [
  {
    id: "beat-the-topic",
    name: "Can an 8th Grader's AI Beat [Topic] in 60 Seconds?",
    premise:
      "A real topic goes in, the 60-second timer runs on screen, and the guide/test builds live — real screens only, win or lose shown honestly.",
  },
  {
    id: "big-red-button",
    name: "The Big Red Button Test",
    premise:
      "One big red button, one press: a whole study guide, flashcard deck, or Arena game appears from a single topic or photo of notes.",
  },
  {
    id: "juggling-subscriptions",
    name: "Juggling Subscriptions vs. 1 App",
    premise:
      "The pile of separate study apps a family pays for, juggled on screen, versus the one app that does guides, flashcards, Arena, and music practice.",
  },
];

export function seriesById(id: MarketingSeriesId): MarketingSeries {
  const found = MARKETING_SERIES.find((s) => s.id === id);
  if (!found) throw new Error(`Unknown marketing series: ${id}`);
  return found;
}

// ---------------------------------------------------------------------------
// Audience formats A–E (spec verbatim)
// ---------------------------------------------------------------------------

export type AudienceFormatId = "A" | "B" | "C" | "D" | "E";

export interface AudienceFormat {
  id: AudienceFormatId;
  audience: string;
  aspectRatio: string;
  /** Null where the spec sets no duration (E: 16:9 + carousels). */
  minSeconds: number | null;
  maxSeconds: number | null;
  durationLabel: string;
  platforms: string[];
  hashtags: string[];
}

export const AUDIENCE_FORMATS: AudienceFormat[] = [
  {
    id: "A",
    audience: "Students",
    aspectRatio: "9:16",
    minSeconds: 12,
    maxSeconds: 20,
    durationLabel: "12–20s",
    platforms: ["TikTok", "Instagram Reels", "YouTube Shorts"],
    hashtags: ["#StudyTok", "#StudySMART", "#StudentLife", "#StudyTips"],
  },
  {
    id: "B",
    audience: "Band/Choir",
    aspectRatio: "9:16",
    minSeconds: 15,
    maxSeconds: 25,
    durationLabel: "15–25s",
    platforms: ["TikTok", "Instagram Reels", "YouTube Shorts"],
    hashtags: ["#BandTok", "#ChoirTok", "#MusicPractice", "#StudySMART"],
  },
  {
    id: "C",
    audience: "Teachers",
    aspectRatio: "9:16",
    minSeconds: 25,
    maxSeconds: 45,
    durationLabel: "25–45s",
    platforms: ["TikTok", "Instagram Reels", "YouTube Shorts"],
    hashtags: ["#TeacherTok", "#EdTech", "#TeachersOfTikTok", "#StudySMART"],
  },
  {
    id: "D",
    audience: "Parents",
    aspectRatio: "9:16",
    minSeconds: 25,
    maxSeconds: 40,
    durationLabel: "25–40s",
    platforms: ["TikTok", "Instagram Reels", "YouTube Shorts"],
    hashtags: ["#ParentingTips", "#HomeworkHelp", "#EdTech", "#StudySMART"],
  },
  {
    id: "E",
    audience: "Principals/Tech",
    aspectRatio: "16:9 + carousels",
    minSeconds: null,
    maxSeconds: null,
    durationLabel: "16:9 video + carousels",
    platforms: ["LinkedIn", "X"],
    hashtags: ["#EdTech", "#SchoolLeadership", "#K12", "#StudySMART"],
  },
];

export function formatById(id: AudienceFormatId): AudienceFormat {
  const found = AUDIENCE_FORMATS.find((f) => f.id === id);
  if (!found) throw new Error(`Unknown audience format: ${id}`);
  return found;
}

export function isAudienceFormatId(value: unknown): value is AudienceFormatId {
  return value === "A" || value === "B" || value === "C" || value === "D" || value === "E";
}

// ---------------------------------------------------------------------------
// 7-day calendar (spec exact, all EST). Sunday carries two formats
// (A & D), so one week builds 8 queue rows.
// ---------------------------------------------------------------------------

export type MarketingDay =
  | "Monday"
  | "Tuesday"
  | "Wednesday"
  | "Thursday"
  | "Friday"
  | "Saturday"
  | "Sunday";

export interface CalendarSlot {
  day: MarketingDay;
  /** 24-hour EST, e.g. "16:15". */
  timeEst24h: string;
  /** Display label, e.g. "4:15 PM EST". */
  timeLabel: string;
  audienceFormats: AudienceFormatId[];
  seriesId: MarketingSeriesId;
  /** Slot focus note from the spec (Friday is the Arena slot). */
  focus: string;
}

export const WEEKLY_CALENDAR: CalendarSlot[] = [
  {
    day: "Monday",
    timeEst24h: "16:15",
    timeLabel: "4:15 PM EST",
    audienceFormats: ["A"],
    seriesId: "beat-the-topic",
    focus: "After-school student hook",
  },
  {
    day: "Tuesday",
    timeEst24h: "07:15",
    timeLabel: "7:15 AM EST",
    audienceFormats: ["C"],
    seriesId: "big-red-button",
    focus: "Before-school teacher hook",
  },
  {
    day: "Wednesday",
    timeEst24h: "16:30",
    timeLabel: "4:30 PM EST",
    audienceFormats: ["B"],
    seriesId: "big-red-button",
    focus: "After-rehearsal band/choir hook",
  },
  {
    day: "Thursday",
    timeEst24h: "19:30",
    timeLabel: "7:30 PM EST",
    audienceFormats: ["D"],
    seriesId: "juggling-subscriptions",
    focus: "Evening parent hook",
  },
  {
    day: "Friday",
    timeEst24h: "15:45",
    timeLabel: "3:45 PM EST",
    audienceFormats: ["A"],
    seriesId: "beat-the-topic",
    focus: "Arena",
  },
  {
    day: "Saturday",
    timeEst24h: "11:00",
    timeLabel: "11:00 AM EST",
    audienceFormats: ["E"],
    seriesId: "juggling-subscriptions",
    focus: "Principal/tech director post",
  },
  {
    day: "Sunday",
    timeEst24h: "18:30",
    timeLabel: "6:30 PM EST",
    audienceFormats: ["A", "D"],
    seriesId: "beat-the-topic",
    focus: "Sunday-night reset: students + parents",
  },
];

// ---------------------------------------------------------------------------
// Queue rows + status flow. Nothing auto-posts: a row only moves
// when the founder acts in /admin/marketing.
// ---------------------------------------------------------------------------

export type MarketingStatus =
  | "ready-for-approval"
  | "approved"
  | "posted"
  | "rejected";

export const MARKETING_STATUSES: MarketingStatus[] = [
  "ready-for-approval",
  "approved",
  "posted",
  "rejected",
];

export function isMarketingStatus(value: unknown): value is MarketingStatus {
  return (
    value === "ready-for-approval" ||
    value === "approved" ||
    value === "posted" ||
    value === "rejected"
  );
}

const STATUS_TRANSITIONS: Record<MarketingStatus, MarketingStatus[]> = {
  // Founder approves the exact wording/video, or rejects it.
  "ready-for-approval": ["approved", "rejected"],
  // Approved = cleared to post by hand; posted is recorded after.
  // An approved row can still be pulled back to rejected.
  approved: ["posted", "rejected"],
  // Posted is terminal history.
  posted: [],
  // A rejected row can be reworked and re-queued.
  rejected: ["ready-for-approval"],
};

export function nextMarketingStatuses(from: MarketingStatus): MarketingStatus[] {
  return [...STATUS_TRANSITIONS[from]];
}

export function canTransitionMarketingStatus(
  from: MarketingStatus,
  to: MarketingStatus
): boolean {
  return STATUS_TRANSITIONS[from].includes(to);
}

/** One marketing_queue row (camelCase mirror of migration 0077). */
export interface MarketingQueueDraft {
  weekKey: string;
  day: MarketingDay;
  scheduledTimeEst: string;
  audienceFormat: AudienceFormatId;
  series: string;
  title: string;
  script: string;
  caption: string;
  hashtags: string;
  videoUrl: string | null;
  status: MarketingStatus;
  /** Empty until the Sunday trend scan fills it — never invented. */
  trendNotes: string;
}

// ---------------------------------------------------------------------------
// Week keys (ISO week, e.g. "2026-W51")
// ---------------------------------------------------------------------------

export function isWeekKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(value);
}

export function weekKeyForDate(date: Date): string {
  // ISO 8601 week: weeks start Monday; week 1 holds the first Thursday.
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7; // Mon=1 … Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // shift to this week's Thursday
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function weekSeed(weekKey: string): number {
  const match = /^(\d{4})-W(\d{2})$/.exec(weekKey);
  if (!match) return 0;
  return Number(match[1]) * 53 + Number(match[2]);
}

// ---------------------------------------------------------------------------
// Original hooks. Written for StudySMART only — no borrowed trend
// formats, no invented stats or results. {topic} rotates through
// real school topics by week so consecutive weeks differ.
// ---------------------------------------------------------------------------

const TOPIC_POOL = [
  "fractions",
  "the water cycle",
  "photosynthesis",
  "the American Revolution",
  "quadratic equations",
  "cell division",
  "Spanish verb conjugations",
  "the periodic table",
  "Shakespeare's Macbeth",
  "World War II causes",
  "plate tectonics",
  "probability",
];

interface HookTemplate {
  title: string;
  scriptBeats: string[];
}

const HOOKS: Record<string, HookTemplate[]> = {
  "Monday-A": [
    {
      title: "Can an 8th grader's AI beat {topic} in 60 seconds?",
      scriptBeats: [
        "Frame 1: timer at 60.0, topic typed into the real StudySMART guide box.",
        "Press generate — real guide streaming in, glowing circle on the first module.",
        "Timer stops; flip to the practice questions. End card: try your topic free.",
      ],
    },
    {
      title: "I gave my AI {topic} and a 60-second timer. Watch what it builds.",
      scriptBeats: [
        "Frame 1: handwritten topic card next to the real app screen.",
        "Generate live; punch-in zoom on flashcards appearing.",
        "One practice question answered on screen. End card: your turn.",
      ],
    },
  ],
  "Tuesday-C": [
    {
      title: "The Big Red Button Test: one press, a whole {topic} lesson set",
      scriptBeats: [
        "Frame 1: big red button over the real teacher dashboard.",
        "Press it — guide, flashcards, and quiz build from the one topic.",
        "Glowing circle on the class code. End card: free for your classroom to try.",
      ],
    },
    {
      title: "Teachers: press one button, get a {topic} guide your class can actually use",
      scriptBeats: [
        "Frame 1: blank lesson-plan page, then the real StudySMART screen.",
        "Generate the guide live; scroll the modules with ease-in-out motion.",
        "Show the share-to-class step. End card: try it with tomorrow's topic.",
      ],
    },
  ],
  "Wednesday-B": [
    {
      title: "The Big Red Button Test, band edition: sheet music in, practice plan out",
      scriptBeats: [
        "Frame 1: real Music Studio upload screen, part selected.",
        "Press the button — note breakdown and practice scorecard appear.",
        "Glowing circle on the hardest measure. End card: bring your part, try free.",
      ],
    },
    {
      title: "Choir kids: one button turns your part into a practice scorecard",
      scriptBeats: [
        "Frame 1: choir folder down, phone up — real Music Studio screen.",
        "Upload the part; calibration and pitch test shown for real.",
        "Scorecard reveal. End card: sing it again and beat your score.",
      ],
    },
  ],
  "Thursday-D": [
    {
      title: "Juggling subscriptions vs. 1 app: the homework edition",
      scriptBeats: [
        "Frame 1: juggling app icons — flashcards app, quiz app, homework app.",
        "Icons drop; one real StudySMART screen does all three jobs.",
        "Glowing circle on the free plan. End card: one app, try it free.",
      ],
    },
    {
      title: "How many study apps is your family paying for? We counted ours.",
      scriptBeats: [
        "Frame 1: subscription list scrolling on a real phone screen.",
        "Cut to the single StudySMART hub: guides, Arena, music practice.",
        "End card: start free, upgrade only if it earns it.",
      ],
    },
  ],
  "Friday-A": [
    {
      title: "Arena Friday: can an 8th grader's AI beat {topic} before the room fills?",
      scriptBeats: [
        "Frame 1: real Battle Arena lobby, join code big on screen.",
        "Generate the {topic} game live while players join.",
        "First question drops. End card: host your own room free.",
      ],
    },
    {
      title: "60 seconds to build a {topic} battle. Then we play it.",
      scriptBeats: [
        "Frame 1: timer + real Arena create screen.",
        "Game builds; glowing circle on the join QR.",
        "Countdown to question one. End card: challenge your friends.",
      ],
    },
  ],
  "Saturday-E": [
    {
      title: "Juggling subscriptions vs. 1 app: what a school actually needs",
      scriptBeats: [
        "16:9: the tool pile schools juggle — guides, flashcards, games, music practice.",
        "Real StudySMART school screens: role codes, class codes, teacher portal.",
        "Carousel companion: one slide per tool replaced, honest free start.",
      ],
    },
    {
      title: "One platform for guides, flashcards, Arena, and music practice — built by a student",
      scriptBeats: [
        "16:9: founder intro over real product screens, no stock footage.",
        "Walk the school admin view; glowing circles on codes and controls.",
        "Carousel companion: rollout steps a tech director can verify.",
      ],
    },
  ],
  "Sunday-A": [
    {
      title: "Sunday reset: beat {topic} in 60 seconds before Monday does",
      scriptBeats: [
        "Frame 1: Monday's topic on a sticky note, timer ready.",
        "Real guide builds live; flashcards flip on the beat.",
        "End card: set up your week free tonight.",
      ],
    },
    {
      title: "The 60-second Sunday challenge: {topic}, one timer, one AI",
      scriptBeats: [
        "Frame 1: backpack by the door, phone timer at 60.0.",
        "Generate the guide; punch-in on the practice test.",
        "End card: beat your own time next Sunday.",
      ],
    },
  ],
  "Sunday-D": [
    {
      title: "Sunday night, sorted: one app for the whole school week",
      scriptBeats: [
        "Frame 1: the week ahead — homework, quiz, band practice — on one calendar.",
        "Real StudySMART screens for each: guide, flashcards, Music Studio.",
        "End card: start free tonight, no card needed.",
      ],
    },
    {
      title: "Juggling subscriptions vs. 1 app: the Sunday-night parent edition",
      scriptBeats: [
        "Frame 1: juggling the family's study-app icons.",
        "One hub replaces the pile; glowing circle on progress snapshot sharing.",
        "End card: see your child's real progress, free to start.",
      ],
    },
  ],
};

const PRODUCTION_RULES =
  "Production: real StudySMART screens only (zero off-topic screens), glowing circles/callouts, burned-in captions, warm voiceover.";

function fillTopic(text: string, topic: string): string {
  return text.split("{topic}").join(topic);
}

export function buildCaption(title: string, format: AudienceFormat): string {
  const cta =
    format.id === "E"
      ? "Built by an 8th grader. Free to start — link in comments."
      : "Try it free — link in bio.";
  return `${title}\n${cta}`;
}

/**
 * Build one week's queue drafts: 8 rows (Sunday A + D share the
 * 6:30 PM EST slot). Deterministic per weekKey; hooks rotate by
 * week. trendNotes is always empty here — only the Sunday live
 * trend scan may fill it, never this builder.
 */
export function buildMarketingWeekQueue(weekKey: string): MarketingQueueDraft[] {
  if (!isWeekKey(weekKey)) {
    throw new Error(`Invalid week key: ${weekKey} (expected e.g. 2026-W51)`);
  }
  const seed = weekSeed(weekKey);
  const rows: MarketingQueueDraft[] = [];
  let slotIndex = 0;
  for (const slot of WEEKLY_CALENDAR) {
    for (const formatId of slot.audienceFormats) {
      const format = formatById(formatId);
      const templates = HOOKS[`${slot.day}-${formatId}`] ?? [];
      const template = templates[(seed + slotIndex) % templates.length];
      const topic = TOPIC_POOL[(seed + slotIndex * 3) % TOPIC_POOL.length];
      const title = fillTopic(template.title, topic);
      const script = [
        `Series: ${seriesById(slot.seriesId).name}`,
        `Format ${format.id} (${format.audience}) · ${format.aspectRatio} · ${format.durationLabel} · ${format.platforms.join(", ")}`,
        ...template.scriptBeats.map(
          (beat, i) => `${i + 1}. ${fillTopic(beat, topic)}`
        ),
        PRODUCTION_RULES,
      ].join("\n");
      rows.push({
        weekKey,
        day: slot.day,
        scheduledTimeEst: slot.timeLabel,
        audienceFormat: formatId,
        series: seriesById(slot.seriesId).name,
        title,
        script,
        caption: buildCaption(title, format),
        hashtags: format.hashtags.join(" "),
        videoUrl: null,
        status: "ready-for-approval",
        trendNotes: "",
      });
      slotIndex += 1;
    }
  }
  return rows;
}
