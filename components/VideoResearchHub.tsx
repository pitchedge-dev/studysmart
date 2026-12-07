"use client";

import { useEffect, useRef, useState, type MutableRefObject } from "react";
import {
  BookOpen,
  Clock,
  ExternalLink,
  FileText,
  GraduationCap,
  Loader2,
  Play,
  Search,
  Sparkles,
  Upload,
  Youtube,
} from "lucide-react";
import { recordActivityNow, XP_PER_MASTERY, XP_PER_SECTION } from "@/lib/activity";
import { authedFetch } from "@/lib/authedFetch";
import type { AgeTierId } from "@/lib/ageTier";
import type { ResolvedGuideVideos } from "@/lib/guideSources";
import {
  applyCardMark,
  buildFlashcards,
  buildReadMoreLinks,
  buildWatchNextLinks,
  chapterWatchUrl,
  deckCounterPosition,
  EDUCATION_LEVELS,
  formatFileSize,
  formatTimestamp,
  parseYouTubeVideoId,
  READ_MORE_DISCLAIMER,
  summaryToPlainText,
  wikipediaArticleLink,
  youTubeWatchUrl,
  type CardMark,
  type Flashcard,
  type VideoSummary,
} from "@/lib/videoHub";
import type { WikiArticle } from "@/lib/wikiArticle";

type SummaryResponse = {
  summary: VideoSummary;
  summarySource: "transcript" | "topic";
  videoTitle: string | null;
  hasTranscript: boolean;
};

type VerifiedVideo = {
  videoId: string;
  title: string;
  channelTitle: string;
  thumbnail: string;
};

type DeckState = {
  cards: Flashcard[];
  /** Queue of card ids still to review, in order. Hard cards go
   *  back to the end; Easy cards leave the queue. */
  queue: string[];
  flipped: boolean;
  marks: Record<string, CardMark>;
  /** Card ids that earned mastery XP already (marked Easy after
   *  having been Hard) — XP is awarded once per card, never twice. */
  masteryAwarded: string[];
  /** Cards answered in this run — the deck counter's numerator.
   *  The queue length CANNOT be used for the counter: Hard/Good
   *  cards rejoin the queue, so it never shrinks on those marks
   *  and `cards.length - queue.length + 1` lags one card behind
   *  after every Hard/Good mark (live test 2026-12-04). */
  answered: number;
  /** Cards in this run — the deck counter's denominator: the full
   *  deck, or the weak subset when reviewing weak cards. */
  runTotal: number;
};

/**
 * Video & Research Hub — summarize a video (or a pasted lecture
 * transcript) at the student's level, then keep learning from it:
 * timestamped chapters, flashcards, verified follow-up videos, and
 * trustworthy reading.
 *
 * HONESTY RULES (enforced here and in lib/videoHub.ts):
 *  - An uploaded video file is for WATCHING alongside the summary
 *    only — it is never claimed to be transcribed.
 *  - Timestamps come ONLY from a supplied transcript. Without one
 *    the UI says so plainly and shows no chapters with timestamps.
 *  - Without a transcript the summary covers the video's TOPIC
 *    (identified from the real YouTube title via oEmbed, or typed
 *    by the student) — never presented as a summary of the video
 *    itself.
 *  - Every Watch Next video was verified to exist by /api/videos;
 *    anything else is a search link, labelled as a search. No
 *    duration is shown: the resolver returns none, and inventing
 *    one would be fabrication.
 *  - Read More is search links plus, when Wikipedia has an article
 *    for the topic, one direct link to that exact article
 *    (/api/wiki-article — the title came from Wikipedia's own
 *    search API, never from the typed topic). No other Read More
 *    link claims to be a specific article.
 *  - XP follows lib/activity.ts: a completed summary and one
 *    completed follow-up exploration per summary each count as a
 *    completed section (+15 XP); mastering a weak flashcard counts
 *    as a mastered concept (+25 XP). Clicks alone never earn XP,
 *    and no action awards XP twice.
 */
export default function VideoResearchHub({
  userId,
  ageTier,
  onTurnIntoGuide,
}: {
  /** The signed-in user's id (or null signed out) — the same
   *  userId={user?.id ?? null} pattern the other sections use. */
  userId?: string | null;
  /** Student's age/grade tier — the summary, takeaways and
   *  vocabulary definitions are worded for it. Optional: when
   *  absent, authedFetch below lets the route read the signed-in
   *  profile tier instead. */
  ageTier?: AgeTierId;
  /** Called with (topic, summary text, education level) when the
   *  student turns the summary into a study guide. The wiring agent
   *  connects this to the existing study-guide generator — the level
   *  the student already picked here carries over, so the guide is
   *  generated at the same level instead of falling back to
   *  unselected (live test 2026-12-04: the notes carried over but
   *  the level did not). */
  onTurnIntoGuide?: (
    topic: string,
    summary: string,
    educationLevel: string
  ) => void;
}) {
  const [videoUrl, setVideoUrl] = useState("");
  const [topicInput, setTopicInput] = useState("");
  const [transcript, setTranscript] = useState("");
  const [educationLevel, setEducationLevel] = useState("");
  const [file, setFile] = useState<{
    name: string;
    size: number;
    url: string;
  } | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<VideoSummary | null>(null);
  const [summarySource, setSummarySource] = useState<
    "transcript" | "topic" | null
  >(null);
  const [videoTitle, setVideoTitle] = useState<string | null>(null);
  const [hasTranscript, setHasTranscript] = useState(false);

  const [watchNext, setWatchNext] = useState<ResolvedGuideVideos | null>(
    null
  );
  const [watchNextLoading, setWatchNextLoading] = useState(false);

  /** Direct Wikipedia article for this summary's topic (Dec 5,
   *  Wave 1): resolved by /api/wiki-article from Wikipedia's own
   *  search API. Null when Wikipedia has no matching article or the
   *  lookup failed — the search links below still show. */
  const [wikiArticle, setWikiArticle] = useState<WikiArticle | null>(null);

  const [deck, setDeck] = useState<DeckState | null>(null);
  const [xpEvents, setXpEvents] = useState<string[]>([]);

  /** Summary keys that already earned their one-time XP, so a
   *  re-render or a second click can never double-award. */
  const summaryXpAwarded = useRef(new Set<string>());
  const exploreXpAwarded = useRef(new Set<string>());

  const youtubeId = parseYouTubeVideoId(videoUrl);
  const summaryKey = summary
    ? `${summary.topic}::${summary.tldr}`
    : null;

  // Revoke the uploaded file's object URL when it is replaced or
  // the component unmounts.
  const fileUrlRef = useRef<string | null>(null);
  useEffect(() => {
    return () => {
      if (fileUrlRef.current) URL.revokeObjectURL(fileUrlRef.current);
    };
  }, []);

  function onFileChange(f: File | null) {
    if (fileUrlRef.current) URL.revokeObjectURL(fileUrlRef.current);
    fileUrlRef.current = null;
    if (!f) {
      setFile(null);
      return;
    }
    const url = URL.createObjectURL(f);
    fileUrlRef.current = url;
    setFile({ name: f.name, size: f.size, url });
  }

  function awardXpOnce(
    keyRef: MutableRefObject<Set<string>>,
    key: string,
    kind: "section" | "mastery",
    label: string,
    xp: number
  ) {
    if (keyRef.current.has(key)) return;
    keyRef.current.add(key);
    recordActivityNow(kind, { userId: userId ?? null });
    setXpEvents((prev) => [...prev, `+${xp} XP — ${label}`]);
  }

  async function summarize() {
    if (loading) return;
    if (!educationLevel) {
      setError("Choose your education level first.");
      return;
    }
    if (!videoUrl.trim() && !transcript.trim() && !topicInput.trim() && !file) {
      setError(
        "Paste a video link or a lecture transcript — or type the topic — so there is something to summarize."
      );
      return;
    }
    setLoading(true);
    setError(null);
    setSummary(null);
    setDeck(null);
    setWatchNext(null);
    try {
      // authedFetch (Wave 10): the route reads ageTier from the
      // body first, then the signed-in profile — so the summary is
      // worded for this student even before an owner threads the
      // prop down. Signed out, a plain fetch and the route default.
      const res = await authedFetch("/api/video-summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoUrl: videoUrl.trim() || undefined,
          transcript: transcript.trim() || undefined,
          educationLevel,
          topic: topicInput.trim() || undefined,
          fileName: file?.name,
          ageTier,
        }),
        signal: AbortSignal.timeout(55000),
      });
      const data = (await res.json()) as SummaryResponse & { error?: string };
      if (!res.ok) {
        throw new Error(
          typeof data.error === "string" && data.error
            ? data.error
            : "The video could not be summarized right now. Please try again."
        );
      }
      if (!data.summary) {
        throw new Error(
          "The summary came back empty. Please try again."
        );
      }
      setSummary(data.summary);
      setSummarySource(data.summarySource);
      setVideoTitle(data.videoTitle ?? null);
      setHasTranscript(data.hasTranscript);
      // One completed section per summary — a finished summary is
      // a finished piece of study, like finishing a guide section.
      const key = `${data.summary.topic}::${data.summary.tldr}`;
      awardXpOnce(
        summaryXpAwarded,
        key,
        "section",
        "video summarized",
        XP_PER_SECTION
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "The video could not be summarized right now. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  // Watch Next: verified videos from the existing resolver
  // (/api/videos — AI suggestions verified with oEmbed, so a
  // hallucinated ID can never be shown). Runs once per summary.
  useEffect(() => {
    if (!summary) return;
    let cancelled = false;
    setWatchNextLoading(true);
    const params = new URLSearchParams({ topic: summary.topic });
    // authedFetch (Wave 10): /api/videos reads the ageTier query
    // param first, then the signed-in profile — the Bearer token
    // here is what lets a signed-in student get suggestions
    // moderated for their tier instead of Middle.
    authedFetch(`/api/videos?${params.toString()}`, {
      signal: AbortSignal.timeout(20000),
    })
      .then((res) => res.json())
      .then((data: ResolvedGuideVideos) => {
        if (cancelled) return;
        setWatchNext({
          videos: Array.isArray(data.videos) ? data.videos : [],
          khanVideos: Array.isArray(data.khanVideos)
            ? data.khanVideos
            : [],
          searchLinks: Array.isArray(data.searchLinks)
            ? data.searchLinks
            : [],
          khanSearchUrl:
            typeof data.khanSearchUrl === "string" ? data.khanSearchUrl : "",
        });
      })
      .catch(() => {
        if (cancelled) return;
        // The lookup failed — the channel search links below still
        // help, so the section shows those instead of an error.
        setWatchNext({
          videos: [],
          khanVideos: [],
          searchLinks: [],
          khanSearchUrl: "",
        });
      })
      .finally(() => {
        if (!cancelled) setWatchNextLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // Re-fetch only when the summary topic changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary?.topic]);

  // Read More: direct Wikipedia article for this summary's topic
  // (/api/wiki-article — Wikipedia's own search API, no key).
  // Runs once per summary; a miss or a failed lookup leaves the
  // article null, and the search links below still show.
  useEffect(() => {
    if (!summary) return;
    let cancelled = false;
    setWikiArticle(null);
    const params = new URLSearchParams({ topic: summary.topic });
    fetch(`/api/wiki-article?${params.toString()}`, {
      signal: AbortSignal.timeout(10000),
    })
      .then((res) => res.json())
      .then((data: { article?: WikiArticle | null }) => {
        if (cancelled) return;
        const a = data.article ?? null;
        setWikiArticle(
          a && typeof a.title === "string" && typeof a.url === "string" ? a : null
        );
      })
      .catch(() => {
        if (cancelled) return;
        setWikiArticle(null);
      });
    return () => {
      cancelled = true;
    };
    // Re-fetch only when the summary topic changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary?.topic]);

  /** One completed follow-up exploration per summary (first click
   *  on a Watch Next / Read More link). This is one completed
   *  activity, not XP per click — clicks alone never earn XP. */
  function onExploreResource() {
    if (!summaryKey) return;
    awardXpOnce(
      exploreXpAwarded,
      summaryKey,
      "section",
      "explored a follow-up resource",
      XP_PER_SECTION
    );
  }

  function startFlashcards() {
    if (!summary) return;
    const cards = buildFlashcards(summary);
    setDeck({
      cards,
      queue: cards.map((c) => c.id),
      flipped: false,
      marks: {},
      masteryAwarded: [],
      answered: 0,
      runTotal: cards.length,
    });
  }

  function markCard(mark: CardMark) {
    // Computed from the current deck state (not inside a state
    // updater): recordActivityNow must run exactly once per
    // mastery, and updaters can run twice in StrictMode dev.
    if (!deck || deck.queue.length === 0) return;
    const currentId = deck.queue[0];
    const wasHard = deck.marks[currentId] === "hard";
    const nextQueue = applyCardMark(deck.queue, currentId, mark);
    const nextMarks = { ...deck.marks, [currentId]: mark };
    let nextMasteryAwarded = deck.masteryAwarded;
    // Mastered a weak card: it was Hard before and is Easy now.
    // That is a mastered concept (+25 XP), once per card.
    if (
      mark === "easy" &&
      wasHard &&
      !deck.masteryAwarded.includes(currentId)
    ) {
      nextMasteryAwarded = [...deck.masteryAwarded, currentId];
      recordActivityNow("mastery", { userId: userId ?? null });
      setXpEvents((events) => [
        ...events,
        `+${XP_PER_MASTERY} XP — mastered a flashcard`,
      ]);
    }
    setDeck({
      ...deck,
      queue: nextQueue,
      flipped: false,
      marks: nextMarks,
      masteryAwarded: nextMasteryAwarded,
      answered: deck.answered + 1,
    });
  }

  function reviewWeakCards() {
    setDeck((prev) => {
      if (!prev) return prev;
      const weak = prev.cards
        .filter((c) => prev.marks[c.id] === "hard")
        .map((c) => c.id);
      if (weak.length === 0) return prev;
      return {
        ...prev,
        queue: weak,
        flipped: false,
        answered: 0,
        runTotal: weak.length,
      };
    });
  }

  const verifiedVideos: VerifiedVideo[] = summary
    ? [
        ...(watchNext?.khanVideos ?? []),
        ...(watchNext?.videos ?? []),
      ].slice(0, 4)
    : [];
  const channelLinks = summary ? buildWatchNextLinks(summary.topic) : [];
  // Verified videos first, then channel search links, so the
  // section always offers 4–6 follow-ups without ever showing a
  // video that was not verified.
  const searchLinksToShow = channelLinks.slice(
    0,
    Math.max(0, 6 - verifiedVideos.length)
  );
  const readMoreLinks = summary
    ? [
        // The verified direct article first, when Wikipedia has one
        // for this topic; otherwise the search links alone.
        ...(wikiArticle ? [wikipediaArticleLink(wikiArticle)] : []),
        ...buildReadMoreLinks(summary.topic),
      ]
    : [];
  const quickLinks = readMoreLinks.filter((l) => l.group === "quick");
  const deepLinks = readMoreLinks.filter((l) => l.group === "deep");

  const currentCard =
    deck && deck.queue.length > 0
      ? deck.cards.find((c) => c.id === deck.queue[0]) ?? null
      : null;
  const weakCount = deck
    ? deck.cards.filter((c) => deck.marks[c.id] === "hard").length
    : 0;
  const deckDone = deck !== null && deck.queue.length === 0;

  const sourceLabel = [
    videoUrl.trim() ? `Video link: ${videoUrl.trim()}` : "",
    file ? `Uploaded file: ${file.name}` : "",
    hasTranscript ? "Pasted lecture transcript" : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="space-y-6">
      {/* ------------------------------------------------ inputs */}
      <div className="card p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-base font-bold tracking-tight text-ink-900">
          <Youtube className="h-5 w-5 text-red-600" />
          Video &amp; Research Hub
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-ink-400">
          Paste a video link or a lecture transcript and get a summary
          at your level — then flashcards, follow-up videos, and
          reading on the same topic.
        </p>

        <div className="mt-4 space-y-4">
          <div>
            <label
              htmlFor="video-hub-url"
              className="text-sm font-bold tracking-tight text-ink-900"
            >
              Video link
            </label>
            <input
              id="video-hub-url"
              type="url"
              value={videoUrl}
              onChange={(e) => setVideoUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=…"
              className="input mt-1.5"
            />
            <p className="mt-1 text-xs leading-relaxed text-ink-400">
              A YouTube link or any other video link. The video itself
              is never watched by the app — without a transcript the
              summary covers the video&apos;s topic instead.
            </p>
          </div>

          <div>
            <label
              htmlFor="video-hub-topic"
              className="text-sm font-bold tracking-tight text-ink-900"
            >
              What is this video about? <span className="font-medium text-ink-400">(optional)</span>
            </label>
            <input
              id="video-hub-topic"
              type="text"
              value={topicInput}
              onChange={(e) => setTopicInput(e.target.value)}
              placeholder="e.g. Photosynthesis"
              className="input mt-1.5"
              maxLength={200}
            />
            <p className="mt-1 text-xs leading-relaxed text-ink-400">
              Needed when the link can&apos;t be identified (a
              non-YouTube link with no transcript) — otherwise the
              topic comes from the video title or the transcript.
            </p>
          </div>

          <div>
            <label
              htmlFor="video-hub-file"
              className="text-sm font-bold tracking-tight text-ink-900"
            >
              Or upload a video file
            </label>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <label
                htmlFor="video-hub-file"
                className="btn-secondary inline-flex cursor-pointer items-center gap-2"
              >
                <Upload className="h-4 w-4" />
                Choose a video file
              </label>
              <input
                id="video-hub-file"
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => onFileChange(e.target.files?.[0] ?? null)}
              />
              {file && (
                <span className="text-sm font-medium text-ink-500">
                  {file.name} · {formatFileSize(file.size)}
                  <button
                    type="button"
                    onClick={() => onFileChange(null)}
                    className="ml-2 font-bold text-brand-700 underline-offset-2 hover:underline"
                  >
                    Remove
                  </button>
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-ink-400">
              The file is for watching alongside your summary — it
              can&apos;t be transcribed, so add a transcript, a link,
              or the topic as well.
            </p>
          </div>

          <div>
            <label
              htmlFor="video-hub-transcript"
              className="text-sm font-bold tracking-tight text-ink-900"
            >
              Lecture transcript <span className="font-medium text-ink-400">(optional, but best for accuracy)</span>
            </label>
            <textarea
              id="video-hub-transcript"
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              rows={5}
              placeholder="Paste the lecture transcript here. If it has timestamps like [04:32], the chapters will link to those moments in the video."
              className="input mt-1.5 min-h-28 resize-y leading-relaxed"
            />
            <p className="mt-1 text-xs leading-relaxed text-ink-400">
              A transcript on its own is enough — the topic is taken from what the transcript
              covers, so no link is needed.
            </p>
          </div>

          <div>
            <label
              htmlFor="video-hub-level"
              className="text-sm font-bold tracking-tight text-ink-900"
            >
              Education level
            </label>
            <select
              id="video-hub-level"
              value={educationLevel}
              onChange={(e) => setEducationLevel(e.target.value)}
              className="input mt-1.5"
            >
              <option value="" disabled>
                Choose your level…
              </option>
              {EDUCATION_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs leading-relaxed text-ink-400">
              The summary is written at the right level for you — the
              same levels as Study Hub.
            </p>
          </div>

          {error && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
              {error}
            </p>
          )}

          <button
            type="button"
            onClick={summarize}
            disabled={loading}
            className="btn-primary inline-flex items-center gap-2 disabled:opacity-60"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Summarizing…
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                Summarize video
              </>
            )}
          </button>
        </div>
      </div>

      {/* ------------------------------------------------ video preview */}
      {(youtubeId || file) && (
        <div className="card p-5 sm:p-6">
          <h3 className="flex items-center gap-2 text-base font-bold tracking-tight text-ink-900">
            <Play className="h-5 w-5 text-brand-600" />
            Watch while you read
          </h3>
          {youtubeId ? (
            <div className="mt-3 aspect-video w-full overflow-hidden rounded-xl bg-ink-900">
              <iframe
                src={`https://www.youtube.com/embed/${youtubeId}`}
                title={videoTitle ?? "Video"}
                className="h-full w-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
          ) : file ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <video
              src={file.url}
              controls
              className="mt-3 max-h-96 w-full rounded-xl bg-ink-900"
            />
          ) : null}
          {videoUrl.trim() && !youtubeId && (
            <a
              href={videoUrl.trim()}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center gap-1.5 text-sm font-bold text-brand-700 underline-offset-2 hover:underline"
            >
              <ExternalLink className="h-4 w-4" />
              Open the video
            </a>
          )}
        </div>
      )}

      {/* ------------------------------------------------ summary */}
      {summary && (
        <div className="card p-5 sm:p-6">
          <h3 className="flex items-center gap-2 text-base font-bold tracking-tight text-ink-900">
            <FileText className="h-5 w-5 text-brand-600" />
            Summary: {summary.topic}
          </h3>
          {summarySource === "topic" && (
            <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-relaxed text-amber-800">
              No transcript was provided, so this covers the topic of
              the video — it is not a summary of the video itself.
              Paste the transcript for a summary of what the video
              actually says.
            </p>
          )}
          {xpEvents.length > 0 && (
            <p className="mt-2 text-sm font-bold text-emerald-700">
              {xpEvents[xpEvents.length - 1]}
            </p>
          )}

          <div className="mt-4">
            <p className="text-sm font-bold tracking-tight text-ink-900">
              TL;DR
            </p>
            <p className="mt-1 text-sm leading-relaxed text-ink-700">
              {summary.tldr}
            </p>
          </div>

          <div className="mt-5">
            <p className="text-sm font-bold tracking-tight text-ink-900">
              Chapters
            </p>
            {summary.chapters.length > 0 ? (
              <ul className="mt-2 space-y-2">
                {summary.chapters.map((ch) => {
                  const href = videoUrl.trim()
                    ? chapterWatchUrl(videoUrl.trim(), ch.timestampSeconds)
                    : null;
                  return (
                    <li
                      key={`${ch.timestampSeconds}-${ch.title}`}
                      className="flex items-baseline gap-2 text-sm"
                    >
                      <span className="inline-flex shrink-0 items-center gap-1 font-bold text-brand-700">
                        <Clock className="h-3.5 w-3.5" />
                        {formatTimestamp(ch.timestampSeconds)}
                      </span>
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={onExploreResource}
                          className="font-medium text-ink-700 underline-offset-2 hover:text-brand-700 hover:underline"
                        >
                          {ch.title}
                        </a>
                      ) : (
                        <span className="font-medium text-ink-700">
                          {ch.title}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-1 text-sm leading-relaxed text-ink-400">
                {!hasTranscript
                  ? "No transcript was provided, so chapters have no timestamps."
                  : "The transcript had no timestamps, so no timestamped chapters could be made."}
              </p>
            )}
          </div>

          <div className="mt-5">
            <p className="text-sm font-bold tracking-tight text-ink-900">
              Core takeaways
            </p>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink-700">
              {summary.takeaways.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </div>

          {summary.vocabulary.length > 0 && (
            <div className="mt-5">
              <p className="text-sm font-bold tracking-tight text-ink-900">
                Vocabulary
              </p>
              <dl className="mt-2 space-y-2">
                {summary.vocabulary.map((v) => (
                  <div key={v.term} className="text-sm leading-relaxed">
                    <dt className="inline font-bold text-ink-900">
                      {v.term}:{" "}
                    </dt>
                    <dd className="inline text-ink-700">{v.definition}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          {summary.formulas.length > 0 && (
            <div className="mt-5">
              <p className="text-sm font-bold tracking-tight text-ink-900">
                Formulas
              </p>
              <ul className="mt-2 space-y-1.5">
                {summary.formulas.map((f, i) => (
                  <li
                    key={i}
                    className="rounded-lg bg-ink-50 px-3 py-2 font-mono text-sm text-ink-800"
                  >
                    {f}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-6 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                if (onTurnIntoGuide) {
                  onTurnIntoGuide(
                    summary.topic,
                    summaryToPlainText(summary, sourceLabel || "Video & Research Hub"),
                    educationLevel
                  );
                }
              }}
              disabled={!onTurnIntoGuide}
              className="btn-primary inline-flex items-center gap-2 disabled:opacity-60"
              title={
                onTurnIntoGuide
                  ? "Turn this summary into a study guide"
                  : "Study-guide handoff is being connected"
              }
            >
              <BookOpen className="h-4 w-4" />
              Turn Into Study Guide
            </button>
            <button
              type="button"
              onClick={startFlashcards}
              className="btn-secondary inline-flex items-center gap-2"
            >
              <GraduationCap className="h-4 w-4" />
              Turn Into Flashcards
            </button>
          </div>
          {!onTurnIntoGuide && (
            <p className="mt-2 text-xs leading-relaxed text-ink-400">
              The study-guide button will work once the hub is connected
              to the guide generator.
            </p>
          )}
        </div>
      )}

      {/* ------------------------------------------------ flashcards */}
      {summary && deck && (
        <div className="card p-5 sm:p-6">
          <h3 className="flex items-center gap-2 text-base font-bold tracking-tight text-ink-900">
            <GraduationCap className="h-5 w-5 text-emerald-600" />
            Flashcards
          </h3>
          {deckDone ? (
            <div className="mt-3">
              <p className="text-sm leading-relaxed text-ink-700">
                Deck complete — nice work.{" "}
                {weakCount > 0
                  ? `${weakCount} card${weakCount === 1 ? "" : "s"} still need${weakCount === 1 ? "s" : ""} another look.`
                  : "You knew them all."}
              </p>
              {weakCount > 0 && (
                <button
                  type="button"
                  onClick={reviewWeakCards}
                  className="btn-secondary mt-3"
                >
                  Review the {weakCount} weak card{weakCount === 1 ? "" : "s"} again
                </button>
              )}
              <button
                type="button"
                onClick={startFlashcards}
                className="btn-secondary ml-2 mt-3"
              >
                Restart the deck
              </button>
            </div>
          ) : currentCard ? (
            <div className="mt-4 text-center">
              <p className="text-sm font-medium text-ink-400">
                {deckCounterPosition(deck.answered, deck.runTotal)} of{" "}
                {deck.runTotal}
                {weakCount > 0
                  ? ` · ${weakCount} marked hard`
                  : ""}
              </p>
              <button
                type="button"
                onClick={() =>
                  setDeck((prev) =>
                    prev ? { ...prev, flipped: !prev.flipped } : prev
                  )
                }
                className="card card-hover mx-auto mt-3 flex min-h-44 w-full max-w-md cursor-pointer flex-col items-center justify-center bg-gradient-to-br from-brand-50 to-white p-6 text-lg font-bold text-ink-900"
              >
                <span className="rounded-full bg-brand-100 px-2 py-0.5 text-xs font-bold text-brand-700">
                  {currentCard.kind === "vocabulary"
                    ? "Vocabulary"
                    : currentCard.kind === "formula"
                      ? "Formula"
                      : "Takeaway"}
                </span>
                <span className="mt-2">
                  {deck.flipped ? currentCard.back : currentCard.front}
                </span>
                <span className="mt-2 text-xs font-medium text-ink-400">
                  Tap to flip
                </span>
              </button>
              <div className="mt-3 flex justify-center gap-2">
                <button
                  type="button"
                  onClick={() => markCard("hard")}
                  className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-700 active:scale-[0.98]"
                >
                  Hard
                </button>
                <button
                  type="button"
                  onClick={() => markCard("good")}
                  className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-600 active:scale-[0.98]"
                >
                  Good
                </button>
                <button
                  type="button"
                  onClick={() => markCard("easy")}
                  className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.98]"
                >
                  Easy
                </button>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-ink-400">
                Hard cards come back at the end of the deck. Mark a
                card Easy after it was Hard and you&apos;ve mastered it.
              </p>
            </div>
          ) : null}
        </div>
      )}

      {/* ------------------------------------------------ watch next */}
      {summary && (
        <div className="card p-5 sm:p-6">
          <h3 className="flex items-center gap-2 text-base font-bold tracking-tight text-ink-900">
            <Youtube className="h-5 w-5 text-red-600" />
            Watch Next — more on {summary.topic}
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-400">
            Videos that explain the same topic, from trusted channels.
          </p>

          {watchNextLoading ? (
            <p className="mt-4 flex items-center gap-2 text-sm font-medium text-ink-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              Finding videos that explain this…
            </p>
          ) : verifiedVideos.length > 0 ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {verifiedVideos.map((v) => (
                <a
                  key={v.videoId}
                  href={youTubeWatchUrl(v.videoId)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={onExploreResource}
                  className="group flex items-center gap-3 rounded-xl border border-ink-100 bg-white p-3 transition hover:border-brand-300 hover:shadow-sm"
                >
                  <span className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg bg-ink-900">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={v.thumbnail}
                      alt=""
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                    <span className="absolute inset-0 flex items-center justify-center bg-black/25 transition group-hover:bg-black/10">
                      <Play className="h-5 w-5 fill-white text-white" />
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold leading-snug text-ink-900 group-hover:text-brand-700">
                      {v.title}
                    </span>
                    <span className="mt-0.5 block truncate text-xs font-medium text-ink-400">
                      {v.channelTitle} · YouTube · verified video
                    </span>
                  </span>
                  <ExternalLink className="h-4 w-4 shrink-0 text-ink-300 group-hover:text-brand-600" />
                </a>
              ))}
            </div>
          ) : (
            <p className="mt-3 flex items-center gap-2 text-sm font-medium text-ink-500">
              <Search className="h-4 w-4 text-ink-400" />
              No verified videos found for this topic yet — search the
              trusted channels below instead.
            </p>
          )}

          {searchLinksToShow.length > 0 && (
            <div className="mt-4">
              <p className="text-sm font-bold tracking-tight text-ink-900">
                Search the trusted channels
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {searchLinksToShow.map((link) => (
                  <a
                    key={link.id}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={onExploreResource}
                    className="chip inline-flex items-center gap-1.5 hover:border-brand-300 hover:text-brand-700"
                  >
                    <Youtube className="h-3.5 w-3.5 text-red-600" />
                    {link.label}
                  </a>
                ))}
              </div>
              <ul className="mt-3 space-y-1">
                {searchLinksToShow.map((link) => (
                  <li
                    key={link.id}
                    className="text-xs leading-relaxed text-ink-400"
                  >
                    <span className="font-bold text-ink-700">
                      {link.channel}:
                    </span>{" "}
                    {link.why}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="mt-3 text-xs leading-relaxed text-ink-400">
            These are search links to each channel, not specific videos
            — pick the video that clicks for you. Durations aren&apos;t
            shown because the video lookup doesn&apos;t return them;
            none are guessed.
          </p>
        </div>
      )}

      {/* ------------------------------------------------ read more */}
      {summary && (
        <div className="card p-5 sm:p-6">
          <h3 className="flex items-center gap-2 text-base font-bold tracking-tight text-ink-900">
            <BookOpen className="h-5 w-5 text-brand-600" />
            Read More — {summary.topic}
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-400">
            {READ_MORE_DISCLAIMER}
          </p>

          <div className="mt-4">
            <p className="text-sm font-bold tracking-tight text-ink-900">
              Quick Overview
            </p>
            <div className="mt-2 space-y-2">
              {quickLinks.map((link) => (
                <a
                  key={link.id}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={onExploreResource}
                  className="group flex items-start gap-3 rounded-xl border border-ink-100 bg-white p-3 transition hover:border-brand-300 hover:shadow-sm"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold text-ink-900 group-hover:text-brand-700">
                      {link.source} — {link.label}
                    </span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-ink-400">
                      {link.note}
                    </span>
                  </span>
                  <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-ink-300 group-hover:text-brand-600" />
                </a>
              ))}
            </div>
          </div>

          <div className="mt-5">
            <p className="text-sm font-bold tracking-tight text-ink-900">
              Deep Dive
            </p>
            <div className="mt-2 space-y-2">
              {deepLinks.map((link) => (
                <a
                  key={link.id}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={onExploreResource}
                  className="group flex items-start gap-3 rounded-xl border border-ink-100 bg-white p-3 transition hover:border-brand-300 hover:shadow-sm"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold text-ink-900 group-hover:text-brand-700">
                      {link.source} — {link.label}
                    </span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-ink-400">
                      {link.note}
                    </span>
                  </span>
                  <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-ink-300 group-hover:text-brand-600" />
                </a>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
