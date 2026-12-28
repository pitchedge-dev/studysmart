"use client";

/**
 * Wave 82 — opt-in class leaderboard (idea 5, approved Dec 27).
 * Off by default. Only students who turned it on appear, only inside
 * a class/squad/school the viewer really belongs to, first name +
 * last initial, real study_activity numbers for this week (resets
 * Monday). Turning it off removes you instantly — locally first,
 * and the RPC stops returning you to classmates right away.
 * All data comes from migration 0104 RPCs; pre-migration the panel
 * says so honestly instead of faking a board.
 */
import { useCallback, useEffect, useState } from "react";
import { Flame, Trophy } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import {
  applyOptOut,
  rankLeaderboard,
  scopeTypeLabel,
  type LeaderboardRow,
  type LeaderboardScope,
  type LeaderboardScopeType,
} from "@/lib/classLeaderboard";

type LoadState =
  | { kind: "loading" }
  | { kind: "unavailable" } // migration 0104 not applied yet / no client
  | { kind: "ready"; optedIn: boolean; scopes: LeaderboardScope[] };

export default function ClassLeaderboardPanel({ userId }: { userId: string }) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [scopeKey, setScopeKey] = useState<string>("");
  const [rows, setRows] = useState<LeaderboardRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadScopes = useCallback(async () => {
    const sb = getSupabase();
    if (!sb) {
      setState({ kind: "unavailable" });
      return;
    }
    const { data, error: err } = await sb.rpc("my_leaderboard_scopes");
    if (err || !data) {
      setState({ kind: "unavailable" });
      return;
    }
    const scopes: LeaderboardScope[] = (data.scopes ?? []).map(
      (s: { type: LeaderboardScopeType; id: string; label: string; opted_in_count: number }) => ({
        type: s.type,
        id: s.id,
        label: s.label,
        optedInCount: Number(s.opted_in_count) || 0,
      }),
    );
    setState({ kind: "ready", optedIn: Boolean(data.opted_in), scopes });
    setScopeKey((prev) =>
      scopes.some((s) => `${s.type}:${s.id}` === prev)
        ? prev
        : scopes.length
          ? `${scopes[0].type}:${scopes[0].id}`
          : "",
    );
  }, []);

  useEffect(() => {
    void loadScopes();
  }, [loadScopes]);

  const optedIn = state.kind === "ready" && state.optedIn;

  useEffect(() => {
    if (!optedIn || !scopeKey) {
      setRows(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const sb = getSupabase();
      if (!sb) return;
      const [type, id] = scopeKey.split(":");
      const { data, error: err } = await sb.rpc("class_leaderboard", {
        p_scope_type: type,
        p_scope_id: id,
      });
      if (cancelled) return;
      if (err || !data) {
        setRows([]);
        return;
      }
      setRows(
        (data.rows ?? []).map(
          (r: {
            user_id: string; display_name: string; xp: number;
            questions_correct: number; study_days: number; is_you: boolean;
          }) => ({
            userId: r.user_id,
            displayName: r.display_name,
            xp: Number(r.xp) || 0,
            questionsCorrect: Number(r.questions_correct) || 0,
            studyDays: Number(r.study_days) || 0,
            isYou: Boolean(r.is_you),
          }),
        ),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [optedIn, scopeKey]);

  async function toggle(next: boolean) {
    const sb = getSupabase();
    if (!sb || busy) return;
    setBusy(true);
    setError(null);
    // Instant local opt-out: your row vanishes before the round-trip.
    if (!next) setRows((prev) => (prev ? applyOptOut(prev, userId) : prev));
    const { error: err } = await sb.rpc("set_leaderboard_opt_in", {
      p_opted_in: next,
    });
    setBusy(false);
    if (err) {
      setError("That didn't save — try again in a moment.");
      void loadScopes();
      return;
    }
    await loadScopes();
  }

  return (
    <div className="card p-5">
      <h3 className="flex items-center gap-2 text-base font-bold text-ink-900">
        <Trophy className="h-5 w-5 text-amber-500" aria-hidden /> Class leaderboard
      </h3>
      <p className="mt-2 text-sm leading-relaxed text-ink-500">
        This week&apos;s coins in your class, squad or school — only students
        who choose to join appear, shown as first name + last initial.
        Resets every Monday. Off unless you turn it on.
      </p>

      {state.kind === "loading" && (
        <p className="mt-3 text-sm text-ink-500">Loading…</p>
      )}
      {state.kind === "unavailable" && (
        <p className="mt-3 text-sm text-ink-500">
          The leaderboard isn&apos;t switched on yet — check back soon.
        </p>
      )}

      {state.kind === "ready" && (
        <>
          <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-ink-100 bg-white px-4 py-3 shadow-sm">
            <span className="text-sm font-bold text-ink-800">
              {state.optedIn ? "You're on the board" : "Join the leaderboard"}
              <span className="block text-xs font-medium text-ink-500">
                {state.optedIn
                  ? "Classmates who joined can see your first name + last initial and this week's coins."
                  : "Nobody can see you until you turn this on."}
              </span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={state.optedIn}
              aria-label="Join the class leaderboard"
              disabled={busy}
              onClick={() => void toggle(!state.optedIn)}
              className={`relative h-8 w-14 shrink-0 rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 disabled:opacity-50 ${
                state.optedIn ? "bg-brand-600" : "bg-ink-200"
              }`}
            >
              <span
                className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${
                  state.optedIn ? "left-7" : "left-1"
                }`}
              />
            </button>
          </div>
          {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}

          {state.scopes.length === 0 ? (
            <p className="mt-3 text-sm leading-relaxed text-ink-500">
              No class, squad or school on your account yet — join a class
              with your teacher&apos;s class code and your board will live here.
            </p>
          ) : !state.optedIn ? (
            <p className="mt-3 text-sm leading-relaxed text-ink-500">
              {state.scopes[0].optedInCount > 0
                ? `${state.scopes[0].optedInCount} classmate${state.scopes[0].optedInCount === 1 ? " has" : "s have"} joined so far. Turn it on to see the board.`
                : "Nobody in your class has joined yet — be the first, or wait until friends do."}
            </p>
          ) : (
            <>
              {state.scopes.length > 1 && (
                <div className="mt-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Leaderboard scope">
                  {state.scopes.map((s) => {
                    const key = `${s.type}:${s.id}`;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={scopeKey === key}
                        onClick={() => setScopeKey(key)}
                        className={`min-h-11 rounded-xl px-3.5 py-2 text-sm font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
                          scopeKey === key
                            ? "bg-brand-600 text-white shadow-sm"
                            : "bg-white text-ink-600 shadow-sm hover:bg-brand-50"
                        }`}
                      >
                        {scopeTypeLabel(s.type)}: {s.label}
                      </button>
                    );
                  })}
                </div>
              )}
              {rows === null ? (
                <p className="mt-3 text-sm text-ink-500">Loading this week&apos;s board…</p>
              ) : rows.length === 0 ? (
                <p className="mt-3 text-sm leading-relaxed text-ink-500">
                  Nobody else has joined this board yet. Your studying this
                  week still counts — invite a classmate to join.
                </p>
              ) : (
                <ol className="mt-4 space-y-2">
                  {rankLeaderboard(rows).map((r) => (
                    <li
                      key={r.userId}
                      className={`flex items-center gap-3 rounded-2xl border px-4 py-3 shadow-sm ${
                        r.isYou
                          ? "border-brand-300 bg-brand-50"
                          : "border-ink-100 bg-white"
                      }`}
                    >
                      <span className="w-8 shrink-0 text-center text-sm font-extrabold text-ink-500">
                        {r.rank}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink-800">
                        {r.displayName}
                        {r.isYou && <span className="text-brand-600"> (you)</span>}
                      </span>
                      <span className="shrink-0 text-xs font-medium text-ink-500">
                        {r.questionsCorrect} correct
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-ink-500">
                        <Flame className="h-3.5 w-3.5 text-orange-500" aria-hidden />
                        {r.studyDays}d
                      </span>
                      <span className="shrink-0 text-sm font-extrabold text-ink-900">
                        {r.xp} coins
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              <p className="mt-3 text-xs text-ink-400">
                coins, correct answers and study days from real studying this
                week. Turn the switch off and you disappear instantly.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
