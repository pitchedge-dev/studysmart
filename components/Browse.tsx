"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BadgeCheck,
  BookOpen,
  Clock,
  Copy,
  Globe,
  GraduationCap,
  Heart,
  HelpCircle,
  Loader2,
  Play,
  Search,
  SlidersHorizontal,
  Swords,
  UserPlus,
  X,
} from "lucide-react";
import {
  addFavorite,
  getMyProfile,
  getSupabase,
  isSupabaseConfigured,
  listFriendships,
  listMyFavoriteIds,
  listPublicGuides,
  removeFavorite,
  saveGuideToAccount,
  type AppUser,
  type StudyGuideRow,
} from "@/lib/supabase";
import { recordOpenedAuthor, sendFriendRequestChecked } from "@/lib/friends";
import { coverImageOf } from "@/lib/coverImage";
import { generateItemCover } from "@/lib/itemCover";
import { resolveItemImage } from "@/lib/autoImage";
import AutoCover from "@/components/AutoCover";
import { autoClassifySubject, SUBJECT_TAGS, type SubjectTag } from "@/lib/subjectClassifier";
import {
  applyBrowseCriteria,
  browseCriteriaActive,
  browseMetaOf,
  BROWSE_LEVELS,
  BROWSE_SUBJECTS,
  DEFAULT_BROWSE_CRITERIA,
  updateBrowseCriteria,
  type BrowseCreatorMeta,
  type BrowseCriteria,
} from "@/lib/browseSearch";
import {
  browseCriteriaUrl,
  parseBrowseCriteriaUrl,
} from "@/lib/browseCriteriaUrl";
import type { SchoolVaultItem } from "@/lib/schoolVault";
import SchoolVault from "./SchoolVault";
import type { GameData } from "./BattleArena";
import type { GenerateResult } from "@/app/page";
import EmptyState from "./EmptyState";
import ShareWatermark from "./ShareWatermark";
import {
  BROWSE_ID_BY_SUBJECT, PERSONALIZATION_CHANGED_EVENT,
  orderBrowseSubjectIds, type Personalization,
} from "@/lib/personalization";
import { loadPersonalizationLocal } from "@/lib/personalizationStore";

function formatDate(value: string): string {
  try {
    return new Date(value).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return value;
  }
}

const selectClass =
  "w-full min-w-0 rounded-xl border border-ink-200 bg-white px-2.5 py-2 text-sm font-medium text-ink-800 shadow-sm outline-none transition focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15 disabled:opacity-50";
const labelClass = "mb-1 block text-xs font-bold text-ink-500";

export default function Browse({
  user,
  onOpenGuide,
  onOpenGuideDetail,
  onOpenGame,
  onGenerate,
  onGenerateWithTopic,
}: {
  user: AppUser | null;
  /** The optional guideId keys this copy for per-user error tracking. */
  onOpenGuide: (result: GenerateResult, guideId?: string | null) => void;
  /** Open a published guide on its own dedicated page (/guide/[id]). */
  onOpenGuideDetail?: (id: string) => void;
  onOpenGame: (game: GameData, topic: string) => void;
  /** Sends the user to Generate (empty-state button). */
  onGenerate?: () => void;
  /** Sends the user to Generate with the search text prefilled as
   *  the topic (zero-results button). Falls back to onGenerate. */
  onGenerateWithTopic?: (topic: string) => void;
}) {
  const [items, setItems] = useState<StudyGuideRow[]>([]);
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** Author id -> relationship, so each card can offer one-tap Add. */
  const [friendStatus, setFriendStatus] = useState<
    Record<string, "friend" | "pending">
  >({});
  const [sentIds, setSentIds] = useState<Set<string>>(new Set());
  // Wave 66: quiz answers reorder Browse shelves — the student's
  // subjects lead the chips and the default (unsorted) grid.
  const [personalization, setPersonalization] =
    useState<Personalization | null>(null);
  useEffect(() => {
    setPersonalization(loadPersonalizationLocal());
    const onChange = (e: Event) =>
      setPersonalization((e as CustomEvent<Personalization>).detail ?? null);
    window.addEventListener(PERSONALIZATION_CHANGED_EVENT, onChange);
    return () =>
      window.removeEventListener(PERSONALIZATION_CHANGED_EVENT, onChange);
  }, []);

  // Search + filters (Wave 43 Job C). The input updates instantly;
  // the applied query is debounced ~150ms so filtering runs against
  // each item's prebuilt search text, not per keystroke.
  const [queryInput, setQueryInput] = useState("");
  const [criteria, setCriteria] = useState<BrowseCriteria>(
    DEFAULT_BROWSE_CRITERIA
  );
  const [showFilters, setShowFilters] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  // School Vault tab (Wave 43 Job Q) + URL state (Job T): criteria
  // and the tab live in the URL so Back / a copied link restores
  // the exact view. Initialised from location.search on mount
  // (post-hydration, so SSR markup never mismatches).
  const [vaultTab, setVaultTab] = useState(false);
  const urlReadyRef = useRef(false);
  const urlSkipSyncRef = useRef(false);
  // One-field updates preserve the search text and every other
  // filter (Job I1); only Clear All Filters resets deliberately.
  const updateCriteria = (patch: Partial<BrowseCriteria>) =>
    setCriteria((c) => updateBrowseCriteria(c, patch));

  // Server-derived metadata (real favorite counts + creator
  // verification). "unavailable" disables the verified-only toggle
  // and Most Popular sort honestly instead of guessing.
  const [metaState, setMetaState] = useState<
    "idle" | "loading" | "ok" | "unavailable"
  >("idle");
  const [creators, setCreators] = useState<Record<string, BrowseCreatorMeta>>(
    {}
  );
  const [favoriteCounts, setFavoriteCounts] = useState<Record<string, number>>(
    {}
  );

  const [cloningId, setCloningId] = useState<string | null>(null);
  const [clonedIds, setClonedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    const t = setTimeout(() => {
      setCriteria((c) =>
        c.query === queryInput ? c : updateBrowseCriteria(c, { query: queryInput })
      );
    }, 150);
    return () => clearTimeout(t);
  }, [queryInput]);

  useEffect(() => {
    const applyUrl = () => {
      const parsed = parseBrowseCriteriaUrl(window.location.search);
      setCriteria(parsed.criteria);
      setQueryInput(parsed.criteria.query);
      setVaultTab(parsed.vault);
    };
    applyUrl();
    urlReadyRef.current = true;
    // The sync effect in this same commit still sees pre-URL
    // criteria; skip it so it cannot wipe the incoming link.
    urlSkipSyncRef.current = true;
    window.addEventListener("popstate", applyUrl);
    return () => window.removeEventListener("popstate", applyUrl);
  }, []);

  useEffect(() => {
    if (!urlReadyRef.current) return;
    if (urlSkipSyncRef.current) {
      urlSkipSyncRef.current = false;
      return;
    }
    const next = browseCriteriaUrl(
      criteria,
      vaultTab,
      window.location.pathname,
      window.location.search
    );
    const current = window.location.pathname + window.location.search;
    if (next !== current) {
      // Preserve history.state: it carries the {section} tag
      // goToSection wrote. Nulling it here (the old code) untagged
      // the Browse entry, so Back from /guide/[id] landed on an
      // entry the popstate handler ignored — Study Hub with Browse
      // params in the URL (Wave 43.1 defect 1).
      window.history.replaceState(window.history.state, "", next);
    }
  }, [criteria, vaultTab]);

  async function refresh() {
    setLoading(true);
    const [pub, favIds, friendships] = await Promise.all([
      listPublicGuides(),
      user ? listMyFavoriteIds(user.id) : Promise.resolve(new Set<string>()),
      user ? listFriendships(user.id) : Promise.resolve([]),
    ]);
    setItems(pub);
    setFavorites(favIds);
    if (user) {
      const byId: Record<string, "friend" | "pending"> = {};
      for (const r of friendships) {
        const other =
          r.requester_id === user.id ? r.addressee_id : r.requester_id;
        byId[other] = r.status === "accepted" ? "friend" : "pending";
      }
      setFriendStatus(byId);
    }
    setLoading(false);

    await loadMeta(pub);
  }

  // Favorite counts + creator verification come from the server
  // (favorites/membership RLS hides other people's rows from the
  // browser client). Failure disables those two controls with a
  // plain note + Retry, everything else still works.
  async function loadMeta(rows: StudyGuideRow[]) {
    if (rows.length === 0) {
      setMetaState("idle");
      return;
    }
    setMetaState("loading");
    try {
      const res = await fetch("/api/browse/meta", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guideIds: rows.map((r) => r.id) }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        favoriteCounts?: Record<string, number>;
        creators?: Record<string, BrowseCreatorMeta>;
      } | null;
      if (res.ok && data?.ok) {
        setFavoriteCounts(data.favoriteCounts ?? {});
        setCreators(data.creators ?? {});
        setMetaState("ok");
      } else {
        setMetaState("unavailable");
      }
    } catch {
      setMetaState("unavailable");
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Per-item metadata + prebuilt search text, rebuilt only when the
  // items or the server metadata change — never per keystroke.
  const withMeta = useMemo(
    () =>
      items.map((row) => ({
        row,
        meta: browseMetaOf(row, {
          creator: creators[row.user_id] ?? null,
          favoriteCount:
            metaState === "ok" ? (favoriteCounts[row.id] ?? 0) : null,
        }),
      })),
    [items, creators, favoriteCounts, metaState]
  );
  const visible = useMemo(() => {
    const base = applyBrowseCriteria(withMeta, criteria);
    const filtered = favoritesOnly
      ? base.filter((i) => favorites.has(i.row.id)) : base;
    // Default view only: their subjects' shelves first. An
    // explicit sort/filter choice always wins over personalization.
    if (!personalization || criteria.sort !== "recent" ||
        criteria.subject !== "all" || favoritesOnly) return filtered;
    const wanted = personalization.subjects
      .map((sub) => BROWSE_ID_BY_SUBJECT[sub])
      .filter((id): id is string => Boolean(id));
    if (wanted.length === 0) return filtered;
    const rank = new Map(wanted.map((id, i) => [id, i]));
    return filtered
      .map((item, i) => ({ item, i, r: rank.get(item.meta.subject ?? "") }))
      .sort((a, b) => {
        if (a.r !== undefined && b.r !== undefined) return a.r - b.r || a.i - b.i;
        if (a.r !== undefined) return -1;
        if (b.r !== undefined) return 1;
        return a.i - b.i;
      })
      .map((x) => x.item);
  }, [withMeta, criteria, favoritesOnly, favorites, personalization]);
  const subjectCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const i of withMeta) if (i.meta.subject) counts[i.meta.subject] = (counts[i.meta.subject] ?? 0) + 1;
    return counts;
  }, [withMeta]);
  const criteriaActive = browseCriteriaActive(criteria) || queryInput !== "" || favoritesOnly;

  function clearAll() {
    setQueryInput("");
    setFavoritesOnly(false);
    setCriteria(DEFAULT_BROWSE_CRITERIA);
  }

  function openItem(row: StudyGuideRow) {
    // Remember the author (id only) so Friends can suggest people
    // whose published guides you actually opened.
    recordOpenedAuthor(row.user_id);
    if (row.kind === "game" && row.game) {
      onOpenGame(row.game as unknown as GameData, row.topic);
      return;
    }
    // Published guides open on their own dedicated page.
    if (onOpenGuideDetail) {
      onOpenGuideDetail(row.id);
      return;
    }
    onOpenGuide(row.guide as unknown as GenerateResult, row.id);
  }

  async function toggleFavorite(row: StudyGuideRow) {
    if (!user) {
      setNotice("Sign in to favorite — it saves to your account.");
      return;
    }
    if (favorites.has(row.id)) {
      await removeFavorite(user.id, row.id);
      setFavorites((prev) => {
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
    } else {
      await addFavorite(user.id, row.id);
      setFavorites((prev) => new Set(prev).add(row.id));
      setNotice("Added to your favorites — find it under Your Study Guides.");
    }
  }

  /**
   * Clone to My Study Hub: a real copy saved to the signed-in
   * user's own guides (private by default), reusing the same save
   * path as saving a shared guide. Cloning uses no AI generation,
   * so it does not consume the Free plan's weekly generation cap
   * (that cap meters generation in the generate routes; there is
   * no saved-guide count cap to respect). Signed out = plain
   * sign-in prompt, never a fake success.
   */
  async function cloneItem(row: StudyGuideRow, title: string) {
    if (!user) {
      setNotice("Sign in to clone this into your Study Hub.");
      return;
    }
    setCloningId(row.id);
    try {
      const profile = await getMyProfile(user.id);
      const saved = await saveGuideToAccount({
        user,
        profile,
        topic: row.topic,
        educationLevel: row.education_level ?? "",
        testTiming: row.test_timing ?? "",
        guide: row.guide,
        quiz: row.quiz,
        kind: row.kind,
        game: row.game ?? null,
      });
      if (saved) {
        setClonedIds((prev) => new Set(prev).add(row.id));
        setNotice(
          `Cloned “${title}” to your Study Hub — find it under Your Study Guides.`
        );
      } else {
        setNotice("Could not clone that just now. Try again.");
      }
    } catch {
      setNotice("Could not clone that just now. Try again.");
    } finally {
      setCloningId(null);
    }
  }

  function openVaultItem(item: SchoolVaultItem) {
    if (item.contentType === "assignment") {
      setNotice(
        "Assignments open from “From Your Teachers” on your Study Hub."
      );
      return;
    }
    if (onOpenGuideDetail) onOpenGuideDetail(item.sourceId);
    else window.location.href = `/guide/${item.sourceId}`;
  }

  async function cloneVaultItem(item: SchoolVaultItem) {
    if (item.contentType === "assignment") {
      setNotice("Assignments can't be cloned — open yours from “From Your Teachers”.");
      return;
    }
    const sb = getSupabase();
    if (!sb) {
      setNotice("Could not clone that just now. Try again.");
      return;
    }
    // RLS admits approved members of the sharing school; the row
    // then goes through the exact public-Browse clone path.
    const { data } = await sb
      .from("study_guides")
      .select("*")
      .eq("id", item.sourceId)
      .maybeSingle();
    if (!data) {
      setNotice("Could not clone that just now. Try again.");
      return;
    }
    await cloneItem(data as StudyGuideRow, item.title);
  }

  if (!isSupabaseConfigured()) {
    return (
      <div className="card p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
          <Globe className="h-5 w-5 text-brand-600" /> Browse
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-500">
          Browse is not set up yet — the StudySMART Supabase project still
          needs to be connected. Once it is, guides and games people publish
          will appear here.
        </p>
      </div>
    );
  }

  const metaUnavailable = metaState === "unavailable";

  return (
    <div className="card p-5 sm:p-6">
      <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
        <Globe className="h-5 w-5 text-brand-600" /> Browse
      </h2>
      <p className="mt-1 text-sm text-ink-400">
        Study guides and Battle Arena games people chose to publish. Anyone can
        view them — nothing appears here unless its author published it.
      </p>

      {/* Published guides vs My School's Vault (Job Q) — a tab
          inside Browse, not a new top-level section. */}
      <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Browse views">
        <button
          type="button"
          role="tab"
          aria-selected={!vaultTab}
          onClick={() => setVaultTab(false)}
          className={`rounded-full px-3.5 py-1.5 text-sm font-bold ring-1 ring-inset transition ${
            !vaultTab
              ? "bg-brand-600 text-white ring-brand-600"
              : "bg-white text-ink-700 ring-ink-200 hover:ring-brand-300"
          }`}
        >
          Published guides
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={vaultTab}
          onClick={() => setVaultTab(true)}
          className={`rounded-full px-3.5 py-1.5 text-sm font-bold ring-1 ring-inset transition ${
            vaultTab
              ? "bg-brand-600 text-white ring-brand-600"
              : "bg-white text-ink-700 ring-ink-200 hover:ring-brand-300"
          }`}
        >
          My School&apos;s Vault
        </button>
      </div>

      {vaultTab ? (
        <div className="mt-4">
          {notice && <p className="feedback-neutral mb-3">{notice}</p>}
          <SchoolVault
            user={user}
            onOpenItem={openVaultItem}
            onCloneItem={(item) => void cloneVaultItem(item)}
          />
        </div>
      ) : (
        <>

      {/* Instant search */}
      <div className="relative mt-4">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
        <input
          type="search"
          value={queryInput}
          onChange={(e) => setQueryInput(e.target.value)}
          placeholder="Search study guides, topics, classes, or keywords..."
          aria-label="Search study guides, topics, classes, or keywords"
          className="input pl-10 pr-10"
        />
        {queryInput !== "" && (
          <button
            type="button"
            onClick={() => setQueryInput("")}
            aria-label="Clear search"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-ink-400 transition hover:bg-ink-50 hover:text-ink-700"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>


      {/* Quick subject chips with real counts (Kahoot/TPT pattern). */}
      <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Quick subject filters">
        <button type="button" onClick={() => updateCriteria({ subject: "all" })}
          className={`rounded-full px-3 py-1 text-xs font-bold ring-1 ring-inset transition ${criteria.subject === "all" ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-700 ring-ink-200 hover:ring-brand-300"}`}>
          All ({items.length})
        </button>
        {orderBrowseSubjectIds(BROWSE_SUBJECTS, personalization)
          .filter((sub) => (subjectCounts[sub.id] ?? 0) > 0).map((sub) => (
          <button key={sub.id} type="button" onClick={() => updateCriteria({ subject: criteria.subject === sub.id ? "all" : sub.id })}
            aria-pressed={criteria.subject === sub.id}
            className={`rounded-full px-3 py-1 text-xs font-bold ring-1 ring-inset transition ${criteria.subject === sub.id ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-700 ring-ink-200 hover:ring-brand-300"}`}>
            {sub.label} ({subjectCounts[sub.id]})
          </button>
        ))}
        {user && (
          <button type="button" onClick={() => setFavoritesOnly((v) => !v)} aria-pressed={favoritesOnly}
            className={`rounded-full px-3 py-1 text-xs font-bold ring-1 ring-inset transition ${favoritesOnly ? "bg-rose-500 text-white ring-rose-500" : "bg-white text-ink-700 ring-ink-200 hover:ring-rose-300"}`}>
            ♥ My favorites ({favorites.size})
          </button>
        )}
      </div>
      {personalization && personalization.subjects.length > 0 && (
        <p className="mt-2 text-xs font-semibold text-ink-400">
          Your subjects first — from your personalization quiz.
        </p>
      )}
      {/* Active filter chips: remove one at a time. */}
      {criteriaActive && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Active filters">
          <span className="text-xs font-bold text-ink-400">Active:</span>
          {criteria.subject !== "all" && <ActiveChip label={BROWSE_SUBJECTS.find((x) => x.id === criteria.subject)?.label ?? criteria.subject} onClear={() => updateCriteria({ subject: "all" })} />}
          {criteria.level !== "all" && <ActiveChip label={BROWSE_LEVELS.find((x) => x.id === criteria.level)?.label ?? criteria.level} onClear={() => updateCriteria({ level: "all" })} />}
          {criteria.contentType !== "all" && <ActiveChip label={criteria.contentType === "game" ? "Battle Arena games" : "Study guides"} onClear={() => updateCriteria({ contentType: "all" })} />}
          {criteria.duration !== "all" && <ActiveChip label={criteria.duration} onClear={() => updateCriteria({ duration: "all" })} />}
          {criteria.minQuestions > 0 && <ActiveChip label={`${criteria.minQuestions}+ questions`} onClear={() => updateCriteria({ minQuestions: 0 })} />}
          {criteria.verifiedOnly && <ActiveChip label="Verified only" onClear={() => updateCriteria({ verifiedOnly: false })} />}
          {favoritesOnly && <ActiveChip label="My favorites" onClear={() => setFavoritesOnly(false)} />}
          {queryInput.trim() && <ActiveChip label={`“${queryInput.trim()}”`} onClear={() => setQueryInput("")} />}
        </div>
      )}

      {/* Filters: collapsed behind a toggle on phones, always shown
          from sm up (Chromebook included). */}
      <button
        type="button"
        onClick={() => setShowFilters((v) => !v)}
        aria-expanded={showFilters}
        className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3 py-1.5 text-sm font-semibold text-ink-700 shadow-sm sm:hidden"
      >
        <SlidersHorizontal className="h-4 w-4" />
        {showFilters ? "Hide filters" : "Show filters"}
      </button>
      <div
        className={`mt-3 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 ${
          showFilters ? "grid" : "hidden sm:grid"
        }`}
      >
        <div className="min-w-0">
          <label htmlFor="browse-subject" className={labelClass}>
            Subject
          </label>
          <select
            id="browse-subject"
            className={selectClass}
            value={criteria.subject}
            onChange={(e) =>
              updateCriteria({ subject: e.target.value as BrowseCriteria["subject"] })
            }
          >
            <option value="all">All Subjects</option>
            {BROWSE_SUBJECTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="browse-level" className={labelClass}>
            Grade/Age
          </label>
          <select
            id="browse-level"
            className={selectClass}
            value={criteria.level}
            onChange={(e) =>
              updateCriteria({ level: e.target.value as BrowseCriteria["level"] })
            }
          >
            <option value="all">All Levels</option>
            {BROWSE_LEVELS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="browse-type" className={labelClass}>
            Content Type
          </label>
          <select
            id="browse-type"
            className={selectClass}
            value={criteria.contentType}
            onChange={(e) =>
              updateCriteria({ contentType: e.target.value as BrowseCriteria["contentType"] })
            }
          >
            <option value="all">All Types</option>
            <option value="guide">Full Study Guides</option>
            <option value="game">Battle Arena Games</option>
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="browse-duration" className={labelClass}>
            Duration
          </label>
          <select
            id="browse-duration"
            className={selectClass}
            value={criteria.duration}
            onChange={(e) =>
              updateCriteria({ duration: e.target.value as BrowseCriteria["duration"] })
            }
          >
            <option value="all">Any Length</option>
            <option value="quick">Quick Sprint (&lt;30 mins)</option>
            <option value="medium">Medium (30–60 mins)</option>
            <option value="deep">Deep Dive (1+ hours)</option>
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="browse-min-questions" className={labelClass}>
            Min Questions
          </label>
          <select
            id="browse-min-questions"
            className={selectClass}
            value={criteria.minQuestions}
            onChange={(e) =>
              updateCriteria({
                minQuestions: Number(
                  e.target.value
                ) as BrowseCriteria["minQuestions"],
              })
            }
          >
            <option value={0}>Any</option>
            <option value={20}>20+</option>
            <option value={30}>30+</option>
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="browse-sort" className={labelClass}>
            Sort
          </label>
          <select
            id="browse-sort"
            className={selectClass}
            value={criteria.sort}
            onChange={(e) =>
              updateCriteria({ sort: e.target.value as BrowseCriteria["sort"] })
            }
          >
            <option value="popular" disabled={metaState !== "ok"}>
              Most Popular
            </option>
            <option value="recent">Most Recent</option>
            <option value="questions">Most Questions</option>
            <option value="title">Title A–Z</option>
          </select>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <label
          className={`inline-flex items-center gap-2 text-sm font-semibold ${
            metaUnavailable ? "text-ink-300" : "text-ink-700"
          }`}
        >
          <input
            type="checkbox"
            checked={criteria.verifiedOnly}
            disabled={metaState !== "ok"}
            onChange={(e) =>
              updateCriteria({ verifiedOnly: e.target.checked })
            }
            className="h-4 w-4 rounded border-ink-300 accent-brand-600"
          />
          Teacher-Created / School-Verified Only
        </label>
        {criteriaActive && (
          <button
            type="button"
            onClick={clearAll}
            className="inline-flex items-center gap-1 rounded-xl border border-ink-200 bg-white px-3 py-1.5 text-sm font-semibold text-ink-700 shadow-sm transition hover:border-brand-300 hover:text-brand-700"
          >
            <X className="h-4 w-4" /> Clear All Filters
          </button>
        )}
        {!loading && items.length > 0 && (
          <span className="text-xs font-medium text-ink-400">
            {visible.length} of {items.length} published{" "}
            {items.length === 1 ? "item" : "items"}
          </span>
        )}
      </div>
      {metaUnavailable && (
        <p className="mt-2 text-xs leading-relaxed text-ink-400">
          Creator verification and popularity counts aren&apos;t available
          right now, so the verified-only filter and Most Popular sort are
          turned off. Search and the other filters still work.{" "}
          <button
            type="button"
            onClick={() => void loadMeta(items)}
            className="font-semibold text-brand-700 hover:underline"
          >
            Retry
          </button>
        </p>
      )}

      {notice && <p className="feedback-neutral mt-3">{notice}</p>}
      {loading && (
        <p className="mt-4 flex items-center gap-2 text-sm text-ink-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      )}
      {!loading && items.length === 0 && (
        <div className="mt-4">
          <EmptyState
            icon={<Globe className="h-6 w-6" />}
            headline="Nothing published yet"
            outcome="Guides and games people choose to publish will appear here. Generate a guide or a game, save it to your account, and publish it to be the first one here."
            buttonLabel="Generate a study guide"
            onAction={() => onGenerate?.()}
          />
        </div>
      )}
      {!loading && items.length > 0 && visible.length === 0 && (
        <div className="mt-4 rounded-2xl border border-dashed border-ink-200 bg-ink-50/50 p-5 text-center">
          <p className="font-bold text-ink-900">No matching guides found</p>
          <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-ink-500">
            Nothing published matches
            {criteria.query.trim()
              ? ` “${criteria.query.trim()}”`
              : " those filters"}
            . Make your own instead — it starts from your search.
          </p>
          <button
            type="button"
            onClick={() => {
              const topic = criteria.query.trim() || queryInput.trim();
              if (onGenerateWithTopic) onGenerateWithTopic(topic);
              else onGenerate?.();
            }}
            className="btn-primary mt-3 px-4 py-2 text-sm"
          >
            Create this Study Guide with AI in 10 seconds
          </button>
          {criteriaActive && (
            <div className="mt-2">
              <button
                type="button"
                onClick={clearAll}
                className="text-sm font-semibold text-brand-700 hover:underline"
              >
                Clear All Filters
              </button>
            </div>
          )}
        </div>
      )}
      <div className="mt-4 space-y-3">
        {visible.map(({ row, meta }) => (
          <article
            key={row.id}
            className="overflow-hidden rounded-2xl border border-ink-100 bg-white p-4 shadow-sm"
          >
            <div className="flex items-start gap-3">
            {/* Auto AI topic thumbnail (96x64, left of text); old rows
                lazily derive it, SVG cover shows until it loads. */}
            <AutoCover
              src={resolveItemImage({
                title: meta.title,
                subject: (SUBJECT_TAGS as readonly string[]).includes(row.subject_tag ?? "")
                  ? (row.subject_tag as SubjectTag)
                  : autoClassifySubject({ title: meta.title, kind: row.kind === "game" ? "arena" : "guide" }).subject_tag,
                kind: row.kind === "game" ? "arena" : "guide",
                storedCover: row.cover_image_url,
                guideCover: coverImageOf(row.guide),
                guideAutoImage: (row.guide as Record<string, unknown> | null)?.autoImageUrl as string | undefined,
              })}
              fallbackSrc={generateItemCover({
                title: meta.title,
                subject: (SUBJECT_TAGS as readonly string[]).includes(row.subject_tag ?? "")
                  ? (row.subject_tag as SubjectTag)
                  : autoClassifySubject({ title: meta.title, kind: row.kind === "game" ? "arena" : "guide" }).subject_tag,
                subtopic: row.subtopic ?? undefined,
                kind: row.kind === "game" ? "arena" : "guide",
              })}
              alt={`Cover for ${meta.title}`}
            />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 font-bold text-ink-900">
                {row.kind === "game" ? (
                  <Swords className="h-4 w-4 shrink-0 text-brand-600" />
                ) : (
                  <BookOpen className="h-4 w-4 shrink-0 text-brand-600" />
                )}
                <span className="truncate">{meta.title}</span>
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <span className="chip">
                  {row.kind === "game" ? "Battle Arena game" : "Study guide"}
                </span>
                {meta.subjectLabel && (
                  <span className="chip">{meta.subjectLabel}</span>
                )}
                {meta.levelLabel && (
                  <span className="chip">
                    <GraduationCap className="h-3.5 w-3.5" />
                    {meta.levelLabel}
                  </span>
                )}
                <span className="chip">
                  <HelpCircle className="h-3.5 w-3.5" />
                  {meta.questionCount}{" "}
                  {meta.questionCount === 1 ? "question" : "questions"}
                  {meta.cardCount > 0 ? ` · ${meta.cardCount} cards` : ""}
                </span>
                {meta.durationLabel && (
                  <span className="chip">
                    <Clock className="h-3.5 w-3.5" />
                    {meta.durationLabel}
                  </span>
                )}
                {meta.creator?.teacher ? (
                  <span className="chip-amber">
                    <BadgeCheck className="h-3.5 w-3.5" /> Teacher-created
                  </span>
                ) : meta.creator?.schoolVerified ? (
                  <span className="chip-amber">
                    <BadgeCheck className="h-3.5 w-3.5" /> School-verified
                  </span>
                ) : null}
                {meta.favoriteCount !== null && meta.favoriteCount > 0 && (
                  <span className="chip">
                    <Heart className="h-3.5 w-3.5" fill="currentColor" />
                    {meta.favoriteCount}{" "}
                    {meta.favoriteCount === 1 ? "favorite" : "favorites"}
                  </span>
                )}
              </div>
              <p className="mt-2 text-xs font-medium text-ink-400">
                by {row.author_name}
                {row.course ? ` · ${row.course}` : ""}
                {row.published_at ? ` · ${formatDate(row.published_at)}` : ""}
              </p>
            </div>
            </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => openItem(row)}
                  className="btn-primary px-3 py-1.5 text-sm"
                >
                  <Play className="h-4 w-4" />
                  {row.kind === "game" ? "Play" : "View guide"}
                </button>
                {(!user || row.user_id !== user.id) && (
                  <button
                    type="button"
                    onClick={() => cloneItem(row, meta.title)}
                    disabled={cloningId === row.id || clonedIds.has(row.id)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3 py-1.5 text-sm font-semibold text-ink-700 shadow-sm transition hover:border-brand-300 hover:text-brand-700 disabled:opacity-60"
                  >
                    {cloningId === row.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                    {clonedIds.has(row.id)
                      ? "Cloned to My Study Hub"
                      : "Clone to My Study Hub"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => toggleFavorite(row)}
                  aria-label={favorites.has(row.id) ? "Unfavorite" : "Favorite"}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-semibold shadow-sm transition ${
                    favorites.has(row.id)
                      ? "bg-rose-500 text-white"
                      : "border border-ink-200 bg-white text-ink-700 hover:border-rose-300 hover:text-rose-600"
                  }`}
                >
                  <Heart
                    className="h-4 w-4"
                    fill={favorites.has(row.id) ? "currentColor" : "none"}
                  />
                  {favorites.has(row.id) ? "Favorited" : "Favorite"}
                </button>
                {user &&
                  row.user_id !== user.id &&
                  friendStatus[row.user_id] !== "friend" &&
                  (friendStatus[row.user_id] === "pending" ||
                  sentIds.has(row.user_id) ? (
                    <span className="self-center text-xs font-semibold text-ink-400">
                      Friend request sent
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await sendFriendRequestChecked(
                          user.id,
                          row.user_id
                        );
                        if (res.ok) {
                          setSentIds((prev) => new Set(prev).add(row.user_id));
                          setNotice(
                            `Friend request sent to ${row.author_name}.`
                          );
                        } else {
                          setNotice(
                            res.message ?? "Could not send the request."
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3 py-1.5 text-sm font-semibold text-ink-700 shadow-sm transition hover:border-brand-300 hover:text-brand-700"
                    >
                      <UserPlus className="h-4 w-4" /> Add friend
                    </button>
                  ))}
                {!user && (
                  <span className="self-center text-xs font-medium text-ink-400">
                    Sign in to favorite or clone
                  </span>
                )}
              </div>
              {/* Wave 46: every public Browse card (shared guide /
                  flashcards / Arena game) carries the watermark. */}
              <ShareWatermark variant="badge" />
          </article>
        ))}
      </div>
        </>
      )}
    </div>
  );
}

function ActiveChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700 ring-1 ring-inset ring-brand-200">
      {label}
      <button type="button" onClick={onClear} aria-label={`Remove filter ${label}`} className="rounded-full p-0.5 hover:bg-brand-100">
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}
