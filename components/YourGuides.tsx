"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Folder,
  Globe,
  Heart,
  ImagePlus,
  Loader2,
  Pencil,
  Plus,
  Search,
  Send,
  Swords,
  Trash2,
  Users,
  UserPlus,
  Wrench,
  Download,
  Check,
} from "lucide-react";
import {
  addKnownCourse,
  courseColor,
  courseOf,
  distinctCourses,
  loadKnownCourses,
  normalizeCourseName,
  removeKnownCourse,
  renameKnownCourse,
  UNCATEGORIZED,
} from "@/lib/courses";
import {
  clearCourseGuides,
  deleteGuide,
  deleteSharedGuide,
  getProfilesByIds,
  listMyFavorites,
  listMyGuides,
  listSentByMe,
  listSharedWithMe,
  removeFavorite,
  renameCourseGuides,
  sendGuideToFriend,
  setGuideCourse,
  setGuidePublicChecked,
  updateGuideContent,
  type AppUser,
  type FavoriteRow,
  type Profile,
  type SharedGuideRow,
  type StudyGuideRow,
} from "@/lib/supabase";
import { sendFriendRequestChecked } from "@/lib/friends";
import { coverImageOf, downscaleToCover } from "@/lib/coverImage";
import Avatar from "@/components/Avatar";
import {
  buildGroupGuideSnapshot,
  listMyGroups,
  shareGuideToGroup,
  type GroupChatSummary,
} from "@/lib/groupChats";
import type { GameData } from "./BattleArena";
import type { FriendEntry } from "./Friends";
import type { GenerateResult } from "@/app/page";
import { studyHoursLabel } from "@/lib/studyTime";
import {
  buildArenaExportSourceFromRow,
  type ArenaExportSource,
} from "@/lib/arenaExport";
import EmptyState, { QuickStart } from "./EmptyState";
import { autoClassifySubject, binderTabFor, BINDER_TABS, SUBJECT_TAGS, type SubjectTag } from "@/lib/subjectClassifier";
import { generateItemCover } from "@/lib/itemCover";
import { listBinderItems, overrideBinderItem, type BinderItem } from "@/lib/binderItems";
import { setGuideSubject, backfillGuideAutoImages } from "@/lib/supabase";
import { autoImageUrl, resolveItemImage } from "@/lib/autoImage";
import AutoCover from "@/components/AutoCover";
import { OfflineLibrary } from "@/components/OfflineGuides";
import { listOfflineGuides, saveOfflineGuide } from "@/lib/offlineGuides";
import AutoOrganizePanel from "@/components/AutoOrganizePanel";
import { recordCorrection } from "@/lib/categoryStore";

type Friend = FriendEntry;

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

function titleOf(row: StudyGuideRow): string {
  const guide = row.guide as Record<string, unknown> | null;
  const title =
    (guide?.guideTitle as string | undefined) ||
    (guide?.title as string | undefined);
  return title || row.topic || (row.kind === "game" ? "Battle Arena game" : "Study guide");
}

export function subjectOf(row: StudyGuideRow): {tag:SubjectTag;sub:string;cover:string;fallback:string} {
  const g=row.guide as Record<string,unknown>|null;
  const stored=(row.subject_tag||g?.subject_tag) as SubjectTag|undefined;
  const cls=stored?{subject_tag:stored,subtopic:String(row.subtopic||g?.subtopic||stored)}:autoClassifySubject({title:row.topic,kind:row.kind==="game"?"arena":"guide"});
  const kind=row.kind==="game"?"arena":"guide";
  const cover=resolveItemImage({title:titleOf(row),subject:cls.subject_tag,kind,storedCover:row.cover_image_url,guideCover:coverImageOf(row.guide),guideAutoImage:(g?.autoImageUrl as string|undefined)});
  const fallback=generateItemCover({title:titleOf(row),subject:cls.subject_tag,subtopic:cls.subtopic,kind});
  return {tag:cls.subject_tag,sub:cls.subtopic,cover,fallback};
}
/** "Built for a 2-hour session" — read from the saved guide JSON, where
 *  /api/generate stores the study time the guide was built for. */
function studyHoursOf(row: StudyGuideRow): string | null {
  const guide = row.guide as Record<string, unknown> | null;
  return studyHoursLabel(guide?.studyHours as string | undefined);
}

/** Small colored chip showing a guide's course (styling only — the
 *  colors come from the course name, nothing is hardcoded per course). */
function CourseChip({ course }: { course: string | null }) {
  const c = courseColor(course);
  return (
    <span
      className="ml-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold"
      style={{ backgroundColor: c.soft, color: c.text }}
    >
      <span
        className="h-2 w-2 rounded-full"
        style={{ backgroundColor: c.dot }}
      />
      {course ?? UNCATEGORIZED}
    </span>
  );
}

export default function YourGuides({
  user,
  profile,
  friends,
  onOpenGuide,
  onOpenGuideDetail,
  onOpenGame,
  onGenerate,
  onTurnGuideIntoArena,
  onViewInBrowse,
}: {
  user: AppUser | null;
  profile: Profile | null;
  friends: Friend[];
  /** The optional guideId keys this copy for per-user error tracking. */
  onOpenGuide: (result: GenerateResult, guideId?: string | null) => void;
  /** Open a saved guide on its own dedicated page (/guide/[id]). */
  onOpenGuideDetail?: (id: string) => void;
  onOpenGame: (game: GameData, topic: string) => void;
  /** Sends the user to Generate (empty-state button). */
  onGenerate?: () => void;
  /** Optional direct handoff for "Turn into Battle Arena": when the
   *  parent wires it, the export jumps straight to the Arena. When it
   *  is absent, the export goes through the existing `onOpenGame` path
   *  as a marker instead (see turnGuideIntoArena) — still one tap. */
  onTurnGuideIntoArena?: (source: ArenaExportSource) => void;
  /** Optional jump to the Browse section ("View in Browse" after
   *  publishing). When absent, the notice says where to find it. */
  onViewInBrowse?: () => void;
}) {
  const [guides, setGuides] = useState<StudyGuideRow[]>([]);
  const [favorites, setFavorites] = useState<StudyGuideRow[]>([]);
  const [shared, setShared] = useState<SharedGuideRow[]>([]);
  const [sent, setSent] = useState<SharedGuideRow[]>([]);
  const [senderProfiles, setSenderProfiles] = useState<Record<string, Profile>>({});
  const [recipientProfiles, setRecipientProfiles] = useState<Record<string, Profile>>({});
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** Row id of a guide/game whose Publish/Unpublish is in flight. */
  const [publishingId, setPublishingId] = useState<string | null>(null);
  /** Cover image picker (Dec 1–3 mega-spec, item 11): one hidden
   *  file input shared by all guide rows; the row being edited is
   *  remembered while the picker is open. */
  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const [coverRow, setCoverRow] = useState<StudyGuideRow | null>(null);
  const [coverBusyId, setCoverBusyId] = useState<string | null>(null);
  /** Wave 84 offline: ids cached on this device + in-flight save. */
  const [offlineIds, setOfflineIds] = useState<Set<string>>(new Set());
  const [offlineBusyId, setOfflineBusyId] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      listOfflineGuides()
        .then((entries) => { if (alive) setOfflineIds(new Set(entries.map((e) => e.id))); })
        .catch(() => undefined);
    void load();
    window.addEventListener("studysmart-offline-changed", load);
    return () => { alive = false; window.removeEventListener("studysmart-offline-changed", load); };
  }, []);
  async function cacheOffline(row: StudyGuideRow, source: "explicit" | "recent") {
    if (row.kind === "game") return;
    await saveOfflineGuide({
      id: row.id, title: titleOf(row), topic: row.topic,
      subject: subjectOf(row).tag, guide: row.guide ?? {}, quiz: row.quiz ?? null, source,
    });
    window.dispatchEvent(new Event("studysmart-offline-changed"));
  }
  async function saveOffline(row: StudyGuideRow) {
    if (offlineBusyId) return;
    setOfflineBusyId(row.id);
    try {
      await cacheOffline(row, "explicit");
      setNotice(`Saved offline — "${titleOf(row)}" now opens with no connection (guide, flashcards, quiz).`);
    } catch {
      setNotice("Couldn't save offline — this browser blocked local storage.");
    }
    setOfflineBusyId(null);
  }

  /** Save a cover image on a guide (or remove it with null). The
   *  image is stored on the guide JSON so Browse can show it. */
  async function setCover(row: StudyGuideRow, cover: string | null) {
    if (!user) return;
    setCoverBusyId(row.id);
    const guide = { ...((row.guide as Record<string, unknown>) ?? {}) };
    if (cover) guide.coverImage = cover;
    else delete guide.coverImage;
    const ok = await updateGuideContent({ id: row.id, userId: user.id, guide });
    setCoverBusyId(null);
    if (!ok) {
      setNotice("Couldn't save the cover — please try again.");
      return;
    }
    setNotice(cover ? "Cover set — it shows in Browse." : "Cover removed.");
    refresh();
  }

  async function onCoverPicked(file: File | undefined) {
    const row = coverRow;
    if (!file || !row) return;
    if (!file.type.startsWith("image/")) {
      setNotice("That isn't an image — pick a photo or picture file.");
      return;
    }
    try {
      const cover = await downscaleToCover(file);
      await setCover(row, cover);
    } catch {
      setNotice("Couldn't read that image — try a different file.");
    }
  }
  const [sendFor, setSendFor] = useState<StudyGuideRow | null>(null);
  const [sendTo, setSendTo] = useState("");
  const [sending, setSending] = useState(false);
  /** Group chats the guide can be sent to (loaded when the send panel opens). */
  const [sendGroups, setSendGroups] = useState<GroupChatSummary[]>([]);
  const [sendingGroup, setSendingGroup] = useState(false);
  /** Filter text for the friend picker when the friend list is long. */
  const [sendFilter, setSendFilter] = useState("");
  /** Author/sender ids a friend request was just sent to. */
  const [sentFriendIds, setSentFriendIds] = useState<Set<string>>(new Set());

  // --- Courses -----------------------------------------------------------
  const [knownCourses, setKnownCourses] = useState<string[]>([]);
  const [filterCourse, setFilterCourse] = useState<string | null>(null);
  const [binderTab, setBinderTab] = useState<string>("All");
  const [binderItems, setBinderItems] = useState<BinderItem[]>([]);
  useEffect(()=>{ setBinderItems(listBinderItems()); },[]);
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [newCourseName, setNewCourseName] = useState("");
  const [courseMenuFor, setCourseMenuFor] = useState<string | null>(null);
  const [courseMenuNew, setCourseMenuNew] = useState(false);
  const [courseMenuNewName, setCourseMenuNewName] = useState("");
  const [renamingCourse, setRenamingCourse] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeleteCourse, setConfirmDeleteCourse] = useState<string | null>(null);
  /** Guide awaiting delete confirmation (id) — deleting a guide used
   *  to be one click with no confirmation (live 2026-11-27), so a
   *  stray tap removed a guide immediately. Same two-step inline
   *  pattern as course deletion above: the first tap arms the
   *  confirm, only "Yes, delete" calls deleteGuide. */
  const [confirmDeleteGuide, setConfirmDeleteGuide] = useState<string | null>(null);

  /** Every course the user has: named on a guide, or created and waiting
   *  for its first guide. Sorted A–Z, first-seen casing kept. */
  const allCourses: string[] = (() => {
    const seen = new Map<string, string>();
    for (const name of [...knownCourses, ...distinctCourses(guides)]) {
      const key = name.toLowerCase();
      if (!seen.has(key)) seen.set(key, name);
    }
    return [...seen.values()].sort((a, b) =>
      a.toLowerCase().localeCompare(b.toLowerCase())
    );
  })();

  /** Canonical casing for a course name: reuse the existing course when
   *  one differs only by case, so "Biology" and "biology" never split. */
  function canonicalCourseName(name: string): string {
    const clean = normalizeCourseName(name);
    if (!clean) return clean;
    return (
      allCourses.find((c) => c.toLowerCase() === clean.toLowerCase()) ?? clean
    );
  }

  const query = search.trim().toLowerCase();
  const visibleGuides = guides.filter((row) => {
    if (binderTab!=="All" && binderTabFor(subjectOf(row).tag)!==binderTab) return false;
    if (filterCourse && courseOf(row) !== filterCourse) return false;
    if (!query) return true;
    return `${titleOf(row)} ${row.topic}`.toLowerCase().includes(query);
  });

  /** Guides grouped by course (courses A–Z, Uncategorized last). Empty
   *  known courses stay visible so a new course can receive its first
   *  guide; while searching, only groups with matches show. */
  const visibleGroups: {
    key: string;
    name: string | null;
    rows: StudyGuideRow[];
  }[] = (() => {
    const groups: {
      key: string;
      name: string | null;
      rows: StudyGuideRow[];
    }[] = [];
    for (const name of allCourses) {
      if (filterCourse && filterCourse !== name) continue;
      groups.push({
        key: name,
        name,
        rows: visibleGuides.filter((r) => courseOf(r) === name),
      });
    }
    if (!filterCourse) {
      groups.push({
        key: UNCATEGORIZED,
        name: null,
        rows: visibleGuides.filter((r) => !courseOf(r)),
      });
    }
    return groups.filter((g) => {
      if (g.rows.length > 0) return true;
      if (query) return false;
      if (filterCourse) return g.key === filterCourse;
      return g.name !== null;
    });
  })();

  function isGroupCollapsed(key: string): boolean {
    if (query) return false;
    return Boolean(collapsed[key]);
  }

  function toggleGroup(key: string): void {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function assignCourse(
    row: StudyGuideRow,
    courseName: string | null
  ): Promise<void> {
    const finalName = courseName ? canonicalCourseName(courseName) : null;
    const res = await setGuideCourse(row.id, finalName);
    if (res.needsMigration) {
      setNotice(
        "Courses need a small database update that hasn't been applied yet — your guides are safe and stay under Uncategorized until then."
      );
      return;
    }
    if (!res.ok) {
      setNotice("Could not change the course. Try again.");
      return;
    }
    if (finalName && user) setKnownCourses(addKnownCourse(user.id, finalName));
    setCourseMenuFor(null);
    setCourseMenuNew(false);
    setCourseMenuNewName("");
    refresh();
  }

  function createCourse(): void {
    if (!user) return;
    const finalName = canonicalCourseName(newCourseName);
    if (!finalName) return;
    setKnownCourses(addKnownCourse(user.id, finalName));
    setNewCourseName("");
    setFilterCourse(finalName);
    setNotice(
      `Course "${finalName}" created — move guides into it from each guide's Course menu.`
    );
  }

  async function doRenameCourse(oldName: string): Promise<void> {
    if (!user) return;
    const finalName = canonicalCourseName(renameDraft);
    if (!finalName || finalName.toLowerCase() === oldName.toLowerCase()) {
      setRenamingCourse(null);
      return;
    }
    const res = await renameCourseGuides(user.id, oldName, finalName);
    if (res.needsMigration) {
      // No course column live yet, so the name only exists in this
      // browser — rename it there.
      setKnownCourses(renameKnownCourse(user.id, oldName, finalName));
    } else if (!res.ok) {
      setNotice("Could not rename that course. Try again.");
      return;
    } else {
      setKnownCourses(renameKnownCourse(user.id, oldName, finalName));
    }
    setRenamingCourse(null);
    if (filterCourse === oldName) setFilterCourse(finalName);
    refresh();
  }

  async function doDeleteCourse(name: string): Promise<void> {
    if (!user) return;
    const res = await clearCourseGuides(user.id, name);
    if (res.needsMigration) {
      // No course column live yet, so the name only exists in this
      // browser — drop it there. No guides can be in the course.
      setKnownCourses(removeKnownCourse(user.id, name));
    } else if (!res.ok) {
      setNotice("Could not delete that course. Try again.");
      return;
    } else {
      setKnownCourses(removeKnownCourse(user.id, name));
      setNotice(
        `Course "${name}" deleted — its guides moved to Uncategorized.`
      );
    }
    setConfirmDeleteCourse(null);
    if (filterCourse === name) setFilterCourse(null);
    refresh();
  }

  async function refresh() {
    if (!user) {
      setGuides([]);
      setFavorites([]);
      setShared([]);
      setSent([]);
      return;
    }
    setLoading(true);
    const [mine, favs, withMe, byMe] = await Promise.all([
      listMyGuides(user.id),
      listMyFavorites(user.id),
      listSharedWithMe(user.id),
      listSentByMe(user.id),
    ]);
    setGuides(mine);
    // Backfill auto AI images onto already-created guides/games.
    void backfillGuideAutoImages(mine).then(({updated})=>{ if(updated>0) setGuides([...mine]); });
    setFavorites(favs);
    setShared(withMe);
    setSent(byMe);
    const ids = [
      ...withMe.map((s) => s.sender_id),
      ...byMe.map((s) => s.recipient_id),
    ];
    const profiles = await getProfilesByIds([...new Set(ids)]);
    const byId: Record<string, Profile> = {};
    for (const p of profiles) byId[p.user_id] = p;
    setSenderProfiles(byId);
    setRecipientProfiles(byId);
    setLoading(false);
  }

  useEffect(() => {
    refresh();
    setKnownCourses(user ? loadKnownCourses(user.id) : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  if (!user) {
    return (
      <div className="card p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
          <BookOpen className="h-5 w-5 text-brand-600" /> My Class Binder
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-500">
          Sign in to save your guides — every guide you generate is
          automatically saved to your account, and you can open it again any
          time.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink-500">
          Without an account, your guides only live in this session.
        </p>
      </div>
    );
  }

  function openGuide(row: StudyGuideRow) {
    // Wave 84: recently opened guides are auto-cached for offline.
    void cacheOffline(row, "recent").catch(() => undefined);
    if (row.kind === "game" && row.game) {
      onOpenGame(row.game as unknown as GameData, row.topic);
      return;
    }
    // Saved guides open on their own dedicated page.
    if (onOpenGuideDetail) {
      onOpenGuideDetail(row.id);
      return;
    }
    onOpenGuide(row.guide as unknown as GenerateResult, row.id);
  }

  /** One-tap Publish / Unpublish for a guide or a game: no confirm
   *  dialog, no re-typing — the button flips the row public (or
   *  private again) and the list refreshes so the Published ✓ chip
   *  shows immediately. The public-content warning lives as a
   *  permanent line above the list instead of a blocking step. */
  async function setRowPublic(row: StudyGuideRow, makePublic: boolean) {
    if (publishingId) return;
    setPublishingId(row.id);
    const result = await setGuidePublicChecked(row.id, makePublic);
    setPublishingId(null);
    if (!result.ok) {
      setNotice(
        result.reasons.length > 0
          ? `Not published yet: ${result.reasons.join(" ")}`
          : "Couldn't change that — please try again."
      );
      return;
    }
    setNotice(
      makePublic
        ? "Published ✓ — it is now in the public Browse library, where anyone on Google can find it. Unpublish anytime."
        : "Unpublished — it is private again."
    );
    refresh();
  }

  /** "Turn into Battle Arena": build a Battle Arena game FROM this
   *  guide's actual content — its topic, modules, concepts and key
   *  facts, plus the options it was made with — without retyping
   *  anything. When the parent wired `onTurnGuideIntoArena`, that
   *  jumps straight to the Arena; otherwise the guide goes through
   *  the existing `onOpenGame` path as an export marker, which
   *  BattleArena recognizes and builds the templates from. Either
   *  way it is one tap. */
  function turnGuideIntoArena(row: StudyGuideRow) {
    const source = buildArenaExportSourceFromRow(row);
    if (onTurnGuideIntoArena) {
      onTurnGuideIntoArena(source);
      return;
    }
    onOpenGame(
      {
        title: source.topic,
        gameType: "Battle Arena",
        questions: [],
        exportSource: source,
      } as GameData,
      source.topic
    );
  }

  function openShared(row: SharedGuideRow) {
    const snap = row.guide_snapshot as Record<string, unknown>;
    if (snap.kind === "game" && snap.game) {
      onOpenGame(snap.game as unknown as GameData, (snap.topic as string) || "Shared game");
      return;
    }
    // A shared guide that still exists as a saved guide opens on its own page.
    if (row.guide_id && onOpenGuideDetail) {
      onOpenGuideDetail(row.guide_id);
      return;
    }
    onOpenGuide((snap.guide ?? snap) as unknown as GenerateResult, row.guide_id ?? null);
  }

  async function saveSharedToMine(row: SharedGuideRow) {
    if (!user) return;
    const { saveGuideToAccount } = await import("@/lib/supabase");
    const snap = row.guide_snapshot as Record<string, unknown>;
    const saved = await saveGuideToAccount({
      user,
      profile,
      topic: (snap.topic as string) || "Shared guide",
      educationLevel: (snap.education_level as string) || "",
      testTiming: (snap.test_timing as string) || "",
      guide: (snap.guide ?? snap) as Record<string, unknown>,
      quiz: snap.quiz,
      kind: (snap.kind as "guide" | "game") || "guide",
      game: (snap.game as Record<string, unknown> | null) ?? null,
    });
    setNotice(
      saved
        ? "Saved to your study guides."
        : "Could not save that guide. Try again."
    );
    if (saved) refresh();
  }

  /** One-tap friend request from a guide card — requests still need
   *  the other person to accept; this only skips the username hunt. */
  async function addFriendById(id: string, label: string) {
    if (!user || id === user.id) return;
    const res = await sendFriendRequestChecked(user.id, id);
    if (res.ok) {
      setSentFriendIds((prev) => new Set(prev).add(id));
      setNotice(`Friend request sent to ${label}.`);
    } else {
      setNotice(res.message ?? "Could not send the request.");
    }
  }

  function isFriend(id: string): boolean {
    return friends.some((f) => f.profile?.user_id === id);
  }

  async function doSend(recipientId?: string) {
    const to = recipientId ?? sendTo;
    if (!sendFor || !to || !user) return;
    setSending(true);
    const ok = await sendGuideToFriend({
      senderId: user.id,
      recipientId: to,
      guideId: sendFor.id,
      snapshot: {
        topic: sendFor.topic,
        education_level: sendFor.education_level,
        test_timing: sendFor.test_timing,
        guide: sendFor.guide,
        quiz: sendFor.quiz,
        kind: sendFor.kind,
        game: sendFor.game,
        author_name: sendFor.author_name,
      },
    });
    setSending(false);
    if (ok) {
      const friend = friends.find((f) => f.profile?.user_id === to);
      const handle = friend?.profile?.username
        ? `Sent to @${friend.profile.username}.`
        : "Guide sent to your friend — only they can see it.";
      setNotice(handle);
      setSendFor(null);
      setSendTo("");
      setSendFilter("");
      refresh();
    } else {
      setNotice("Could not send that guide. Try again.");
    }
  }

  /** Load my group chats when the send panel opens, so the guide can
   *  go to a whole group at once (one message, visible to all members). */
  useEffect(() => {
    if (!sendFor || !user) return;
    let cancelled = false;
    listMyGroups(user.id).then((g) => {
      if (!cancelled) setSendGroups(g);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendFor?.id]);

  async function doSendToGroup(groupId: string) {
    if (!sendFor || !user) return;
    setSendingGroup(true);
    const ok = await shareGuideToGroup({
      groupId,
      senderId: user.id,
      guideId: sendFor.id,
      snapshot: buildGroupGuideSnapshot(sendFor),
    });
    setSendingGroup(false);
    if (ok) {
      const group = sendGroups.find((g) => g.group.id === groupId);
      setNotice(
        group
          ? `Sent to the group "${group.group.name}".`
          : "Guide sent to the group — only its members can see it."
      );
      setSendFor(null);
      setSendTo("");
      setSendFilter("");
      refresh();
    } else {
      setNotice("Could not send that guide. Try again.");
    }
  }

  return (
    <div className="space-y-5">
      {/* Hidden picker for the "Set cover" button on guide rows. */}
      <input
        ref={coverInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void onCoverPicked(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <div className="card p-5 sm:p-6">
        <OfflineLibrary compact />
      </div>
      <div className="card p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
          <BookOpen className="h-5 w-5 text-brand-600" /> Your Study Guides
        </h2>
        <p className="mt-1 text-sm text-ink-400">
          Signed in as {profile?.display_name ?? user.email}
          {profile?.username ? ` (@${profile.username})` : ""} — guides you
          generate are saved here automatically.
        </p>
        {notice && <p className="feedback-neutral mt-3">{notice}</p>}
        <p className="mt-2 text-xs leading-relaxed text-ink-400">
          Publishing puts a guide or game in the public Browse library —
          anyone on Google can find and read it. Only publish work with no
          personal information in it. You can unpublish anytime.
        </p>
        {loading && (
          <p className="mt-4 flex items-center gap-2 text-sm text-ink-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading your guides…
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Filter by subject">
          {BINDER_TABS.map(t=><button key={t} role="tab" aria-selected={binderTab===t} onClick={()=>setBinderTab(t)} className={`rounded-full px-3 py-1.5 text-xs font-bold ${binderTab===t?"bg-brand-600 text-white":"bg-ink-100 text-ink-600"}`}>{t}</button>)}
        </div>
        <AutoOrganizePanel
          guides={[...guides, ...favorites.filter((f) => !guides.some((g) => g.id === f.id))]}
          binderItems={binderItems}
          onGuideFiled={(row, subject) => setGuides((gs) => gs.map((g) => g.id === row.id ? { ...g, subject_tag: subject } : g))}
          onBinderChanged={() => setBinderItems(listBinderItems())}
        />
        {binderItems.filter(i=>binderTab==="All"||(i.subject_tag&&binderTabFor(i.subject_tag)===binderTab)).length>0 && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {binderItems.filter(i=>binderTab==="All"||(i.subject_tag&&binderTabFor(i.subject_tag)===binderTab)).map(i=>(
              <article key={i.id} className="flex items-start gap-3 overflow-hidden rounded-2xl border border-ink-100 bg-white p-3 shadow-sm">
                <AutoCover src={i.cover_image_url} fallbackSrc={generateItemCover({title:i.title,subject:i.subject_tag??i.category_suggestion??"Science",subtopic:i.subtopic,kind:i.kind})} />
                <div className="min-w-0 flex-1"><p className="truncate font-bold">{i.title}</p>
                <p className="text-xs text-ink-400">{i.kind} · {i.subject_tag ? `${i.subject_tag} • ${i.subtopic}` : "Needs sorting — confirm above"}</p>
                <select aria-label="Change subject" className="input mt-2 w-auto py-1 text-xs" value={i.subject_tag ?? ""} onChange={e=>{overrideBinderItem(i.id,e.target.value as SubjectTag);setBinderItems(listBinderItems());}}>
                  {SUBJECT_TAGS.map(t=><option key={t} value={t}>{t}</option>)}
                </select></div>
              </article>))}
          </div>)}
        {!loading && guides.length === 0 && binderItems.length===0 && (
          <div className="mt-4">
            <QuickStart title="Start your Class Binder — everything auto-sorts by subject with its own cover" cards={[
              {icon:<BookOpen className="h-5 w-5"/>,label:"Generate a study guide",hint:"Notes or a topic → guide, sorted + covered automatically.",onAction:()=>onGenerate?.()},
              {icon:<Swords className="h-5 w-5"/>,label:"Play Battle Arena",hint:"Turn any topic into a 3D arena game.",onAction:()=>onGenerate?.()},
              {icon:<Globe className="h-5 w-5"/>,label:"Browse public guides",hint:"See what other students published.",onAction:()=>onViewInBrowse?.()},
            ]} />
          </div>
        )}
        {/* Organize by course: create, search, filter */}
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={newCourseName}
              onChange={(e) => setNewCourseName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") createCourse();
              }}
              placeholder="New course name"
              aria-label="New course name"
              className="input max-w-xs"
            />
            <button
              type="button"
              onClick={createCourse}
              disabled={!normalizeCourseName(newCourseName)}
              className="btn-secondary px-3 py-2 text-sm"
            >
              <Plus className="h-4 w-4" /> New course
            </button>
          </div>
          <p className="text-xs leading-relaxed text-ink-400">
            Courses are labels you create — type a name to make one, then
            move guides into it from each guide&apos;s Course menu. Deleting
            a course never deletes its guides.
          </p>
          {guides.length > 0 && (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search your guides…"
                  aria-label="Search your guides"
                  className="input pl-9"
                />
              </div>
              <div
                className="flex flex-wrap items-center gap-2"
                role="group"
                aria-label="Filter by course"
              >
                <button
                  type="button"
                  onClick={() => setFilterCourse(null)}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold"
                  style={
                    filterCourse === null
                      ? { backgroundColor: "#4f46e5", color: "#ffffff" }
                      : { backgroundColor: "#ffffff", color: "#475569" }
                  }
                >
                  All ({guides.length})
                </button>
                {allCourses.map((c) => {
                  const col = courseColor(c);
                  const count = guides.filter(
                    (g) => courseOf(g) === c
                  ).length;
                  const active = filterCourse === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() =>
                        setFilterCourse(active ? null : c)
                      }
                      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold"
                      style={
                        active
                          ? { backgroundColor: "#4f46e5", color: "#ffffff" }
                          : { backgroundColor: "#ffffff", color: "#475569" }
                      }
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{
                          backgroundColor: active ? "#ffffff" : col.dot,
                        }}
                      />
                      {c} ({count})
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
        {guides.length > 0 && visibleGroups.length === 0 && (
          <p className="mt-4 text-sm text-ink-500">
            No guides match that search or filter.{" "}
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFilterCourse(null);
              }}
              className="font-bold text-brand-600 underline"
            >
              Show everything
            </button>
          </p>
        )}
        <div className="mt-4 space-y-5">
          {visibleGroups.map((group) => (
            <section key={group.key} aria-label={group.name ?? UNCATEGORIZED}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  className="flex min-w-0 items-center gap-2 text-left font-extrabold tracking-tight text-ink-900"
                  aria-expanded={!isGroupCollapsed(group.key)}
                >
                  {isGroupCollapsed(group.key) ? (
                    <ChevronRight className="h-4 w-4 shrink-0 text-ink-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 shrink-0 text-ink-400" />
                  )}
                  <span
                    className="h-3 w-3 shrink-0 rounded-full"
                    style={{
                      backgroundColor: courseColor(group.name).dot,
                    }}
                  />
                  <span className="truncate">{group.name ?? UNCATEGORIZED}</span>
                  <span className="text-xs font-medium text-ink-400">
                    ({group.rows.length})
                  </span>
                </button>
                {group.name !== null && (
                  <div className="flex shrink-0 flex-wrap items-center gap-1">
                    {renamingCourse === group.name ? (
                      <>
                        <input
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter")
                              doRenameCourse(group.name as string);
                            if (e.key === "Escape") setRenamingCourse(null);
                          }}
                          aria-label="New course name"
                          className="input max-w-44 py-1 text-sm"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() =>
                            doRenameCourse(group.name as string)
                          }
                          className="btn-primary px-2 py-1 text-xs"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingCourse(null)}
                          className="btn-ghost px-2 py-1 text-xs"
                        >
                          Cancel
                        </button>
                      </>
                    ) : confirmDeleteCourse === group.name ? (
                      <>
                        <span className="text-xs font-semibold text-rose-700">
                          Delete this course? Its guides move to
                          Uncategorized.
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            doDeleteCourse(group.name as string)
                          }
                          className="rounded-xl px-2 py-1 text-xs font-bold text-white"
                          style={{ backgroundColor: "#dc2626" }}
                        >
                          Yes, delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCourse(null)}
                          className="btn-ghost px-2 py-1 text-xs"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingCourse(group.name as string);
                            setRenameDraft(group.name as string);
                          }}
                          className="btn-ghost px-2 py-1 text-xs"
                        >
                          <Pencil className="h-3.5 w-3.5" /> Rename
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteCourse(group.name as string)
                          }
                          className="btn-ghost px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Delete
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
              {!isGroupCollapsed(group.key) && (
                <div className="mt-3 space-y-3">
                  {group.rows.length === 0 ? (
                    <p className="rounded-2xl border border-dashed border-ink-100 bg-white/70 p-4 text-sm text-ink-500">
                      No guides in this course yet — move a guide here from
                      its Course menu.
                    </p>
                  ) : (
                    group.rows.map((row) => (
            <article
              key={row.id}
              className="rounded-2xl border border-ink-100 bg-white p-4 shadow-sm"
            >
              <div className="flex items-start gap-3">
              <AutoCover src={subjectOf(row).cover} fallbackSrc={subjectOf(row).fallback} />
              <div className="min-w-0 flex-1">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-bold text-brand-700">{subjectOf(row).tag} • {subjectOf(row).sub}</span>
                <select aria-label="Change subject" className="input w-auto py-1 text-xs" value={subjectOf(row).tag} onChange={async e=>{const v=e.target.value as SubjectTag; recordCorrection(`guide:${row.id}`, titleOf(row), v, subjectOf(row).sub, row.kind==="game"?"arena":"guide"); await setGuideSubject(row,v); setGuides(gs=>gs.map(g=>g.id===row.id?{...g,subject_tag:v,cover_image_url:autoImageUrl({title:titleOf(g),subject:v,kind:g.kind==="game"?"arena":"guide"})}:g));}}>
                  {SUBJECT_TAGS.map(t=><option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-bold text-ink-900">
                    {row.kind === "game" ? (
                      <Swords className="h-4 w-4 shrink-0 text-brand-600" />
                    ) : (
                      <BookOpen className="h-4 w-4 shrink-0 text-brand-600" />
                    )}
                    <span className="truncate">{titleOf(row)}</span>
                  </p>
                  <p className="mt-1 text-xs font-medium text-ink-400">
                    {row.kind === "game" ? "Battle Arena game" : "Study guide"}
                    {row.education_level ? ` · ${row.education_level}` : ""}
                    {row.test_timing ? ` · Test: ${row.test_timing}` : ""}
                    {studyHoursOf(row) ? ` · Built for a ${studyHoursOf(row)}` : ""}
                    {` · ${formatDate(row.created_at)}`}
                    {row.is_public && (
                      <span className="chip-amber ml-2">
                        <Globe className="h-3 w-3" /> Public
                      </span>
                    )}
                    <CourseChip course={courseOf(row)} />
                  </p>
                </div>
              </div>
              </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => openGuide(row)}
                  className="btn-primary px-3 py-2 text-sm"
                >
                  <Eye className="h-4 w-4" /> Open
                </button>
                {row.kind !== "game" && (
                  <button
                    type="button"
                    onClick={() => void saveOffline(row)}
                    disabled={offlineBusyId === row.id}
                    className="btn-secondary px-3 py-2 text-sm"
                    title="Keep this guide on this device so it opens with no connection"
                  >
                    {offlineIds.has(row.id) ? <Check className="h-4 w-4 text-emerald-600" /> : <Download className="h-4 w-4" />}
                    {offlineBusyId === row.id ? "Saving…" : offlineIds.has(row.id) ? "Saved offline" : "Save offline"}
                  </button>
                )}
                {row.kind !== "game" && (
                  <Link
                    href={`/guide/${row.id}?bot=1`}
                    className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-3 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-amber-600"
                    title="Builder Bot: ask for changes to this guide in plain words"
                  >
                    <Wrench className="h-4 w-4" /> Edit with Builder Bot
                  </Link>
                )}
                {row.kind !== "game" && (
                  <button
                    type="button"
                    onClick={() => turnGuideIntoArena(row)}
                    className="btn-secondary px-3 py-2 text-sm"
                    title="Build a Battle Arena game from this guide's actual content — no retyping"
                  >
                    <Swords className="h-4 w-4" /> Turn into Battle Arena
                  </button>
                )}
                {row.kind !== "game" && (
                  <button
                    type="button"
                    onClick={() => {
                      setCoverRow(row);
                      coverInputRef.current?.click();
                    }}
                    disabled={coverBusyId === row.id}
                    className="btn-secondary px-3 py-2 text-sm"
                    title="Choose a cover image shown for this guide in Browse"
                  >
                    {coverBusyId === row.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ImagePlus className="h-4 w-4" />
                    )}
                    {coverImageOf(row.guide) ? "Change cover" : "Set cover"}
                  </button>
                )}
                {row.kind !== "game" && coverImageOf(row.guide) && (
                  <button
                    type="button"
                    onClick={() => void setCover(row, null)}
                    disabled={coverBusyId === row.id}
                    className="btn-secondary px-3 py-2 text-sm"
                  >
                    Remove cover
                  </button>
                )}
                {row.is_public ? (
                  <>
                    <span className="chip-amber">
                      <Globe className="h-3 w-3" /> Published ✓
                    </span>
                    <button
                      type="button"
                      onClick={() => void setRowPublic(row, false)}
                      disabled={publishingId === row.id}
                      className="btn-secondary px-3 py-2 text-sm"
                    >
                      <EyeOff className="h-4 w-4" /> Unpublish
                    </button>
                    {onViewInBrowse && (
                      <button
                        type="button"
                        onClick={onViewInBrowse}
                        className="btn-secondary px-3 py-2 text-sm"
                      >
                        <Globe className="h-4 w-4" /> View in Browse
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => void setRowPublic(row, true)}
                    disabled={publishingId === row.id}
                    className="btn-secondary px-3 py-2 text-sm"
                  >
                    {publishingId === row.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Globe className="h-4 w-4" />
                    )}
                    Publish
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSendFor(row);
                    setSendTo("");
                  }}
                  className="btn-secondary px-3 py-2 text-sm"
                >
                  <Send className="h-4 w-4" /> Send to friend
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCourseMenuFor(
                      courseMenuFor === row.id ? null : row.id
                    );
                    setCourseMenuNew(false);
                    setCourseMenuNewName("");
                  }}
                  className="btn-secondary px-3 py-2 text-sm"
                  aria-expanded={courseMenuFor === row.id}
                >
                  <Folder className="h-4 w-4" /> Course
                </button>
                {confirmDeleteGuide === row.id ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-rose-700">
                      Delete this guide? It cannot be undone.
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteGuide(row.id);
                        setConfirmDeleteGuide(null);
                        refresh();
                      }}
                      className="rounded-xl px-2 py-1 text-xs font-bold text-white"
                      style={{ backgroundColor: "#dc2626" }}
                    >
                      Yes, delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteGuide(null)}
                      className="btn-ghost px-2 py-1 text-xs"
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteGuide(row.id)}
                    className="btn-ghost text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-4 w-4" /> Delete
                  </button>
                )}
              </div>
              {courseMenuFor === row.id && (
                <div className="mt-3 rounded-xl bg-brand-50/70 p-3 ring-1 ring-inset ring-brand-100">
                  <p className="text-sm font-bold text-ink-900">
                    Move to a course
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <select
                      value={courseOf(row) ?? ""}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v === "__new__") {
                          setCourseMenuNew(true);
                          return;
                        }
                        assignCourse(row, v === "" ? null : v);
                      }}
                      className="input max-w-xs"
                      aria-label="Move this guide to a course"
                    >
                      <option value="">Uncategorized</option>
                      {allCourses.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                      <option value="__new__">＋ New course…</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        setCourseMenuFor(null);
                        setCourseMenuNew(false);
                        setCourseMenuNewName("");
                      }}
                      className="btn-ghost"
                    >
                      Cancel
                    </button>
                  </div>
                  {courseMenuNew && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <input
                        value={courseMenuNewName}
                        onChange={(e) => setCourseMenuNewName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            const clean =
                              normalizeCourseName(courseMenuNewName);
                            if (clean) assignCourse(row, clean);
                          }
                        }}
                        placeholder="New course name"
                        aria-label="New course name"
                        className="input max-w-xs"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const clean =
                            normalizeCourseName(courseMenuNewName);
                          if (clean) assignCourse(row, clean);
                        }}
                        disabled={!normalizeCourseName(courseMenuNewName)}
                        className="btn-primary px-3 py-2 text-sm"
                      >
                        <Plus className="h-4 w-4" /> Create &amp; move
                      </button>
                    </div>
                  )}
                  <p className="mt-2 text-xs text-ink-400">
                    Courses are just labels — moving a guide never changes
                    its content.
                  </p>
                </div>
              )}
              {sendFor?.id === row.id && (
                <div className="mt-3 rounded-xl bg-brand-50/70 p-3 ring-1 ring-inset ring-brand-100">
                  <p className="text-sm font-bold text-ink-900">
                    Send to a friend
                  </p>
                  {friends.length === 0 ? (
                    <p className="mt-1 text-sm text-ink-500">
                      You have no accepted friends yet — add friends below to
                      send them guides.
                    </p>
                  ) : friends.length <= 8 ? (
                    <div className="mt-2">
                      <p className="text-xs font-medium text-ink-500">
                        Tap a friend to send it — one tap, done.
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {friends.map((f) => (
                          <button
                            key={f.friendshipId}
                            type="button"
                            onClick={() =>
                              void doSend(f.profile?.user_id ?? "")
                            }
                            disabled={
                              sending || !f.profile?.user_id
                            }
                            className="inline-flex items-center gap-2 rounded-full border border-brand-200 bg-white py-1.5 pl-1.5 pr-3 text-sm font-semibold text-ink-800 shadow-sm transition hover:border-brand-400 hover:bg-brand-50 disabled:opacity-60"
                          >
                            <Avatar
                              displayName={f.profile?.display_name}
                              avatarChoice={f.profile?.avatar_choice ?? null}
                              size={28}
                            />
                            {f.profile?.display_name ?? "Friend"}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setSendFor(null)}
                          className="btn-ghost"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2">
                      <input
                        value={sendFilter}
                        onChange={(e) => setSendFilter(e.target.value)}
                        placeholder="Search your friends…"
                        aria-label="Search your friends"
                        className="input max-w-xs"
                      />
                      <div className="mt-2 flex flex-wrap gap-2">
                        <select
                          value={sendTo}
                          onChange={(e) => setSendTo(e.target.value)}
                          className="input max-w-xs"
                        >
                          <option value="" disabled>
                            Choose a friend…
                          </option>
                          {friends
                            .filter((f) => {
                              const q = sendFilter.trim().toLowerCase();
                              if (!q) return true;
                              return (
                                f.profile?.display_name
                                  ?.toLowerCase()
                                  .includes(q) ||
                                f.profile?.username
                                  ?.toLowerCase()
                                  .includes(q)
                              );
                            })
                            .map((f) => (
                              <option
                                key={f.friendshipId}
                                value={f.profile?.user_id}
                              >
                                {f.profile?.display_name ?? "Friend"} (@
                                {f.profile?.username ?? "?"})
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void doSend()}
                          disabled={!sendTo || sending}
                          className="btn-primary px-3 py-2 text-sm"
                        >
                          {sending && (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          )}
                          <Send className="h-4 w-4" /> Send
                        </button>
                        <button
                          type="button"
                          onClick={() => setSendFor(null)}
                          className="btn-ghost"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                  {sendGroups.length > 0 && (
                    <div className="mt-3 border-t border-brand-100 pt-3">
                      <p className="text-sm font-bold text-ink-900">
                        Or send to a group chat
                      </p>
                      <p className="text-xs font-medium text-ink-500">
                        One message — everyone in the group can see it.
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {sendGroups.map((g) => (
                          <button
                            key={g.group.id}
                            type="button"
                            onClick={() => void doSendToGroup(g.group.id)}
                            disabled={sendingGroup}
                            className="inline-flex items-center gap-2 rounded-full border border-brand-200 bg-white py-1.5 pl-2 pr-3 text-sm font-semibold text-ink-800 shadow-sm transition hover:border-brand-400 hover:bg-brand-50 disabled:opacity-60"
                          >
                            <Users className="h-4 w-4 text-brand-600" />
                            {g.group.name} ({g.memberCount})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <p className="mt-2 text-xs text-ink-400">
                    Private — only that one friend receives it. It is not
                    published to Browse.
                  </p>
                </div>
              )}
            </article>
          )))}
        </div>
      )}
    </section>
  ))}
</div>
      </div>

      {/* Favorites — right below Your Study Guides */}
      <div className="card p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
          <Heart className="h-5 w-5 text-rose-500" /> Favorites
        </h2>
        {favorites.length === 0 ? (
          <p className="mt-2 text-sm leading-relaxed text-ink-500">
            No favorites yet. Heart a published guide or game in Browse and it
            will appear here.
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            {favorites.map((row) => (
              <article
                key={row.id}
                className="rounded-2xl border border-ink-100 bg-white p-4 shadow-sm"
              >
                <p className="font-bold text-ink-900">{titleOf(row)}</p>
                <p className="mt-1 text-xs font-medium text-ink-400">
                  by {row.author_name} ·{" "}
                  {row.kind === "game" ? "Battle Arena game" : "Study guide"}
                  {` · ${formatDate(row.created_at)}`}
                  <CourseChip course={courseOf(row)} />
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => openGuide(row)}
                    className="btn-primary px-3 py-2 text-sm"
                  >
                    <Eye className="h-4 w-4" /> Open
                  </button>
                  {row.kind !== "game" && (
                    <button
                      type="button"
                      onClick={() => turnGuideIntoArena(row)}
                      className="btn-secondary px-3 py-2 text-sm"
                      title="Build a Battle Arena game from this guide's actual content — no retyping"
                    >
                      <Swords className="h-4 w-4" /> Turn into Battle Arena
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      await removeFavorite(user.id, row.id);
                      refresh();
                    }}
                    className="btn-secondary px-3 py-2 text-sm"
                  >
                    <Heart className="h-4 w-4" /> Unfavorite
                  </button>
                  {row.user_id !== user.id &&
                    !isFriend(row.user_id) &&
                    (sentFriendIds.has(row.user_id) ? (
                      <span className="self-center text-xs font-semibold text-ink-400">
                        Friend request sent
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          void addFriendById(row.user_id, row.author_name)
                        }
                        className="btn-secondary px-3 py-2 text-sm"
                      >
                        <UserPlus className="h-4 w-4" /> Add friend
                      </button>
                    ))}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Shared with you */}
      <div className="card p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
          <Users className="h-5 w-5 text-brand-600" /> Shared with you
        </h2>
        {shared.length === 0 ? (
          <p className="mt-2 text-sm leading-relaxed text-ink-500">
            No guides shared with you yet. When a friend sends you a guide, it
            will appear here.
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            {shared.map((row) => {
              const snap = row.guide_snapshot as Record<string, unknown>;
              const title =
                ((snap.guide as Record<string, unknown> | undefined)
                  ?.guideTitle as string | undefined) ||
                (snap.topic as string | undefined) ||
                "Shared guide";
              const sender = senderProfiles[row.sender_id];
              return (
                <article
                  key={row.id}
                  className="rounded-2xl border border-ink-100 bg-white p-4 shadow-sm"
                >
                  <p className="font-bold text-ink-900">{title}</p>
                  <p className="mt-1 text-xs font-medium text-ink-400">
                    from {sender?.display_name ?? "a friend"}
                    {sender?.username ? ` (@${sender.username})` : ""}
                    {` · ${formatDate(row.created_at)}`}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => openShared(row)}
                      className="btn-primary px-3 py-2 text-sm"
                    >
                      <Eye className="h-4 w-4" /> Open
                    </button>
                    <button
                      type="button"
                      onClick={() => saveSharedToMine(row)}
                      className="btn-secondary px-3 py-2 text-sm"
                    >
                      <BookOpen className="h-4 w-4" /> Save to my guides
                    </button>
                    {sender &&
                      sender.user_id !== user.id &&
                      !isFriend(sender.user_id) &&
                      (sentFriendIds.has(sender.user_id) ? (
                        <span className="self-center text-xs font-semibold text-ink-400">
                          Friend request sent
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            void addFriendById(
                              sender.user_id,
                              sender.display_name
                            )
                          }
                          className="btn-secondary px-3 py-2 text-sm"
                        >
                          <UserPlus className="h-4 w-4" /> Add friend
                        </button>
                      ))}
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteSharedGuide(row.id);
                        refresh();
                      }}
                      className="btn-ghost text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-4 w-4" /> Remove
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Sent by you */}
      {sent.length > 0 && (
        <div className="card p-5 sm:p-6">
          <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
            <Send className="h-5 w-5 text-brand-600" /> Sent by you
          </h2>
          <div className="mt-3 space-y-2">
            {sent.map((row) => {
              const snap = row.guide_snapshot as Record<string, unknown>;
              const title =
                ((snap.guide as Record<string, unknown> | undefined)
                  ?.guideTitle as string | undefined) ||
                (snap.topic as string | undefined) ||
                "Shared guide";
              const recipient = recipientProfiles[row.recipient_id];
              return (
                <p key={row.id} className="text-sm text-ink-600">
                  <strong>{title}</strong> →{" "}
                  {recipient?.display_name ?? "a friend"}
                  {recipient?.username ? ` (@${recipient.username})` : ""}
                  {` · ${formatDate(row.created_at)}`}
                </p>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
