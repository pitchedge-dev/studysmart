"use client";

import { useEffect, useRef, useState } from "react";
import { Ear, Loader2, Mic, Volume2 } from "lucide-react";

/**
 * Walk-to-School voice-only oral quiz (Batch 3, item 19).
 *
 * Hands-free: the question is spoken aloud, the student answers by
 * voice, and the app listens and checks the answer. Voice in/out use
 * the browser's Web Speech API (SpeechRecognition + speechSynthesis)
 * — labelled honestly in the UI. When the browser has no speech
 * recognition (Firefox, some Chromebooks), the mode says so and
 * falls back to tap-to-answer buttons, so the quiz still works.
 * Answers are checked by whether the spoken reply contains the
 * correct answer's key words — the check is shown, never hidden.
 */
export type WalkQuestion = { question: string; correctAnswer: string };

type SpeechRecognitionCtor = new () => {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition as SpeechRecognitionCtor | undefined) ??
    (w.webkitSpeechRecognition as SpeechRecognitionCtor | undefined) ??
    null;
}

function keyWords(answer: string): string[] {
  return answer
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2);
}

export default function WalkQuiz({ questions }: { questions: WalkQuestion[] }) {
  const [index, setIndex] = useState(0);
  const [running, setRunning] = useState(false);
  const [heard, setHeard] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [result, setResult] = useState<"correct" | "wrong" | null>(null);
  const [score, setScore] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [supported] = useState(() => getRecognitionCtor() !== null);
  const recogRef = useRef<InstanceType<SpeechRecognitionCtor> | null>(null);

  useEffect(() => {
    return () => {
      try {
        recogRef.current?.stop();
      } catch {
        // Already stopped.
      }
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, []);

  function speak(text: string) {
    if (!("speechSynthesis" in window)) {
      setNote("This browser has no speech synthesis, so questions are shown as text instead.");
      return;
    }
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }

  function listen() {
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      setNote("Voice listening isn't available in this browser — use the tap buttons below instead.");
      return;
    }
    try {
      recogRef.current?.stop();
    } catch {
      // Ignore.
    }
    const recog = new Ctor();
    recogRef.current = recog;
    recog.lang = "en-US";
    recog.interimResults = false;
    recog.maxAlternatives = 1;
    setListening(true);
    recog.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript ?? "";
      setHeard(transcript);
      setListening(false);
      checkAnswer(transcript);
    };
    recog.onerror = (e) => {
      setListening(false);
      setNote(`Couldn't hear that (${e.error ?? "microphone error"}) — try again, or tap an answer below.`);
    };
    recog.onend = () => setListening(false);
    try {
      recog.start();
    } catch {
      setListening(false);
      setNote("Couldn't start listening — check the microphone permission.");
    }
  }

  function checkAnswer(spoken: string) {
    const q = questions[index];
    if (!q) return;
    const said = spoken.toLowerCase();
    const words = keyWords(q.correctAnswer);
    const hits = words.filter((w) => said.includes(w)).length;
    const correct = words.length > 0 && hits / words.length >= 0.5;
    setResult(correct ? "correct" : "wrong");
    if (correct) setScore((s) => s + 1);
    speak(correct ? "Correct! Well done." : `Not quite — the answer is ${q.correctAnswer}.`);
  }

  function askCurrent() {
    const q = questions[index];
    if (!q) return;
    setHeard(null);
    setResult(null);
    speak(`Question ${index + 1}. ${q.question}`);
  }

  function next() {
    if (index + 1 >= questions.length) {
      setRunning(false);
      return;
    }
    setIndex(index + 1);
    setHeard(null);
    setResult(null);
    window.setTimeout(() => {
      const q = questions[index + 1];
      if (q) speak(`Question ${index + 2}. ${q.question}`);
    }, 300);
  }

  if (questions.length === 0) {
    return (
      <div className="card p-4 text-sm font-medium text-ink-500">
        Walk-to-School Quiz needs questions from your guide — generate a guide first.
      </div>
    );
  }

  const q = questions[Math.min(index, questions.length - 1)];

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <Ear className="h-5 w-5 text-brand-600" /> Walk-to-School Oral Quiz
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Hands-free, voice in and out (Web Speech API). The question is spoken, you answer out loud. Score so far:{" "}
        {score} correct.
      </p>
      {!supported && (
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
          Voice listening isn't available in this browser — the quiz still works with the tap buttons below.
        </p>
      )}
      {note && <p className="mt-2 text-xs font-medium text-ink-500">{note}</p>}
      {!running ? (
        <button
          type="button"
          onClick={() => {
            setRunning(true);
            setIndex(0);
            setScore(0);
            window.setTimeout(askCurrent, 200);
          }}
          className="btn-primary mt-4"
        >
          <Volume2 className="h-4 w-4" /> Start voice quiz ({questions.length} questions)
        </button>
      ) : (
        <div className="mt-4">
          <p className="text-lg font-extrabold leading-snug text-ink-900">
            Question {index + 1} of {questions.length}: {q.question}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={askCurrent} className="btn-secondary text-xs">
              <Volume2 className="h-4 w-4" /> Hear it again
            </button>
            <button type="button" onClick={listen} disabled={listening} className="btn-primary text-xs">
              <Mic className="h-4 w-4" /> {listening ? "Listening…" : "Answer by voice"}
            </button>
          </div>
          {listening && (
            <p className="mt-2 flex items-center gap-2 text-sm font-bold text-red-600">
              <Loader2 className="h-4 w-4 animate-spin" /> Listening — speak your answer…
            </p>
          )}
          {heard !== null && (
            <p className="mt-2 text-sm font-medium text-ink-600">
              Heard: “{heard}” — {result === "correct" ? "✅ Correct!" : result === "wrong" ? `❌ Not quite — the answer is: ${q.correctAnswer}` : ""}
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => checkAnswer(q.correctAnswer)} className="btn-secondary text-xs">
              I know it (tap)
            </button>
            <button type="button" onClick={() => checkAnswer("definitely not the answer")} className="btn-secondary text-xs">
              I don't know it (tap)
            </button>
            {result !== null && (
              <button type="button" onClick={next} className="btn-primary text-xs">
                {index + 1 >= questions.length ? "Finish" : "Next question"}
              </button>
            )}
          </div>
        </div>
      )}
      {!running && score > 0 && (
        <p className="mt-3 text-sm font-bold text-emerald-700">
          Last round: {score} correct out of {questions.length}.
        </p>
      )}
    </div>
  );
}
