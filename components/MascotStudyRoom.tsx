"use client";

import { useEffect, useState } from "react";
import { Check, EyeOff, Lock, Pause, Sparkles, Timer } from "lucide-react";
import {
  deriveRoomView,
  snapshotAccessories,
  type BonusEvaluation,
  type PactRef,
  type ParticipantPresence,
} from "@/lib/mascotStudyRoom";

/**
 * Silent Mascot Study Room (Wave 43 Job N) — the virtual desk.
 *
 * Two Study Pact friends who are both running a Pomodoro see each
 * other's mascot (real name + real accessories, from the egg/pet
 * snapshot in presence) sitting at a desk. ZERO chat by design:
 * this component has no input, no buttons, and no message surface
 * of any kind — the only thing shared is presence (mascot + timer
 * state), transported by Job D's realtime channel and validated by
 * lib/mascotStudyRoom.ts `parsePresencePayload`.
 *
 * Contract (integration wave wires this next to FocusTimer):
 *   - `pact` from Job B (accepted, friends-only). Null = solo: the
 *     component renders NOTHING and the solo Pomodoro is unchanged.
 *   - `self` / `friend` presences. The parent owns the self session
 *     state machine (`reduceSelfSession`) and feeds it FocusTimer
 *     transitions; `onSelfVisibility` reports tab hidden/visible so
 *     the parent can latch the bonus-lost rule and re-broadcast
 *     presence. Friend presence arrives via Job D; null until then
 *     (the desk shows the empty seat, honestly "Not here yet").
 *   - `evaluation` once both sessions are done (`evaluatePairBonus`)
 *     — the bonus verdict + plain message. coins are awarded by the
 *     parent through lib/activity.ts under `evaluation.awardKey`;
 *     this component never touches coins.
 *   - `reducedMotion`: defaults to the OS preference; when true (or
 *     the OS asks), no animation runs — status is text + icons only.
 *
 * Leaving the tab is stated plainly before it happens and after:
 * the +25% bonus is lost for both, normal session coins still counts.
 */

export type MascotStudyRoomProps = {
  pact: PactRef | null;
  self: ParticipantPresence;
  friend: ParticipantPresence | null;
  /** Pair bonus verdict once both are done; null before that. */
  evaluation?: BonusEvaluation | null;
  /** Friend's first name for the empty-seat copy (from Job B). */
  friendName?: string;
  /** Called on every tab visibility change while mounted, so the
   *  parent can feed `reduceSelfSession` + re-broadcast presence. */
  onSelfVisibility?: (hidden: boolean) => void;
  /** Force reduced motion on/off; omit to follow the OS setting. */
  reducedMotion?: boolean;
};

function formatRemaining(ms: number | null): string | null {
  if (ms === null) return null;
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function StatusChip({
  label,
  timerState,
  visible,
  stale,
  animate,
}: {
  label: string;
  timerState: ParticipantPresence["timerState"] | null;
  visible: boolean;
  stale: boolean;
  animate: boolean;
}) {
  const lockedIn = timerState === "running" && visible && !stale;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ring-inset ${
        lockedIn
          ? "bg-emerald-50 text-emerald-700 ring-emerald-100"
          : timerState === "done"
            ? "bg-brand-50 text-brand-700 ring-brand-100"
            : "bg-ink-50 text-ink-500 ring-ink-100"
      }`}
    >
      {lockedIn ? (
        <Lock className="h-3 w-3" aria-hidden />
      ) : timerState === "paused" ? (
        <Pause className="h-3 w-3" aria-hidden />
      ) : timerState === "done" ? (
        <Check className="h-3 w-3" aria-hidden />
      ) : timerState === "running" && !visible ? (
        <EyeOff className="h-3 w-3" aria-hidden />
      ) : (
        <Timer className="h-3 w-3" aria-hidden />
      )}
      {lockedIn && (
        <span
          aria-hidden
          className={`h-1.5 w-1.5 rounded-full bg-emerald-500 ${
            animate ? "motion-safe:animate-pulse" : ""
          }`}
        />
      )}
      {label}
    </span>
  );
}

function DeskSeat({
  presence,
  label,
  isSelf,
  emptyName,
  animate,
}: {
  presence: ParticipantPresence | null;
  label: string;
  isSelf: boolean;
  emptyName?: string;
  animate: boolean;
}) {
  if (!presence) {
    return (
      <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5 px-2 py-3 text-center">
        <div
          className="flex h-16 w-16 items-center justify-center rounded-full bg-ink-50 text-3xl opacity-50 ring-2 ring-dashed ring-ink-200"
          role="img"
          aria-label={`Empty seat — waiting for ${emptyName ?? "your pact friend"}`}
        >
          🪑
        </div>
        <p className="max-w-full truncate text-sm font-extrabold text-ink-900">
          {emptyName ?? "Your pact friend"}
        </p>
        <StatusChip
          label={label}
          timerState={null}
          visible={false}
          stale={false}
          animate={animate}
        />
      </div>
    );
  }

  const { mascot } = presence;
  const accessories = snapshotAccessories(mascot);
  const remaining = formatRemaining(presence.remainingMs);
  const stale = label === "Disconnected";
  const lockedIn =
    presence.timerState === "running" && presence.visible && !stale;
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5 px-2 py-3 text-center">
      <div
        className={`relative flex h-16 w-16 items-center justify-center rounded-full bg-brand-50 text-4xl ring-2 ring-brand-100 ${
          mascot.dead || stale ? "opacity-60 grayscale" : ""
        } ${lockedIn && animate ? "motion-safe:animate-[brainstorm-bounce_2.4s_ease-in-out_infinite]" : ""}`}
        role="img"
        aria-label={
          mascot.dead
            ? `${presence.displayName}'s pet ${mascot.name} is resting`
            : `${isSelf ? "Your" : `${presence.displayName}'s`} mascot ${mascot.name}, a ${mascot.tier}`
        }
      >
        {mascot.dead ? "💀" : mascot.emoji}
        {accessories.length > 0 && !mascot.dead && (
          <span
            className="absolute -right-2 -top-2 flex gap-0.5 text-base"
            aria-hidden
          >
            {accessories.slice(0, 3).map((a) => (
              <span key={a.id} title={a.name}>
                {a.emoji}
              </span>
            ))}
          </span>
        )}
      </div>
      <p className="max-w-full truncate text-sm font-extrabold text-ink-900">
        {mascot.name}
        <span className="ml-1.5 text-xs font-bold text-ink-400">
          {isSelf ? "You" : presence.displayName}
        </span>
      </p>
      {accessories.length > 0 && (
        <p className="max-w-full truncate text-[11px] font-medium text-ink-400">
          {accessories.map((a) => a.name).join(" · ")}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <StatusChip
          label={label}
          timerState={presence.timerState}
          visible={presence.visible}
          stale={stale}
          animate={animate}
        />
        {remaining !== null &&
          (presence.timerState === "running" ||
            presence.timerState === "paused") && (
            <span className="text-[11px] font-bold tabular-nums text-ink-400">
              {remaining} left
            </span>
          )}
      </div>
    </div>
  );
}

export default function MascotStudyRoom({
  pact,
  self,
  friend,
  evaluation = null,
  friendName,
  onSelfVisibility,
  reducedMotion,
}: MascotStudyRoomProps) {
  const [osReducedMotion, setOsReducedMotion] = useState(false);
  // Re-render once a second so remaining time + staleness stay honest
  // even when no new presence arrives.
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setOsReducedMotion(query.matches);
    const onChange = (e: MediaQueryListEvent) => setOsReducedMotion(e.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!onSelfVisibility) return;
    const onVisibility = () => onSelfVisibility(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () =>
      document.removeEventListener("visibilitychange", onVisibility);
  }, [onSelfVisibility]);

  const animate = !(reducedMotion ?? osReducedMotion);
  const view = deriveRoomView({ pact, self, friend, evaluation, now });

  // Solo: no pact, no room. The solo Pomodoro is exactly as before.
  if (view.phase === "solo") return null;

  const earned = view.bonusStatus === "earned";
  const lost = view.bonusStatus === "lost" || view.bonusStatus === "not-earned";

  return (
    <section
      className="card p-4 sm:p-5"
      aria-label="Silent Mascot Study Room"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-extrabold tracking-tight text-ink-900">
          Silent Mascot Study Room
        </p>
        <span className="chip">
          {earned ? (
            <>
              <Sparkles className="h-3.5 w-3.5" aria-hidden /> +25% bonus
              earned
            </>
          ) : view.bonusStatus === "alive" ? (
            <>
              <Lock className="h-3.5 w-3.5" aria-hidden /> +25% bonus alive
            </>
          ) : lost ? (
            "Bonus lost — normal coins still counts"
          ) : (
            "+25% coins together"
          )}
        </span>
      </div>

      {/* The desk: two seats, one shared surface, no chat anywhere. */}
      <div className="mt-3 overflow-hidden rounded-2xl bg-gradient-to-b from-brand-50/70 to-transparent ring-1 ring-inset ring-brand-100">
        <div className="flex items-stretch">
          <DeskSeat
            presence={self}
            label={view.selfLabel}
            isSelf
            animate={animate}
          />
          <div className="w-px shrink-0 bg-brand-100" aria-hidden />
          <DeskSeat
            presence={friend}
            label={view.friendLabel}
            isSelf={false}
            emptyName={friendName}
            animate={animate}
          />
        </div>
        <div
          className="h-2.5 bg-gradient-to-r from-amber-200 via-amber-300 to-amber-200"
          aria-hidden
        />
      </div>

      <div aria-live="polite">
        <p className="mt-3 text-sm font-bold text-ink-900">{view.headline}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-ink-500">
          {view.detail}
        </p>
      </div>
      <p className="mt-2 text-[11px] font-medium text-ink-400">
        Silent by design — no chat, just your mascots studying side by side.
      </p>
    </section>
  );
}
