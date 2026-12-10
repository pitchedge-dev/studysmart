"use client";

import { useEffect, useRef, useState } from "react";
import { MessageSquareHeart, Play } from "lucide-react";
import {
  normalizePollTopic,
  topVotedTopic,
  totalVotes,
  type PollCounts,
} from "@/lib/classPoll";

/**
 * Class Confessions / Hardest Question anonymous poll (Batch 3,
 * item 18).
 *
 * Before a test, each class period votes anonymously on the hardest
 * topic. Votes are SHARED through /api/class-poll (table
 * class_poll_votes, migration 0055) — one anonymous row per vote,
 * no name and no user id stored with it — so the whole class sees
 * the same live totals, and the teacher's period view shows what
 * the class actually voted.
 *
 * Honest fallback: when the shared table is not applied live yet
 * (or the network is down) the poll still works on this device —
 * votes live in localStorage per period — and it says so under the
 * title instead of pretending the totals are the class's.
 *
 * One vote per device: the device remembers what it voted for
 * (votedFor, localStorage). In shared mode a vote cannot be taken
 * back — the table is append-only, so changing a vote is refused
 * with a plain note instead of silently leaving the old vote
 * counted. In local-only mode the old behaviour stays: changing
 * a vote moves it.
 */
export default function ConfessionsPoll({
  period,
  topics,
  onGroupReview,
}: {
  /** Class period id, e.g. "period-2-biology". */
  period: string;
  /** Topics to vote on — supplied by the teacher / the class. */
  topics: string[];
  onGroupReview?: (topic: string) => void;
}) {
  const storageKey = `studysmart-confessions:${period}`;
  const [counts, setCounts] = useState<PollCounts>({});
  const [votedFor, setVotedFor] = useState<string | null>(null);
  const [customTopic, setCustomTopic] = useState("");
  /** True once the shared counts have loaded — false means the
   *  totals below are this device only. */
  const [shared, setShared] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  /** A vote POST in flight — a second tap while it runs is
   *  ignored, so one tap can never store two rows. */
  const voteBusyRef = useRef(false);

  /** Counts as the API returns them, with any non-count value
   *  dropped — a corrupt payload can never show a NaN total. */
  function cleanCounts(raw: unknown): PollCounts {
    if (!raw || typeof raw !== "object") return {};
    const out: PollCounts = {};
    for (const [topic, n] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof n === "number" && Number.isFinite(n) && n >= 0) {
        out[topic] = Math.floor(n);
      }
    }
    return out;
  }

  useEffect(() => {
    let cancelled = false;
    // Local votes first, so the poll is usable immediately (and
    // offline); the shared totals replace them when they load.
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          votes?: Record<string, number>;
          votedFor?: string | null;
        };
        setCounts(cleanCounts(parsed.votes ?? {}));
        setVotedFor(parsed.votedFor ?? null);
      } else {
        setCounts({});
        setVotedFor(null);
      }
    } catch {
      setCounts({});
      setVotedFor(null);
    }
    setShared(false);
    setNote(null);
    void fetch(`/api/class-poll?period=${encodeURIComponent(period)}`)
      .then(async (res) => {
        if (cancelled || !res.ok) return;
        const data = (await res.json()) as { counts?: PollCounts };
        if (cancelled || !data.counts) return;
        setCounts(cleanCounts(data.counts));
        setShared(true);
      })
      .catch(() => {
        // Shared totals unavailable — local votes stay, and the
        // note under the title says so.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period]);

  function persistLocal(nextCounts: PollCounts, nextVotedFor: string | null) {
    try {
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({ votes: nextCounts, votedFor: nextVotedFor }),
      );
    } catch {
      // Vote still shows for this session.
    }
  }

  function vote(topic: string) {
    const clean = normalizePollTopic(topic);
    if (!clean) return;
    if (votedFor === clean) return;
    if (voteBusyRef.current) return;
    if (votedFor && votedFor !== clean) {
      if (shared) {
        // Shared votes are append-only: the old vote cannot be
        // taken back, so changing it is refused plainly instead
        // of counting both.
        setNote(
          `You already voted for “${votedFor}” — one vote per student, and a shared vote can't be taken back.`,
        );
        return;
      }
      // Local-only mode: move the vote, as before.
      const nextCounts = { ...counts, [votedFor]: Math.max(0, (counts[votedFor] ?? 1) - 1) };
      nextCounts[clean] = (nextCounts[clean] ?? 0) + 1;
      setCounts(nextCounts);
      setVotedFor(clean);
      persistLocal(nextCounts, clean);
      setNote(null);
      return;
    }
    if (shared) {
      voteBusyRef.current = true;
      void fetch("/api/class-poll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ period, topic: clean }),
      })
        .then(async (res) => {
          if (!res.ok) throw new Error("shared vote failed");
          const data = (await res.json()) as { counts?: PollCounts | null };
          if (data.counts) {
            const fresh = cleanCounts(data.counts);
            setCounts(fresh);
            setVotedFor(clean);
            persistLocal(fresh, clean);
          } else {
            // The vote landed but the fresh counts could not be
            // read — count it locally so the totals stay honest.
            const nextCounts = { ...counts, [clean]: (counts[clean] ?? 0) + 1 };
            setCounts(nextCounts);
            setVotedFor(clean);
            persistLocal(nextCounts, clean);
          }
          setNote(null);
        })
        .catch(() => {
          // Shared vote did not reach the server — fall back to
          // this device and say so.
          const nextCounts = { ...counts, [clean]: (counts[clean] ?? 0) + 1 };
          setCounts(nextCounts);
          setVotedFor(clean);
          setShared(false);
          persistLocal(nextCounts, clean);
          setNote("Shared votes didn't reach the server — your vote is saved on this device.");
        })
        .finally(() => {
          voteBusyRef.current = false;
        });
      return;
    }
    const nextCounts = { ...counts, [clean]: (counts[clean] ?? 0) + 1 };
    setCounts(nextCounts);
    setVotedFor(clean);
    persistLocal(nextCounts, clean);
    setNote(null);
  }

  const allTopics =
    customTopic.trim() && !topics.includes(customTopic.trim())
      ? [...topics, customTopic.trim()]
      : topics;
  const sorted = [...allTopics].sort(
    (a, b) => (counts[b] ?? 0) - (counts[a] ?? 0),
  );
  const total = totalVotes(
    Object.fromEntries(allTopics.map((t) => [t, counts[t] ?? 0])),
  );
  const top = topVotedTopic(counts, allTopics);

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <MessageSquareHeart className="h-5 w-5 text-brand-600" /> Class Confessions — hardest question poll
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Anonymous — no name is stored with your vote. Vote for the topic that scares you most before the test.{" "}
        {total} vote{total === 1 ? "" : "s"} in {period}.
      </p>
      <p className="mt-1 text-xs font-semibold text-ink-400">
        {shared
          ? "Live class totals — every student's vote counts."
          : "Votes on this device only — shared totals aren't set up yet."}
      </p>
      {note && (
        <p role="status" className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
          {note}
        </p>
      )}
      <div className="mt-3 space-y-2">
        {sorted.map((t) => {
          const count = counts[t] ?? 0;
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
      {top && (counts[top] ?? 0) > 0 && onGroupReview && (
        <button type="button" onClick={() => onGroupReview(top)} className="btn-primary mt-3 text-xs">
          <Play className="h-4 w-4" /> Start 5-min Group Review Video on “{top}”
        </button>
      )}
    </div>
  );
}
