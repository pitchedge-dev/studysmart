"use client";
import { useRef, useState } from "react";
import { gradeShortAnswer } from "@/lib/gradeAnswerClient";
/** Open-ended free-response answer: textarea + Equivalent-Answer/Rubric grading. No options ever. */
export default function OpenEndedAnswer({ question, correctAnswer, explanation, initialText, initialCorrect, onGraded, hideFeedback }: {
  question: string; correctAnswer: string; explanation?: string;
  initialText?: string; initialCorrect?: boolean;
  onGraded?: (text: string, correct: boolean) => void; hideFeedback?: boolean;
}) {
  const [draft, setDraft] = useState(initialText ?? "");
  const [result, setResult] = useState<{ text: string; correct: boolean } | null>(
    initialText ? { text: initialText, correct: initialCorrect ?? initialText.trim() === correctAnswer.trim() } : null);
  const [grading, setGrading] = useState(false);
  const busy = useRef(false);
  async function submit() {
    const text = draft.trim();
    if (!text || result || busy.current) return;
    busy.current = true; setGrading(true);
    try {
      const r = await gradeShortAnswer(text, correctAnswer, question);
      setResult({ text, correct: r.correct });
      onGraded?.(text, r.correct);
    } finally { busy.current = false; setGrading(false); }
  }
  return (
    <div className="mt-3">
      <textarea value={result ? result.text : draft} onChange={(e) => setDraft(e.target.value)}
        disabled={!!result || grading} rows={4}
        placeholder="Show your work — compute, derive, or explain the causal chain in your own words…"
        aria-label="Your open-ended answer" className="input min-h-24 w-full disabled:bg-ink-50" />
      {!result && (
        <button type="button" onClick={() => void submit()} disabled={grading || !draft.trim()} className="btn-primary mt-2">
          {grading ? "Checking against rubric…" : "Check answer"}
        </button>
      )}
      {result && !hideFeedback && (
        <div className={`mt-3 ${result.correct ? "feedback-correct" : "feedback-wrong"}`}>
          <p className="font-semibold">{result.correct ? "Correct!" : `Not quite — model answer: ${correctAnswer}`}</p>
          {explanation && <p className="mt-1"><strong>Step-by-step rubric:</strong> {explanation}</p>}
        </div>
      )}
    </div>
  );
}
