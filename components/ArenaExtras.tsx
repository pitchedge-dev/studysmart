"use client";

import { useEffect, useState } from "react";
import { Crown, Loader2, Swords, Trophy } from "lucide-react";
import { fetchWeekendCupTotals } from "@/lib/arenaScores";
import { weekendCupWindow } from "@/lib/weekendCup";
import { listSchools } from "@/lib/schoolSupabase";
import type { RegisteredSchool } from "@/lib/school";
import { advanceWinner, buildBracket, pendingMatches, type Bracket } from "@/lib/tournament";

/**
 * Weekend Academic Cup (Batch 4, B3) — Friday 00:00 → Sunday 23:59.
 * Students' wins and points count toward their school's total coins.
 * The leaderboard reads the real schools table; every school with no
 * cup points yet honestly shows zero — totals are never invented.
 * A school only counts points once migration 0018's school_id column
 * is applied live and a student from that school finishes a game
 * signed in with their school email; until then the board says so.
 */
export function WeekendCup({ mySchoolId }: { mySchoolId?: string | null }) {
  const [schools, setSchools] = useState<RegisteredSchool[]>([]);
  const [totals, setTotals] = useState<Record<string, number>>({});
  const [wins, setWins] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [tableMissing, setTableMissing] = useState(false);
  const window_ = weekendCupWindow();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const [schoolList, cup] = await Promise.all([
        listSchools().catch(() => [] as RegisteredSchool[]),
        fetchWeekendCupTotals().catch(() => ({ totals: {}, wins: {}, tableMissing: false })),
      ]);
      if (cancelled) return;
      setSchools(schoolList);
      setTotals(cup.totals);
      setWins(cup.wins);
      setTableMissing(cup.tableMissing);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, []);

  const ranked = [...schools]
    .map((s) => ({ school: s, points: totals[s.id] ?? 0, wins: wins[s.id] ?? 0 }))
    .sort((a, b) => b.points - a.points || b.wins - a.wins);

  return (
    <div className="card p-4 sm:p-5">
      <h3 className="flex items-center gap-2 text-base font-bold">
        <Trophy className="h-5 w-5 text-amber-500" /> Weekend Academic Cup
        {window_.active && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-extrabold text-emerald-800">LIVE NOW</span>}
      </h3>
      <p className="mt-1 text-sm leading-relaxed text-ink-500">
        {window_.active
          ? "The cup is live until Sunday night — every Arena win and point you earn this weekend counts toward your school's total."
          : `The next cup starts Friday${window_.daysUntilNext === 1 ? " (tomorrow)" : ` in ${window_.daysUntilNext} days`} — wins and points from Friday to Sunday count toward your school's total.`}
      </p>
      {loading ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-ink-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading the school leaderboard…</p>
      ) : tableMissing ? (
        <p className="mt-3 text-sm text-ink-500">The leaderboard table isn't set up yet — cup points will show once it's ready.</p>
      ) : ranked.length === 0 ? (
        <p className="mt-3 text-sm text-ink-500">No schools are registered yet — the first school to register starts the board at zero.</p>
      ) : (
        <ol className="mt-3 space-y-1.5">
          {ranked.map(({ school, points, wins: w }, i) => (
            <li
              key={school.id}
              className={`flex items-center gap-3 rounded-xl border px-3 py-2 text-sm ${mySchoolId === school.id ? "border-brand-300 bg-brand-50/60 font-bold" : "border-ink-100"}`}
            >
              <span className="w-6 text-center font-extrabold text-ink-400">{i + 1}</span>
              {i === 0 && points > 0 && <Crown className="h-4 w-4 shrink-0 text-amber-500" />}
              <span className="min-w-0 flex-1 truncate">
                {school.name}
                {mySchoolId === school.id && <span className="ml-2 rounded-full bg-brand-100 px-2 py-0.5 text-xs font-bold text-brand-700">Your school</span>}
              </span>
              <span className="text-ink-500">{w} win{w === 1 ? "" : "s"}</span>
              <span className="w-20 text-right font-extrabold">{points.toLocaleString()} pts</span>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-2 text-xs text-ink-400">
        Schools with no cup points yet show 0 — points only count from real games finished while signed in with a school email.
      </p>
    </div>
  );
}

/**
 * Class Tournament Bracket (Batch 4, B3) — single elimination for
 * 8–32 players. Type the players in, generate the bracket, then tap
 * a winner to advance them. Nothing is decided for you: every round
 * waits for a real result.
 */
export function TournamentBracket() {
  const [namesInput, setNamesInput] = useState("");
  const [bracket, setBracket] = useState<Bracket | null>(null);
  const [error, setError] = useState<string | null>(null);

  function generate() {
    const names = namesInput.split("\n").map((n) => n.trim()).filter(Boolean);
    try {
      setBracket(buildBracket(names.map((name, i) => ({ id: `player-${i + 1}`, name }))));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not build the bracket.");
    }
  }

  const pending = bracket ? pendingMatches(bracket) : [];
  const champion = bracket?.championId
    ? bracket.matches.flatMap((m) => [m.player1, m.player2]).find((p) => p?.id === bracket.championId)
    : null;

  return (
    <div className="card p-4 sm:p-5">
      <h3 className="flex items-center gap-2 text-base font-bold">
        <Swords className="h-5 w-5 text-brand-600" /> Class Tournament Bracket
      </h3>
      <p className="mt-1 text-sm leading-relaxed text-ink-500">
        Single elimination for 8–32 players. Top seeds get byes when the field isn&apos;t a power of two. Tap a winner to advance them — the bracket never invents a result.
      </p>
      {!bracket && (
        <div className="mt-3 space-y-2">
          <textarea
            value={namesInput}
            onChange={(e) => setNamesInput(e.target.value)}
            rows={6}
            placeholder={"One player per line — e.g.\nMaya\nLeo\nPriya\nSam\n… (8–32 players)"}
            className="w-full rounded-xl border border-ink-200 px-3 py-2 text-sm"
          />
          <button type="button" onClick={generate} className="btn-primary btn-sm">Generate bracket</button>
          {error && <p className="text-sm font-medium text-red-600">{error}</p>}
        </div>
      )}
      {bracket && (
        <div className="mt-3 space-y-4">
          {champion ? (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-bold ring-1 ring-inset ring-amber-200">
              🏆 Champion: {champion.name}
            </p>
          ) : (
            <p className="text-sm font-semibold text-ink-600">
              {pending.length} match{pending.length === 1 ? "" : "es"} waiting for a result.
            </p>
          )}
          {Array.from({ length: bracket.rounds }, (_, r) => r + 1).map((round) => {
            const matches = bracket.matches.filter((m) => m.round === round);
            if (matches.every((m) => !m.player1 && !m.player2)) return null;
            return (
              <div key={round}>
                <p className="text-xs font-bold uppercase tracking-wide text-ink-500">
                  {round === bracket.rounds ? "Final" : round === bracket.rounds - 1 ? "Semi-final" : `Round ${round}`}
                </p>
                <ul className="mt-1.5 space-y-2">
                  {matches.map((m) => (
                    <li key={m.id} className="rounded-xl border border-ink-200 px-3 py-2 text-sm">
                      {m.bye ? (
                        <p><span className="font-bold">{m.player1?.name ?? m.player2?.name}</span> — bye to the next round</p>
                      ) : !m.player1 || !m.player2 ? (
                        <p className="text-ink-400">Waiting for the previous round…</p>
                      ) : m.winnerId ? (
                        <p>
                          <span className={m.player1.id === m.winnerId ? "font-bold text-emerald-700" : "line-through text-ink-400"}>{m.player1.name}</span>
                          {" vs "}
                          <span className={m.player2.id === m.winnerId ? "font-bold text-emerald-700" : "line-through text-ink-400"}>{m.player2.name}</span>
                          {" — winner: "}
                          <span className="font-bold">{m.player1.id === m.winnerId ? m.player1.name : m.player2.name}</span>
                        </p>
                      ) : (
                        <p className="flex flex-wrap items-center gap-2">
                          <span>Who wins?</span>
                          <button type="button" onClick={() => setBracket((b) => b ? advanceWinner(b, m.id, m.player1!.id) : b)} className="btn-secondary btn-sm">{m.player1.name}</button>
                          <span>vs</span>
                          <button type="button" onClick={() => setBracket((b) => b ? advanceWinner(b, m.id, m.player2!.id) : b)} className="btn-secondary btn-sm">{m.player2.name}</button>
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          <button type="button" onClick={() => { setBracket(null); setNamesInput(""); }} className="btn-secondary btn-sm">Start a new tournament</button>
        </div>
      )}
    </div>
  );
}
