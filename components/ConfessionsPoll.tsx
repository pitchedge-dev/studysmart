"use client";

import { useEffect, useState } from "react";
import { MessageSquareHeart, Play } from "lucide-react";

/**
 * Class Confessions / Hardest Question anonymous poll (Batch 3,
 * item 18).
 *
 * Before a test, each class period votes anonymously on the hardest
 * topic. Votes live in localStorage per period (anonymous — no name
 * is stored with a vote), and the top-voted topic can trigger a
 * 5-minute Group Review Video (via onGroupReview) or a Co-Op Relay.
 * The poll is honest about its scope: votes on this device only,
 * until the class shares one device or the teacher runs it.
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
  const [votes, setVotes] = useState<Record<string, number>>({});
  const [votedFor, setVotedFor] = useState<string | null>(null);
  const [customTopic, setCustomTopic] = useState("");

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { votes?: Record<string, number>; votedFor?: string | null };
        setVotes(parsed.votes ?? {});
        setVotedFor(parsed.votedFor ?? null);
      } else {
        setVotes({});
        setVotedFor(null);
      }
    } catch {
      setVotes({});
      setVotedFor(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period]);

  function vote(topic: string) {
    const nextVotes = { ...votes, [topic]: (votes[topic] ?? 0) + 1 };
    if (votedFor && votedFor !== topic) {
      nextVotes[votedFor] = Math.max(0, (nextVotes[votedFor] ?? 1) - 1);
    }
    setVotes(nextVotes);
    setVotedFor(topic);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify({ votes: nextVotes, votedFor: topic }));
    } catch {
      // Vote still shows for this session.
    }
  }

  const allTopics = customTopic.trim() && !topics.includes(customTopic.trim()) ? [...topics, customTopic.trim()] : topics;
  const sorted = [...allTopics].sort((a, b) => (votes[b] ?? 0) - (votes[a] ?? 0));
  const top = sorted[0] ?? null;
  const total = Object.values(votes).reduce((n, v) => n + v, 0);

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <MessageSquareHeart className="h-5 w-5 text-brand-600" /> Class Confessions — hardest question poll
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Anonymous — no name is stored with your vote. Vote for the topic that scares you most before the test.{" "}
        {total} vote{total === 1 ? "" : "s"} in {period}.
      </p>
      <div className="mt-3 space-y-2">
        {sorted.map((t) => {
          const count = votes[t] ?? 0;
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
      {top && (votes[top] ?? 0) > 0 && onGroupReview && (
        <button type="button" onClick={() => onGroupReview(top)} className="btn-primary mt-3 text-xs">
          <Play className="h-4 w-4" /> Start 5-min Group Review Video on “{top}”
        </button>
      )}
    </div>
  );
}
