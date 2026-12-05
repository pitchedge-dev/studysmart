"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Users } from "lucide-react";

const STORAGE_KEY = "studysmart:study-buddy-pact:v1";

type Pact = {
  partnerName: string;
  /** e.g. "15 flashcards" or "1 Pomodoro" */
  goal: string;
  goalKind: "flashcards" | "pomodoro";
  goalCount: number;
  /** Shared code — both friends use the same code so they know they are in the same pact. */
  code: string;
  /** Dates (YYYY-MM-DD) the student completed their own goal. */
  doneDates: string[];
  /** Dates the partner told this device they completed theirs. */
  partnerDoneDates: string[];
};

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function loadPact(): Pact | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Pact;
  } catch {
    return null;
  }
}

function randomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

/**
 * Study Buddy Daily Check-In Pact (Batch 4, B1) — two friends pair
 * up, set a daily goal (e.g. 15 flashcards or 1 Pomodoro), and check
 * in when it is done.
 *
 * Honest scope: the pact lives in this browser. Your own completion
 * and streak are tracked for real. Your partner's completion can only
 * be seen here when they confirm it — either they mark it done on
 * this device, or you tap "Partner did it" after they tell you.
 * There is no server sync yet, so this widget never claims to know
 * what your partner did on their own device.
 */
export default function StudyBuddyPact() {
  const [pact, setPact] = useState<Pact | null>(null);
  const [partnerName, setPartnerName] = useState("");
  const [goalKind, setGoalKind] = useState<"flashcards" | "pomodoro">("flashcards");
  const [goalCount, setGoalCount] = useState(15);
  const [codeInput, setCodeInput] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => { setPact(loadPact()); }, []);

  function save(next: Pact | null) {
    setPact(next);
    try {
      if (next) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Storage unavailable — the pact just won't persist.
    }
  }

  const today = todayKey();
  const iDidIt = pact?.doneDates.includes(today) ?? false;
  const partnerDidIt = pact?.partnerDoneDates.includes(today) ?? false;
  const streak = (() => {
    if (!pact) return 0;
    let n = 0;
    const d = new Date();
    for (;;) {
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      if (pact.doneDates.includes(key)) { n += 1; d.setDate(d.getDate() - 1); }
      else break;
    }
    return n;
  })();

  function createPact() {
    if (!partnerName.trim()) return;
    save({
      partnerName: partnerName.trim(),
      goal: `${goalCount} ${goalKind === "flashcards" ? "flashcards" : goalKind === "pomodoro" ? "Pomodoro session" : ""}${goalCount > 1 && goalKind === "pomodoro" ? "s" : ""}`,
      goalKind,
      goalCount,
      code: codeInput.trim() ? codeInput.trim().toUpperCase() : randomCode(),
      doneDates: [],
      partnerDoneDates: [],
    });
  }

  return (
    <div className="card p-5">
      <h3 className="flex items-center gap-2 text-base font-bold">
        <Users className="h-5 w-5 text-brand-600" /> Study Buddy Pact
      </h3>
      {!pact ? (
        <div className="mt-3 space-y-3 text-sm">
          <p className="leading-relaxed text-ink-500">
            Pair up with a friend, set one daily goal, and check in when it&apos;s done. You both use the same pact code so you know you&apos;re in the same pact.
          </p>
          <input
            value={partnerName}
            onChange={(e) => setPartnerName(e.target.value)}
            placeholder="Your study buddy's name"
            className="w-full rounded-xl border border-ink-200 px-3 py-2 text-sm"
          />
          <div className="flex flex-wrap gap-2">
            <select value={goalKind} onChange={(e) => setGoalKind(e.target.value as "flashcards" | "pomodoro")} className="rounded-xl border border-ink-200 px-2 py-2 text-sm" aria-label="Daily goal type">
              <option value="flashcards">Flashcards</option>
              <option value="pomodoro">Pomodoro sessions</option>
            </select>
            <input
              value={goalCount}
              onChange={(e) => setGoalCount(Math.max(1, Math.min(200, Number(e.target.value) || 1)))}
              type="number" min={1} max={200}
              className="w-20 rounded-xl border border-ink-200 px-2 py-2 text-sm"
              aria-label="Daily goal count"
            />
            <span className="self-center text-ink-500">per day</span>
          </div>
          <input
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
            placeholder="Pact code (optional — leave blank for a new one)"
            className="w-full rounded-xl border border-ink-200 px-3 py-2 text-sm"
          />
          <button type="button" onClick={createPact} disabled={!partnerName.trim()} className="btn-primary btn-sm">
            Start the pact
          </button>
        </div>
      ) : (
        <div className="mt-3 space-y-3 text-sm">
          <p className="leading-relaxed">
            <span className="font-bold">{pact.partnerName}</span> and you · daily goal: <span className="font-bold">{pact.goal}</span>
          </p>
          <p className="flex items-center gap-2 text-ink-500">
            Pact code <span className="rounded-lg bg-ink-100 px-2 py-0.5 font-mono font-bold text-ink-800">{pact.code}</span>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs font-bold text-brand-700"
              onClick={async () => {
                try { await navigator.clipboard.writeText(`Join my StudySMART study pact! Pact code: ${pact.code}. Daily goal: ${pact.goal}.`); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { /* clipboard unavailable */ }
              }}
            >
              <Copy className="h-3.5 w-3.5" /> {copied ? "Copied!" : "Copy invite"}
            </button>
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                if (iDidIt) return;
                save({ ...pact, doneDates: [...pact.doneDates, today] });
              }}
              disabled={iDidIt}
              className={iDidIt ? "btn-secondary btn-sm opacity-60" : "btn-primary btn-sm"}
            >
              <Check className="h-4 w-4" /> {iDidIt ? "You did it today ✓" : "I did my goal today"}
            </button>
            <button
              type="button"
              onClick={() => {
                if (partnerDidIt) return;
                save({ ...pact, partnerDoneDates: [...pact.partnerDoneDates, today] });
              }}
              disabled={partnerDidIt}
              className="btn-secondary btn-sm"
            >
              {partnerDidIt ? `${pact.partnerName} did it today ✓` : `${pact.partnerName} did it today`}
            </button>
          </div>
          <p className="text-ink-500">
            Your streak: <span className="font-bold text-ink-800">{streak} day{streak === 1 ? "" : "s"}</span>
            {partnerDidIt && iDidIt ? " · Both of you did it today — pact complete! 🎉" : " · When your partner finishes, tap their button above to mark it (they confirm it to you directly — this widget can't see their device)."}
          </p>
          <button type="button" onClick={() => save(null)} className="text-xs font-bold text-red-600">End this pact</button>
        </div>
      )}
    </div>
  );
}
