"use client";

import { useEffect, useRef, useState } from "react";
import { MessageSquareHeart, Play } from "lucide-react";
import {
  cleanPollCounts,
  legacyPollStorageKey,
  mergePollTopics,
  normalizePollTopic,
  parseSharedPollCounts,
  pollCountFor,
  pollPeriodKey,
  pollStatusCopy,
  pollStorageKey,
  pollVoteRequestBody,
  topVotedTopic,
  totalVotes,
  type PollCounts,
  type PollSharedStatus,
} from "@/lib/classPoll";
import { getSupabase } from "@/lib/supabase";

/**
 * Class Confessions / Hardest Question anonymous poll (Batch 3,
 * item 18).
 *
 * Before a test, each class period votes anonymously on the hardest
 * topic. Votes are SHARED through /api/class-poll (table
 * class_poll_votes, migration 0056) — one anonymous row per vote,
 * no name and no user id stored with it — so the whole class sees
 * the same live totals, and the teacher's period view shows what
 * the class actually voted.
 *
 * Wave 35 Job C — why the Dec 10 re-test saw "Votes on this device
 * only" with the table live, and a second account blocked:
 *  - `shared` started false and the device-only copy rendered
 *    before the GET settled; if that one GET failed (or the vote
 *    was cast before it landed, going local-only), the fallback
 *    stuck for the whole mount. Now the status is loading / shared
 *    / fallback, the fallback copy shows only after the shared
 *    read actually fails, fetches are no-store (no stale cached
 *    totals across accounts), and a vote always tries the shared
 *    POST first — only a failed POST falls back to this device.
 *  - The voted-flag was one device-wide localStorage key, so
 *    signup76 inherited signup75's vote. The key is now per
 *    account when signed in (per device when signed out), the
 *    account id stays on this device only and is never sent with
 *    the vote, and switching accounts re-reads the flag + totals
 *    even without a remount.
 *  - Topics another student voted for (custom topics) now list
 *    here too, so their votes aggregate into the totals instead
 *    of vanishing from this device's topic list.
 *
 * Wave 36 Job C — shared surface: the guide poll also renders on
 * the shared guide page (/guide/[id] via GuideView) with the
 * identical period key (lib/classPoll.ts guidePollPeriod), so once
 * the owner publishes the guide, a second signed-in account opening
 * that page sees the same live totals and votes once under its own
 * per-account flag. A private guide still cannot be opened by
 * anyone but its owner (RLS in getGuideById) — privacy unchanged.
 *
 * Honest fallback: when the shared table cannot be reached the
 * poll still works on this device — votes live in localStorage —
 * and it says so under the title instead of pretending the totals
 * are the class's. A shared vote cannot be taken back (the table
 * is append-only), so changing one is refused with a plain note;
 * a vote that only ever landed locally can still be moved, and
 * moving it retries the shared POST.
 */
export default function ConfessionsPoll({
  period,
  periodLabel,
  topics,
  onGroupReview,
  userId: userIdProp,
}: {
  /** Class period id, e.g. "period-2-biology". This is the storage
   *  key — for a guide poll it is `guide-<title>` (guidePollPeriod),
   *  identical on the owner's inline view and the shared guide page. */
  period: string;
  /** Human label for the period shown in the copy, when the key
   *  itself is not presentable (a guide poll shows the guide title
   *  instead of "guide-<title>"). Display only — never the key. */
  periodLabel?: string;
  /** Topics to vote on — supplied by the teacher / the class. */
  topics: string[];
  onGroupReview?: (topic: string) => void;
  /**
   * Signed-in account id, for per-account one-vote enforcement.
   * Pass null when signed out. When omitted, the component reads
   * the Supabase session itself and follows account switches.
   * The id is only ever a localStorage key on this device — it is
   * never sent to /api/class-poll or stored with the vote.
   */
  userId?: string | null;
}) {
  const [counts, setCounts] = useState<PollCounts>({});
  const [votedFor, setVotedFor] = useState<string | null>(null);
  /** True when the remembered vote actually landed in the shared
   *  table — such a vote can never be moved or re-cast. A purely
   *  local vote (shared POST failed) may still be moved. */
  const [votedShared, setVotedShared] = useState(false);
  const [customTopic, setCustomTopic] = useState("");
  const [status, setStatus] = useState<PollSharedStatus>("loading");
  const [note, setNote] = useState<string | null>(null);
  /** A vote POST in flight — a second tap while it runs is
   *  ignored, so one tap can never store two rows. */
  const voteBusyRef = useRef(false);
  /** Bumped whenever period/account changes, so a slow fetch for
   *  the previous account can never overwrite this one's state. */
  const generationRef = useRef(0);

  // --- Which account is voting -------------------------------------
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  useEffect(() => {
    const sb = getSupabase();
    if (!sb) {
      setSessionReady(true);
      return;
    }
    let cancelled = false;
    void sb.auth
      .getSession()
      .then(({ data }) => {
        if (cancelled) return;
        setSessionUserId(data.session?.user?.id ?? null);
        setSessionReady(true);
      })
      .catch(() => {
        if (!cancelled) setSessionReady(true);
      });
    const { data: listener } = sb.auth.onAuthStateChange((_event, session) => {
      setSessionUserId(session?.user?.id ?? null);
      setSessionReady(true);
    });
    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, []);
  // The live session is the truth once read (it follows account
  // switches even if a parent prop lags); the prop is only the
  // hint used until then. Waiting for the session when no prop id
  // is given stops a signed-in vote being recorded under the
  // signed-out device key while the session is still restoring.
  const accountId = sessionReady ? sessionUserId : (userIdProp ?? null);
  const accountReady = sessionReady || Boolean(userIdProp);
  const storageKey = pollStorageKey(period, accountId);

  function persistLocal(
    key: string,
    nextCounts: PollCounts,
    nextVotedFor: string | null,
    nextVotedShared: boolean,
  ) {
    try {
      window.localStorage.setItem(
        key,
        JSON.stringify({
          votes: nextCounts,
          votedFor: nextVotedFor,
          sharedVote: nextVotedShared,
        }),
      );
    } catch {
      // Vote still shows for this session.
    }
  }

  useEffect(() => {
    if (!accountReady) return;
    const generation = ++generationRef.current;
    const current = () => generationRef.current === generation;
    // This account's remembered vote first, so the poll is usable
    // immediately (and offline); the shared totals replace the
    // cached counts when they load. A signed-in account never
    // inherits the old device-wide flag — it cannot say which
    // account cast that vote. A signed-out device still reads it,
    // since device-wide is the signed-out rule.
    let storedCounts: PollCounts = {};
    let storedVotedFor: string | null = null;
    let storedVotedShared = false;
    try {
      let raw = window.localStorage.getItem(storageKey);
      let legacy = false;
      if (!raw && !accountId) {
        raw = window.localStorage.getItem(legacyPollStorageKey(period));
        legacy = Boolean(raw);
      }
      if (raw) {
        const parsed = JSON.parse(raw) as {
          votes?: unknown;
          votedFor?: string | null;
          sharedVote?: boolean;
        };
        storedCounts = cleanPollCounts(parsed.votes ?? {});
        storedVotedFor =
          typeof parsed.votedFor === "string"
            ? normalizePollTopic(parsed.votedFor)
            : null;
        // A legacy vote may already be in the shared table, so it
        // is treated as append-only rather than risking a second
        // shared row by "moving" it.
        storedVotedShared = legacy
          ? Boolean(storedVotedFor)
          : parsed.sharedVote === true;
      }
    } catch {
      storedCounts = {};
      storedVotedFor = null;
      storedVotedShared = false;
    }
    setCounts(storedCounts);
    setVotedFor(storedVotedFor);
    setVotedShared(storedVotedShared);
    setStatus("loading");
    setNote(null);
    void fetch(
      `/api/class-poll?period=${encodeURIComponent(pollPeriodKey(period))}`,
      { cache: "no-store" },
    )
      .then(async (res) => {
        const data: unknown = await res.json().catch(() => null);
        if (!current()) return;
        const sharedCounts = parseSharedPollCounts(res.ok, data);
        if (sharedCounts === null) {
          // The shared read actually failed — only now may the
          // device-only copy show, with this device's counts.
          setStatus("fallback");
          return;
        }
        setCounts(sharedCounts);
        setStatus("shared");
        persistLocal(storageKey, sharedCounts, storedVotedFor, storedVotedShared);
      })
      .catch(() => {
        if (current()) setStatus("fallback");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, accountId, accountReady]);

  function vote(topic: string) {
    const clean = normalizePollTopic(topic);
    if (!clean) {
      setNote("That topic is too long to vote on — try a shorter name.");
      return;
    }
    if (!accountReady) {
      setNote("Checking your account — try voting again in a moment.");
      return;
    }
    if (votedFor === clean) return;
    if (voteBusyRef.current) return;
    if (votedFor && votedShared) {
      // Shared votes are append-only: the old vote cannot be
      // taken back, so changing it is refused plainly instead
      // of counting both.
      setNote(
        `You already voted for “${votedFor}” — one vote per student, and a shared vote can't be taken back.`,
      );
      return;
    }
    // First vote, or moving a vote that only ever landed locally:
    // always try the shared POST first, even if the totals read
    // is still loading or failed — a vote cast in that window
    // used to stay on this device forever. Bumping the generation
    // makes any still-in-flight totals read stale, so it cannot
    // land after the vote and overwrite the fresh counts or wipe
    // the voted-flag this vote is about to persist.
    const generation = ++generationRef.current;
    const current = () => generationRef.current === generation;
    const key = storageKey;
    const prevCounts = counts;
    const prevVotedFor = votedFor;
    voteBusyRef.current = true;
    void fetch("/api/class-poll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      // Period + topic only — no account id ever leaves the device.
      body: JSON.stringify(pollVoteRequestBody(period, clean)),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error("shared vote failed");
        const data: unknown = await res.json().catch(() => null);
        const fresh = parseSharedPollCounts(true, data);
        let nextCounts: PollCounts;
        if (fresh !== null) {
          nextCounts = fresh;
        } else {
          // The vote landed but the fresh counts could not be
          // read (counts: null) — estimate from what we had,
          // dropping any local-only vote being moved, and say so.
          nextCounts = { ...prevCounts };
          if (prevVotedFor) {
            nextCounts[prevVotedFor] = Math.max(
              0,
              (nextCounts[prevVotedFor] ?? 1) - 1,
            );
          }
          nextCounts[clean] = (nextCounts[clean] ?? 0) + 1;
        }
        persistLocal(key, nextCounts, clean, true);
        if (!current()) return;
        setCounts(nextCounts);
        setVotedFor(clean);
        setVotedShared(true);
        setStatus("shared");
        setNote(
          fresh === null
            ? "Your vote counted — live totals couldn't refresh just now."
            : null,
        );
      })
      .catch(() => {
        // Shared vote did not reach the server — fall back to
        // this device and say so. Moving a local-only vote just
        // moves it, as before.
        const nextCounts = { ...prevCounts };
        if (prevVotedFor) {
          nextCounts[prevVotedFor] = Math.max(
            0,
            (nextCounts[prevVotedFor] ?? 1) - 1,
          );
        }
        nextCounts[clean] = (nextCounts[clean] ?? 0) + 1;
        persistLocal(key, nextCounts, clean, false);
        if (!current()) return;
        setCounts(nextCounts);
        setVotedFor(clean);
        setVotedShared(false);
        setStatus("fallback");
        setNote("Shared votes didn't reach the server — your vote is saved on this device.");
      })
      .finally(() => {
        voteBusyRef.current = false;
      });
  }

  const allTopics = mergePollTopics(
    customTopic.trim() ? [...topics, customTopic.trim()] : topics,
    counts,
    votedFor,
  );
  const sorted = [...allTopics].sort(
    (a, b) => pollCountFor(counts, b) - pollCountFor(counts, a),
  );
  const total = totalVotes(counts);
  const top = topVotedTopic(counts, allTopics);

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <MessageSquareHeart className="h-5 w-5 text-brand-600" /> Class Confessions — hardest question poll
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Anonymous — no name is stored with your vote. Vote for the topic that scares you most before the test.{" "}
        {total} vote{total === 1 ? "" : "s"} in {periodLabel ?? period}.
      </p>
      <p className="mt-1 text-xs font-semibold text-ink-400">
        {pollStatusCopy(status)}
      </p>
      {note && (
        <p role="status" className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
          {note}
        </p>
      )}
      <div className="mt-3 space-y-2">
        {sorted.map((t) => {
          const count = pollCountFor(counts, t);
          const pct = total === 0 ? 0 : Math.round((count / total) * 100);
          return (
            <button
              key={t}
              type="button"
              onClick={() => vote(t)}
              className={`block w-full rounded-xl border px-3 py-2 text-left text-sm font-semibold transition ${
                votedFor === t ? "border-brand-500 bg-brand-50 text-brand-900" : "border-ink-200 bg-white hover:border-brand-300"
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <span>
                  {votedFor === t ? "✓ " : ""}
                  {t}
                </span>
                <span className="text-xs font-bold text-ink-400">
                  {count} · {pct}%
                </span>
              </span>
              <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-ink-100" aria-hidden>
                <span className="block h-full rounded-full bg-brand-500" style={{ width: `${pct}%` }} />
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex gap-2">
        <input
          type="text"
          value={customTopic}
          onChange={(e) => setCustomTopic(e.target.value)}
          placeholder="Add your own hardest topic…"
          className="flex-1 rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
        />
        <button
          type="button"
          onClick={() => {
            if (customTopic.trim()) vote(customTopic.trim());
          }}
          className="btn-secondary text-xs"
        >
          Add &amp; vote
        </button>
      </div>
      {top && pollCountFor(counts, top) > 0 && onGroupReview && (
        <button type="button" onClick={() => onGroupReview(top)} className="btn-primary mt-3 text-xs">
          <Play className="h-4 w-4" /> Start 5-min Group Review Video on “{top}”
        </button>
      )}
    </div>
  );
}
