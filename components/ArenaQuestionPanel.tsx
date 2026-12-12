"use client";

import { CheckCircle2, Sparkles, XCircle } from "lucide-react";
import {
  isPowerUpTile,
  powerUpTileKind,
  type ArenaPowerUpKind,
} from "@/lib/arenaConcepts";
import { sameAnswer } from "@/lib/arenaQuestions";
import type { ArenaRealmQuestion } from "./ArenaRealm";
import MathText from "./MathText";

/**
 * The question panel the Arena realms share (Wave 17, Job 4).
 *
 * Extracted verbatim from ArenaRealm so the 2D realm and the 3D
 * world ask the SAME questions the SAME way — one question at a
 * time, in order, with the same options, timer-out handling,
 * explanations, points feedback, power-up-tile callouts, and
 * Next / Ask AI Tutor actions. The world around the panel is what
 * differs (2D board vs 3D scene); the question engine never does.
 */

const POWER_UP_LABELS: Record<ArenaPowerUpKind, string> = {
  freeze: "Freeze Opponent's Timer 3s",
  fifty: "50/50",
  shield: "Double Points Shield",
};

export default function ArenaQuestionPanel({
  question,
  current,
  total,
  removedOptions,
  selected,
  timedOut,
  lastAward,
  relayActive,
  relayNextName,
  isLastQuestion,
  onPick,
  onNext,
  onAskTutor,
}: {
  question: ArenaRealmQuestion;
  /** Index of the question on screen (0-based). */
  current: number;
  /** The full chosen question count — the game still builds the
   *  exact count the student picked. */
  total: number;
  removedOptions: string[];
  selected: string | null;
  timedOut: boolean;
  lastAward: {
    base: number;
    speed: number;
    combo: number;
    total: number;
  } | null;
  relayActive: boolean;
  relayNextName: string | null;
  isLastQuestion: boolean;
  onPick: (option: string) => void;
  onNext: () => void;
  onAskTutor: () => void;
}) {
  const currentTile = current + 1;
  return (
    <div>
      <div className="progress-track">
        <div
          className="progress-fill"
          style={{ width: `${((current + 1) / total) * 100}%` }}
        />
      </div>
      <p className="mt-3 text-xs font-bold uppercase tracking-wide text-ink-400">
        Tile {currentTile} of {total}
        {isPowerUpTile(current)
          ? ` — power-up tile! Answer right to earn: ${POWER_UP_LABELS[powerUpTileKind(current) ?? "fifty"]}`
          : ""}
      </p>
      <p className="mt-2 text-base font-bold leading-relaxed text-ink-900">
        <MathText text={question.question} />
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {question.options
          .filter((o) => !removedOptions.includes(o))
          .map((opt) => {
            const isCorrect = sameAnswer(opt, question.correctAnswer);
            const isPicked = opt === selected;
            let cls = "";
            if (selected) {
              if (isCorrect) cls = "option-correct arena-flash";
              else if (isPicked) cls = "option-wrong arena-shake";
              else cls = "option-dimmed";
            }
            return (
              <button
                key={opt}
                type="button"
                onClick={() => onPick(opt)}
                disabled={!!selected}
                className={`option-btn ${cls}`}
              >
                <span>
                  <MathText text={opt} />
                </span>
                {selected && isCorrect && (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" />
                )}
                {selected && isPicked && !isCorrect && (
                  <XCircle className="h-5 w-5 shrink-0 text-red-600" />
                )}
              </button>
            );
          })}
      </div>
      {selected && (
        <div className="feedback-neutral mt-4">
          {timedOut && (
            <p className="font-semibold text-amber-700">
              Time ran out — the correct answer is:{" "}
              <MathText text={question.correctAnswer} />
            </p>
          )}
          <p>
            <strong>Explanation:</strong>{" "}
            <MathText text={question.explanation} />
          </p>
          {timedOut ? (
            <p className="mt-1.5 text-xs font-medium text-ink-400">
              A life is lost — answer faster next time!
            </p>
          ) : sameAnswer(selected, question.correctAnswer) && lastAward ? (
            <p className="mt-1.5 text-xs font-medium text-ink-400">
              +{lastAward.base} base
              {lastAward.speed > 0
                ? ` · +${lastAward.speed} speed bonus`
                : ""}
              {lastAward.combo > 0
                ? ` · +${lastAward.combo} streak bonus`
                : ""}{" "}
              = +{lastAward.total} points — your token moves a tile!
              {isPowerUpTile(current)
                ? ` Power-up tile — you earned: ${POWER_UP_LABELS[powerUpTileKind(current) ?? "fifty"]}.`
                : ""}
              {relayActive ? " Those points go to the team score." : ""}
            </p>
          ) : (
            <p className="mt-1.5 text-xs font-medium text-ink-400">
              Not quite — the correct answer is highlighted above. Your
              token stays put, and a life is lost.
            </p>
          )}
          {relayActive && relayNextName && !isLastQuestion && (
            <p className="mt-1.5 text-xs font-bold text-emerald-700">
              Next up: {relayNextName} — pass the device to them.
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={onNext} className="btn-primary">
              {isLastQuestion
                ? relayActive
                  ? "See team results"
                  : "See Results"
                : relayActive && relayNextName
                  ? `Next — ${relayNextName}'s turn`
                  : "Next Question"}
            </button>
            {selected !== "__timeout__" &&
              !sameAnswer(selected, question.correctAnswer) && (
                <button
                  type="button"
                  onClick={onAskTutor}
                  className="btn-secondary"
                >
                  <Sparkles className="h-4 w-4 text-brand-600" /> Ask AI Tutor
                </button>
              )}
          </div>
        </div>
      )}
    </div>
  );
}
