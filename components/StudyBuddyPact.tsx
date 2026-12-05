"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Users } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import { syncMyMetricsToSupabase } from "@/lib/schoolSupabase";
import {
  fetchStudyBuddyPact,
  normalizePactCode,
  partnerEntry,
  upsertStudyBuddyPact,
} from "@/lib/studyGroups";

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
 * Server sync (Dec 5, migration 0025): the pact code maps to one
 * shared study_buddy_pacts row; each device upserts its own member
 * entry, so your partner's check-ins appear here without them having
 * to tell you. When the server is unavailable — signed out, offline,
 * or the migration not applied yet — the pact keeps working
 * local-only and says so; the manual "Partner did it" confirmation
 * still works either way, because a sync can never prove what your
 * partner did on their own device.
 */
export default function StudyBuddyPact() {
  const [pact, setPact] = useState<Pact | null>(null);
  const [partnerName, setPartnerName] = useState("");
  const [goalKind, setGoalKind] = useState<"flashcards" | "pomodoro">("flashcards");
  const [goalCount, setGoalCount] = useState(15);
  const [codeInput, setCodeInput] = useState("");
  const [copied, setCopied] = useState(false);
  const [myName, setMyName] = useState("Me");
  const [userId, setUserId] = useState<string | null>(null);
  const [syncNote, setSyncNote] = useState<string | null>(null);

  useEffect(() => {
    const local = loadPact();
    setPact(local);
    (async () => {
      const sb = getSupabase();
      if (!sb) return;
      const { data } = await sb.auth.getSession();
      const user = data.session?.user ?? null;
      if (!user) return;
      const name =
        ((user.user_metadata?.display_name as string | undefined) ||
          user.email?.split("@")[0] ||
          "Me").trim() || "Me";
      setMyName(name);
      setUserId(user.id);
      // Best-effort: sync this device's measured scores (Music /100,
      // Pomodoro minutes) so the teacher tracker can read them.
      void syncMyMetricsToSupabase(user.id, data.session?.access_token ?? null);
      // Pull the partner's check-ins from the shared pact row, if any.
      if (local) {
        const row = await fetchStudyBuddyPact(local.code);
        if (row) {
          const mine = row.members.find(
            (m) => m.name.trim().toLowerCase() === name.toLowerCase()
          );
          const partner = partnerEntry(row.members, name);
          const next: Pact = {
            ...local,
            doneDates: Array.from(
              new Set([...local.doneDates, ...(mine?.doneDates ?? [])])
            ).sort(),
            partnerDoneDates: Array.from(
              new Set([...local.partnerDoneDates, ...(partner?.doneDates ?? [])])
            ).sort(),
          };
          save(next);
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Push my check-ins to the shared row (best-effort, never throws). */
  async function pushMyProgress(next: Pact) {
    if (!userId) return;
    const merged = await upsertStudyBuddyPact(
      {
        pact_code: next.code,
        goal: next.goal,
        goal_kind: next.goalKind,
        goal_count: next.goalCount,
        members: [],
      },
      myName,
      next.doneDates,
      userId
    );
    setSyncNote(
      merged === null
        ? "Saved on this device only — server sync is unavailable right now (signed out, offline, or migration 0025 not applied yet). Your partner can still confirm manually below."
        : null
    );
  }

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
    const next: Pact = {
      partnerName: partnerName.trim(),
      goal: `${goalCount} ${goalKind === "flashcards" ? "flashcards" : goalKind === "pomodoro" ? "Pomodoro session" : ""}${goalCount > 1 && goalKind === "pomodoro" ? "s" : ""}`,
      goalKind,
      goalCount,
      code: codeInput.trim() ? normalizePactCode(codeInput) : randomCode(),
      doneDates: [],
      partnerDoneDates: [],
    };
    save(next);
    // Joining an existing code merges into the shared row; a fresh
    // code creates it. Either way the pact works local-only if the
    // server is unavailable.
    void pushMyProgress(next);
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
                const next = { ...pact, doneDates: [...pact.doneDates, today] };
                save(next);
                void pushMyProgress(next);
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
            {partnerDidIt && iDidIt ? " · Both of you did it today — pact complete! 🎉" : " · When your partner finishes, their check-in appears here automatically if they are synced — or tap their button above to mark it (they confirm it to you directly)."}
          </p>
          {syncNote && <p className="text-xs font-medium text-amber-700">{syncNote}</p>}
          <button type="button" onClick={() => save(null)} className="text-xs font-bold text-red-600">End this pact</button>
        </div>
      )}
    </div>
  );
}
