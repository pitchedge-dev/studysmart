"use client";

/**
 * Wave 108 home cards — Aarav's picks:
 *  3. Streak freeze EARNED by studying (1 per 5 study days, bank
 *     cap 2), claimed into the real shield bank the protected-streak
 *     walk spends. Progress shown clearly so the streak never
 *     feels fragile.
 *  4. Weak-spot of the day — one real missed concept (guide_errors),
 *     one tap to practice it. Nothing invented: no misses, no card.
 */
import { useEffect, useState } from "react";
import { Shield, Target } from "lucide-react";
import {
  claimableFreezes,
  freezeProgress,
  weakSpotOfDay,
  FREEZE_BANK_CAP,
  FREEZE_EARN_EVERY_STUDY_DAYS,
  type WeakSpotRecord,
} from "@/lib/wave108Ideas";
import { listAllGuideErrors } from "@/lib/supabase";

const CLAIMED_KEY = "studysmart-earned-freezes-claimed:v1";

function claimedFor(userId: string | null): number {
  try {
    const raw = window.localStorage.getItem(`${CLAIMED_KEY}:${userId ?? "guest"}`);
    return Math.max(0, parseInt(raw ?? "0", 10) || 0);
  } catch {
    return 0;
  }
}

export function EarnedFreezeCard({
  userId,
  studyDays,
  shieldsOwned,
  onClaim,
}: {
  userId: string | null;
  studyDays: number;
  shieldsOwned: number;
  /** Grant one shield into the real bank; returns true on success. */
  onClaim: () => boolean;
}) {
  const [claimed, setClaimed] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => setClaimed(claimedFor(userId)), [userId]);

  const prog = freezeProgress(studyDays);
  const claimable = claimableFreezes({ studyDays, alreadyClaimed: claimed, shieldsOwned });

  function claim() {
    if (claimable <= 0) return;
    if (!onClaim()) {
      setNote("Sign in and hatch your pet first — freezes bank with your pet.");
      return;
    }
    const next = claimed + 1;
    setClaimed(next);
    try {
      window.localStorage.setItem(`${CLAIMED_KEY}:${userId ?? "guest"}`, String(next));
    } catch {
      /* storage unavailable — shield still granted this session */
    }
    setNote("Freeze banked. Miss a day and your streak survives.");
  }

  return (
    <div className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-bold tracking-tight text-ink-900">
            <Shield className="h-4 w-4 text-brand-600" /> Streak freeze — earned by studying
          </p>
          <p className="mt-1 text-xs font-medium text-ink-500">
            {shieldsOwned} banked (max {FREEZE_BANK_CAP}) · {studyDays} study day
            {studyDays === 1 ? "" : "s"} · 1 freeze every {FREEZE_EARN_EVERY_STUDY_DAYS} study days
            {claimable > 0
              ? ` · ${claimable} ready to claim`
              : shieldsOwned >= FREEZE_BANK_CAP
                ? " · bank full"
                : ` · next in ${prog.daysToNext} study day${prog.daysToNext === 1 ? "" : "s"}`}
          </p>
          <div
            className="mt-2 h-2 w-56 max-w-full overflow-hidden rounded-full bg-ink-100"
            role="progressbar"
            aria-valuenow={Math.round(prog.progress * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progress to next earned streak freeze"
          >
            <div
              className="h-full rounded-full bg-brand-500 transition-all"
              style={{ width: `${Math.round(prog.progress * 100)}%` }}
            />
          </div>
          {note && <p className="mt-2 text-xs font-semibold text-brand-700">{note}</p>}
        </div>
        <button
          type="button"
          onClick={claim}
          disabled={claimable <= 0}
          className="btn-primary disabled:cursor-not-allowed disabled:opacity-40"
        >
          Claim freeze
        </button>
      </div>
    </div>
  );
}

export function WeakSpotCard({
  userId,
  onPractice,
}: {
  userId: string | null;
  onPractice: (concept: string) => void;
}) {
  const [spot, setSpot] = useState<WeakSpotRecord | null>(null);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    void listAllGuideErrors(userId).then((rows) => {
      if (!live) return;
      const today = new Date().toISOString().slice(0, 10);
      setSpot(weakSpotOfDay(rows as WeakSpotRecord[], today));
    });
    return () => {
      live = false;
    };
  }, [userId]);

  if (!spot) return null;
  return (
    <div className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-bold tracking-tight text-ink-900">
            <Target className="h-4 w-4 text-rose-500" /> Weak-spot of the day
          </p>
          <p className="mt-1 truncate text-base font-bold text-ink-900">{spot.concept_title}</p>
          <p className="text-xs font-medium text-ink-500">
            Missed {spot.misses} time{spot.misses === 1 ? "" : "s"}
            {spot.module_title ? ` · ${spot.module_title}` : ""} — one focused round fixes it.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onPractice(spot.concept_title)}
          className="btn-primary"
        >
          Practice it
        </button>
      </div>
    </div>
  );
}
