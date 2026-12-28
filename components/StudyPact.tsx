"use client";

/**
 * Study Pact (Wave 43 Job B) — daily-goal accountability between
 * two ACCEPTED friends, tracked from real studying only.
 *
 * Two surfaces, one data source (/api/study-pact/list):
 *   - StudyPactTopBanner: mounted at the top of the page shell
 *     (app/page.tsx, directly under the header). Incoming pact
 *     requests and pact notifications render in the EXACT same
 *     big, bold alert surface components/Friends.tsx uses for
 *     incoming friend requests (rounded-3xl, border-2 brand,
 *     large extrabold headline, big avatar, big buttons) — this
 *     is the app's top notification area, not a new toast system.
 *     Accept Pact / Decline work inside the banner and update
 *     immediately; the server row is the source of truth.
 *   - StudyPactCard: the Study Hub dashboard card (also shown in
 *     the Friends section). Active pacts show the streak and
 *     today's real progress for BOTH people; "Start a Study
 *     Pact" opens the setup modal — accepted-friends list only,
 *     daily-goal picker, "Send Study Pact Request".
 *
 * No manual check-in anywhere: progress comes only from real
 * activity events (graded flashcards, completed Pomodoro,
 * finished guide module checkpoint). Until migration 0063 is
 * applied live the card says "Study Pacts aren't set up yet"
 * and the banner stays silent — nothing is faked locally.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Flame,
  Loader2,
  Users,
  X,
} from "lucide-react";
import Avatar from "@/components/Avatar";
import {
  getProfilesByIds,
  listFriendships,
  type Profile,
} from "@/lib/supabase";
import {
  STUDY_PACT_GOALS,
  groupPactBannerItems,
  pactBannerGroupHeadline,
  pactNotificationText,
  toggleExpandedGroup,
  type StudyPactGoalKind,
} from "@/lib/studyPact";
import {
  STUDY_PACT_CHANGED_EVENT,
  dismissStudyPactNotification,
  endStudyPact,
  fetchStudyPacts,
  respondToStudyPact,
  sendStudyPactRequest,
  type StudyPactList,
  type StudyPactListItem,
  type StudyPactNotificationItem,
} from "@/lib/studyPactClient";

const POLL_MS = 60_000;

function useStudyPactList(userId: string | null): {
  list: StudyPactList | null;
  loading: boolean;
  refresh: () => Promise<void>;
} {
  const [list, setList] = useState<StudyPactList | null>(null);
  const [loading, setLoading] = useState(true);
  const aliveRef = useRef(true);

  const refresh = useCallback(async () => {
    if (!userId) {
      setList(null);
      setLoading(false);
      return;
    }
    const next = await fetchStudyPacts();
    if (!aliveRef.current) return;
    // A failed poll keeps the last good state rather than
    // flashing empty; the next poll/event retries.
    if (next) setList(next);
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    aliveRef.current = true;
    setLoading(true);
    setList(null);
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    const onChanged = () => void refresh();
    window.addEventListener(STUDY_PACT_CHANGED_EVENT, onChanged);
    return () => {
      aliveRef.current = false;
      window.clearInterval(timer);
      window.removeEventListener(STUDY_PACT_CHANGED_EVENT, onChanged);
    };
  }, [refresh]);

  return { list, loading, refresh };
}

// ---------------------------------------------------------------------------
// Top banner — the same big bold surface as the Friends incoming
// friend-request alert (components/Friends.tsx, Wave 30 Job A).
//
// Batching (Wave 43 Job I2): there is no bell drawer in this app
// and overdue tasks never render as top alerts (inline labels in
// the school panels only), so grouping lives HERE: rapid-fire
// similar alerts (same kind, chaining within 24h —
// groupPactBannerItems in lib/studyPact.ts) collapse into one
// grouped entry with a "Show all N" expander. Expanded items are
// the exact individual cards, with per-request Accept Pact /
// Decline and per-notification Dismiss preserved.
// ---------------------------------------------------------------------------

type BannerItem =
  | {
      id: string;
      kind: "pact_request";
      createdAt: string;
      pact: StudyPactListItem;
    }
  | {
      id: string;
      kind: StudyPactNotificationItem["type"];
      createdAt: string;
      notification: StudyPactNotificationItem;
    };

export function StudyPactTopBanner({ userId }: { userId: string }) {
  const { list, refresh } = useStudyPactList(userId);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  if (!list || list.needsMigration) return null;
  const incoming = list.pacts.filter(
    (p) => p.status === "pending" && p.direction === "incoming"
  );
  if (incoming.length === 0 && list.notifications.length === 0) return null;

  const items: BannerItem[] = [
    ...incoming.map(
      (pact): BannerItem => ({
        id: pact.id,
        kind: "pact_request",
        createdAt: pact.createdAt,
        pact,
      })
    ),
    ...list.notifications.map(
      (notification): BannerItem => ({
        id: notification.id,
        kind: notification.type,
        createdAt: notification.createdAt,
        notification,
      })
    ),
  ];
  const entries = groupPactBannerItems(items);

  async function answer(pact: StudyPactListItem, accept: boolean) {
    setBusyId(pact.id);
    setError(null);
    const res = await respondToStudyPact(pact.id, accept);
    setBusyId(null);
    if (!res.ok) {
      setError(res.message ?? "Could not answer the request. Try again.");
    }
    // Immediate state update from the server either way.
    await refresh();
  }

  async function dismiss(notificationId: string) {
    setBusyId(notificationId);
    const res = await dismissStudyPactNotification(notificationId);
    setBusyId(null);
    if (!res.ok) {
      setError(res.message ?? "Could not dismiss that. Try again.");
    }
    await refresh();
  }

  function renderRequest(pact: StudyPactListItem) {
    return (
      <div
        key={pact.id}
        className="rounded-3xl border-2 border-brand-500 bg-brand-50 p-5 shadow-lg"
      >
        <p className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-ink-900">
          <Users className="h-6 w-6 text-brand-600" /> New Study Pact
          request!
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <Avatar
            displayName={pact.friend.displayName}
            avatarChoice={pact.friend.avatarChoice}
            size={56}
          />
          <div className="min-w-0 flex-1">
            <p className="text-lg font-extrabold text-ink-900">
              {pact.friend.displayName}
            </p>
            {pact.friend.username ? (
              <p className="text-base font-bold text-ink-500">
                @{pact.friend.username}
              </p>
            ) : null}
            <p className="mt-0.5 text-base font-semibold text-ink-700">
              wants to start a Study Pact with you:{" "}
              <span className="font-extrabold">{pact.goalLabel}</span>{" "}
              every day, tracked from your real studying. Your streak
              grows only on days you both finish.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busyId === pact.id}
              onClick={() => void answer(pact, true)}
              className="btn-primary px-5 py-3 text-base font-bold"
            >
              {busyId === pact.id ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <Check className="h-5 w-5" />
              )}{" "}
              Accept Pact
            </button>
            <button
              type="button"
              disabled={busyId === pact.id}
              onClick={() => void answer(pact, false)}
              className="btn-ghost px-5 py-3 text-base font-bold"
            >
              <X className="h-5 w-5" /> Decline
            </button>
          </div>
        </div>
      </div>
    );
  }

  function renderNotification(n: StudyPactNotificationItem) {
    const copy = pactNotificationText({
      type: n.type,
      actorName: n.friendName,
      goalLabel: n.goalLabel,
      streak: n.streak ?? undefined,
    });
    const Icon =
      n.type === "streak_at_risk"
        ? AlertTriangle
        : n.type === "friend_completed" || n.type === "pact_accepted"
          ? Flame
          : Users;
    return (
      <div
        key={n.id}
        className="rounded-3xl border-2 border-brand-500 bg-brand-50 p-5 shadow-lg"
      >
        <p className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-ink-900">
          <Icon className="h-6 w-6 text-brand-600" /> {copy.headline}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-4">
          <p className="min-w-0 flex-1 text-base font-semibold text-ink-700">
            {copy.body}
          </p>
          <button
            type="button"
            disabled={busyId === n.id}
            onClick={() => void dismiss(n.id)}
            className="btn-ghost px-5 py-3 text-base font-bold"
          >
            {busyId === n.id ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <X className="h-5 w-5" />
            )}{" "}
            Dismiss
          </button>
        </div>
      </div>
    );
  }

  function renderItem(item: BannerItem) {
    return item.kind === "pact_request"
      ? renderRequest(item.pact)
      : renderNotification(item.notification);
  }

  function itemName(item: BannerItem): string {
    return item.kind === "pact_request"
      ? item.pact.friend.displayName
      : item.notification.friendName;
  }

  return (
    <div
      className="mt-6 space-y-3"
      role="alert"
      aria-label="Study Pact notifications"
    >
      {error && <p className="feedback-neutral">{error}</p>}
      {entries.map((entry) => {
        if (!entry.grouped) return renderItem(entry.items[0]);
        const isOpen = expanded.has(entry.key);
        const names = entry.items.map(itemName);
        return (
          <div key={entry.key} className="space-y-3">
            <div className="rounded-3xl border-2 border-brand-500 bg-brand-50 p-5 shadow-lg">
              <p className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-ink-900">
                <Users className="h-6 w-6 text-brand-600" />{" "}
                {pactBannerGroupHeadline(entry.kind, entry.items.length)}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-4">
                <p className="min-w-0 flex-1 text-base font-semibold text-ink-700">
                  {names.join(", ")}
                  {entry.kind === "pact_request"
                    ? " — open the group to accept or decline each request."
                    : ""}
                </p>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() =>
                    setExpanded((prev) => toggleExpandedGroup(prev, entry.key))
                  }
                  className="btn-primary px-5 py-3 text-base font-bold"
                >
                  {isOpen
                    ? "Hide"
                    : `Show all ${entry.items.length}`}
                </button>
              </div>
            </div>
            {isOpen && entry.items.map(renderItem)}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dashboard card + setup modal
// ---------------------------------------------------------------------------

function ProgressRow({
  label,
  count,
  goalCount,
}: {
  label: string;
  count: number;
  goalCount: number;
}) {
  const pct = Math.min(100, Math.round((count / Math.max(1, goalCount)) * 100));
  const done = count >= goalCount;
  return (
    <div>
      <p className="flex items-center justify-between text-sm font-semibold text-ink-700">
        <span>
          {label}
          {done ? " — done today ✓" : ""}
        </span>
        <span>
          {Math.min(count, goalCount)}/{goalCount}
        </span>
      </p>
      <div
        className="mt-1 h-2.5 overflow-hidden rounded-full bg-ink-100"
        role="progressbar"
        aria-valuenow={Math.min(count, goalCount)}
        aria-valuemin={0}
        aria-valuemax={goalCount}
        aria-label={`${label} progress today`}
      >
        <div
          className={`h-full rounded-full ${done ? "bg-emerald-500" : "bg-brand-500"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function StudyPactCard({ userId }: { userId: string | null }) {
  const { list, loading, refresh } = useStudyPactList(userId);
  const [modalOpen, setModalOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmEndId, setConfirmEndId] = useState<string | null>(null);

  if (!userId) {
    return (
      <div className="card p-5">
        <h3 className="flex items-center gap-2 text-base font-bold">
          <Users className="h-5 w-5 text-brand-600" /> Study Pact
        </h3>
        <p className="mt-2 text-sm leading-relaxed text-ink-500">
          Sign in to start a Study Pact with a friend — one daily goal,
          tracked from your real studying, with a streak you keep
          together.
        </p>
      </div>
    );
  }

  const active = (list?.pacts ?? []).filter((p) => p.status === "active");
  const pendingOut = (list?.pacts ?? []).filter(
    (p) => p.status === "pending" && p.direction === "outgoing"
  );
  const pendingIn = (list?.pacts ?? []).filter(
    (p) => p.status === "pending" && p.direction === "incoming"
  );

  async function act(
    id: string,
    run: () => Promise<{ ok: boolean; message?: string }>,
    success: string
  ) {
    setBusyId(id);
    setNotice(null);
    const res = await run();
    setBusyId(null);
    setConfirmEndId(null);
    setNotice(
      res.ok ? success : res.message ?? "Something went wrong. Try again."
    );
    await refresh();
  }

  return (
    <div className="card p-5">
      <h3 className="flex items-center gap-2 text-base font-bold">
        <Users className="h-5 w-5 text-brand-600" /> Study Pact
      </h3>
      {notice && <p className="feedback-neutral mt-3">{notice}</p>}
      {/* Wave 43.3: visible door to the Silent Mascot Study Room
          (mounted under the Focus Timer on the Study Hub). */}
      <a
        href="#mascot-study-room"
        className="mt-3 flex items-center justify-between gap-2 rounded-2xl bg-brand-50 px-4 py-3 text-sm font-bold text-brand-700 ring-1 ring-inset ring-brand-100 transition hover:bg-brand-100"
      >
        <span>Silent Mascot Study Room — study side by side, no chat</span>
        <span className="shrink-0">+25% coins together →</span>
      </a>

      {loading && !list ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-ink-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading your pacts…
        </p>
      ) : list?.needsMigration ? (
        <p className="mt-3 text-sm leading-relaxed text-ink-500">
          Study Pacts aren&apos;t set up yet — they will appear here once
          they are switched on. Nothing is tracked until then.
        </p>
      ) : (
        <div className="mt-3 space-y-4">
          {active.length === 0 &&
            pendingOut.length === 0 &&
            pendingIn.length === 0 && (
              <p className="text-sm leading-relaxed text-ink-500">
                Pair up with a friend and pick one daily goal — 15
                flashcards, 1 Pomodoro session, or 1 Study Guide module.
                Progress is tracked from your real studying (no manual
                check-ins), and your streak grows only on days you both
                finish.
              </p>
            )}

          {active.map((pact) => {
            const today = pact.today ?? { mine: 0, friend: 0 };
            const bothDone =
              today.mine >= pact.goalCount &&
              today.friend >= pact.goalCount;
            return (
              <div
                key={pact.id}
                className="rounded-2xl border border-ink-100 bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <Avatar
                    displayName={pact.friend.displayName}
                    avatarChoice={pact.friend.avatarChoice}
                    size={40}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-extrabold text-ink-900">
                      You + {pact.friend.displayName}
                    </p>
                    <p className="text-sm font-semibold text-ink-500">
                      Daily goal: {pact.goalLabel}
                    </p>
                  </div>
                  <p className="flex items-center gap-1 text-lg font-extrabold text-ink-900">
                    <Flame className="h-5 w-5 text-orange-500" />
                    {pact.streak ?? 0}
                    <span className="text-sm font-bold text-ink-500">
                      day{(pact.streak ?? 0) === 1 ? "" : "s"}
                    </span>
                  </p>
                </div>
                <div className="mt-3 space-y-2.5">
                  <ProgressRow
                    label="You today"
                    count={today.mine}
                    goalCount={pact.goalCount}
                  />
                  <ProgressRow
                    label={`${pact.friend.displayName} today`}
                    count={today.friend}
                    goalCount={pact.goalCount}
                  />
                </div>
                <p className="mt-2.5 text-sm text-ink-500">
                  {bothDone
                    ? "Both of you finished today — pact complete! 🎉"
                    : "The streak counts a day only when you both finish. A missed day resets it."}
                </p>
                {confirmEndId === pact.id ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-ink-700">
                      End this pact? {pact.friend.displayName} will be
                      told.
                    </span>
                    <button
                      type="button"
                      disabled={busyId === pact.id}
                      onClick={() =>
                        void act(
                          pact.id,
                          () => endStudyPact(pact.id),
                          "Pact ended."
                        )
                      }
                      className="btn-primary btn-sm"
                    >
                      Yes, end pact
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmEndId(null)}
                      className="btn-ghost btn-sm"
                    >
                      Keep it
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmEndId(pact.id)}
                    className="mt-3 text-xs font-bold text-red-600"
                  >
                    End pact
                  </button>
                )}
              </div>
            );
          })}

          {pendingIn.map((pact) => (
            <div
              key={pact.id}
              className="rounded-2xl border-2 border-brand-500 bg-brand-50 p-4"
            >
              <p className="text-sm font-semibold text-ink-700">
                <span className="font-extrabold text-ink-900">
                  {pact.friend.displayName}
                </span>{" "}
                wants a Study Pact: {pact.goalLabel} every day.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busyId === pact.id}
                  onClick={() =>
                    void act(
                      pact.id,
                      () => respondToStudyPact(pact.id, true),
                      "Pact accepted — your streak starts when you both finish today."
                    )
                  }
                  className="btn-primary btn-sm"
                >
                  <Check className="h-4 w-4" /> Accept Pact
                </button>
                <button
                  type="button"
                  disabled={busyId === pact.id}
                  onClick={() =>
                    void act(
                      pact.id,
                      () => respondToStudyPact(pact.id, false),
                      "Pact request declined."
                    )
                  }
                  className="btn-ghost btn-sm"
                >
                  <X className="h-4 w-4" /> Decline
                </button>
              </div>
            </div>
          ))}

          {pendingOut.map((pact) => (
            <div
              key={pact.id}
              className="flex flex-wrap items-center gap-2 text-sm text-ink-600"
            >
              <span className="min-w-0 flex-1">
                Waiting for{" "}
                <span className="font-bold text-ink-900">
                  {pact.friend.displayName}
                </span>{" "}
                to accept your Study Pact ({pact.goalLabel}).
              </span>
              <button
                type="button"
                disabled={busyId === pact.id}
                onClick={() =>
                  void act(
                    pact.id,
                    () => endStudyPact(pact.id),
                    "Pact request canceled."
                  )
                }
                className="btn-ghost btn-sm"
              >
                Cancel request
              </button>
            </div>
          ))}

          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="btn-primary btn-sm"
          >
            <Users className="h-4 w-4" /> Start a Study Pact
          </button>
        </div>
      )}

      {modalOpen && (
        <StudyPactSetupModal
          userId={userId}
          openPactFriendIds={
            new Set((list?.pacts ?? []).map((p) => p.friend.userId))
          }
          onClose={() => setModalOpen(false)}
          onSent={async (friendName) => {
            setModalOpen(false);
            setNotice(
              `Study Pact request sent to ${friendName}. They'll see it at the top of StudySMART.`
            );
            await refresh();
          }}
        />
      )}
    </div>
  );
}

function StudyPactSetupModal({
  userId,
  openPactFriendIds,
  onClose,
  onSent,
}: {
  userId: string;
  openPactFriendIds: Set<string>;
  onClose: () => void;
  onSent: (friendName: string) => void | Promise<void>;
}) {
  const [friends, setFriends] = useState<Profile[] | null>(null);
  const [friendId, setFriendId] = useState<string>("");
  const [goalKind, setGoalKind] = useState<StudyPactGoalKind>("flashcards");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      // Accepted friends ONLY — the picker never offers strangers
      // or pending requests, and the server re-checks regardless.
      const rows = await listFriendships(userId);
      const acceptedIds = rows
        .filter((r) => r.status === "accepted")
        .map((r) =>
          r.requester_id === userId ? r.addressee_id : r.requester_id
        );
      const profiles = await getProfilesByIds([...new Set(acceptedIds)]);
      if (!alive) return;
      profiles.sort((a, b) =>
        a.display_name.localeCompare(b.display_name)
      );
      setFriends(profiles);
    })();
    return () => {
      alive = false;
    };
  }, [userId]);

  const selectedFriend = friends?.find((f) => f.user_id === friendId);

  async function send() {
    if (!friendId || sending) return;
    setSending(true);
    setError(null);
    const res = await sendStudyPactRequest(friendId, goalKind);
    setSending(false);
    if (res.ok) {
      await onSent(selectedFriend?.display_name ?? "your friend");
    } else {
      setError(res.message ?? "Could not send the request. Try again.");
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Start a Study Pact"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/60 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-3xl border-2 border-brand-500 bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="btn-ghost float-right px-2 py-1"
        >
          <X className="h-5 w-5" />
        </button>
        <p className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-ink-900">
          <Users className="h-6 w-6 text-brand-600" /> Start a Study Pact
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          Pick a friend and one daily goal. Progress is tracked from your
          real studying — no manual check-ins — and your streak grows
          only on days you both finish.
        </p>

        <h4 className="mt-5 text-sm font-extrabold tracking-tight text-ink-900">
          Choose a friend
        </h4>
        {friends === null ? (
          <p className="mt-2 flex items-center gap-2 text-sm text-ink-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading your
            friends…
          </p>
        ) : friends.length === 0 ? (
          <p className="mt-2 text-sm leading-relaxed text-ink-500">
            You don&apos;t have any accepted friends yet. Study Pacts are
            friends-only — add a friend in the Friends section first, and
            once they accept, they&apos;ll appear here.
          </p>
        ) : (
          <div className="mt-2 space-y-2">
            {friends.map((friend) => {
              const alreadyOpen = openPactFriendIds.has(friend.user_id);
              const selected = friendId === friend.user_id;
              return (
                <button
                  key={friend.user_id}
                  type="button"
                  disabled={alreadyOpen}
                  onClick={() => setFriendId(friend.user_id)}
                  aria-pressed={selected}
                  className={`flex w-full flex-wrap items-center gap-3 rounded-2xl border p-3 text-left shadow-sm transition ${
                    selected
                      ? "border-2 border-brand-500 bg-brand-50"
                      : "border-ink-100 bg-white hover:border-brand-300"
                  } ${alreadyOpen ? "opacity-50" : ""}`}
                >
                  <Avatar
                    displayName={friend.display_name}
                    avatarChoice={friend.avatar_choice ?? null}
                    size={36}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-ink-900">
                      {friend.display_name}
                    </span>
                    <span className="block text-xs font-medium text-ink-400">
                      @{friend.username}
                      {alreadyOpen
                        ? " · pact or request already open"
                        : ""}
                    </span>
                  </span>
                  {selected && <Check className="h-5 w-5 text-brand-600" />}
                </button>
              );
            })}
          </div>
        )}

        <h4 className="mt-5 text-sm font-extrabold tracking-tight text-ink-900">
          Daily goal
        </h4>
        <div className="mt-2 space-y-2">
          {STUDY_PACT_GOALS.map((goal) => {
            const selected = goalKind === goal.kind;
            return (
              <button
                key={goal.kind}
                type="button"
                onClick={() => setGoalKind(goal.kind)}
                aria-pressed={selected}
                className={`w-full rounded-2xl border p-3 text-left shadow-sm transition ${
                  selected
                    ? "border-2 border-brand-500 bg-brand-50"
                    : "border-ink-100 bg-white hover:border-brand-300"
                }`}
              >
                <span className="flex items-center justify-between font-extrabold text-ink-900">
                  {goal.label}
                  {selected && <Check className="h-5 w-5 text-brand-600" />}
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">
                  {goal.trackedBy}
                </span>
              </button>
            );
          })}
        </div>

        {error && (
          <p role="alert" className="feedback-neutral mt-4">
            {error}
          </p>
        )}

        <button
          type="button"
          disabled={!friendId || sending}
          onClick={() => void send()}
          className="btn-primary mt-5 w-full px-5 py-3 text-lg font-extrabold"
        >
          {sending && <Loader2 className="h-5 w-5 animate-spin" />}
          Send Study Pact Request
        </button>
      </div>
    </div>
  );
}
