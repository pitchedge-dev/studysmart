"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Bug,
  Calculator as CalculatorIcon,
  Check,
  ClipboardCheck,
  Languages,
  Lightbulb,
  Loader2,
  Mic,
  PenLine,
  Quote,
  FlaskConical,
  ScrollText,
  Search,
  Sigma,
  Sparkles,
  Wand2,
  XCircle,
} from "lucide-react";
import Calculator from "./Calculator";
import ExplainStepVisually from "./ExplainStepVisually";
import { playNaturalVoice } from "@/lib/naturalVoice";
import { formatCitation, CITATION_STYLES, type CitationSource, type CitationStyle } from "@/lib/citationBuilder";
import { convertUnits, UNIT_TABLE, type UnitCategory } from "@/lib/sightReading";
import { formatNumber, lineOfBestFit } from "@/lib/calculator";
import {
  computeLabGraphLayout,
  LAB_GRAPH_HEIGHT,
  LAB_GRAPH_WIDTH,
  labGraphBarRects,
  labGraphFitEndpoints,
  parseDataTable,
} from "@/lib/labGraph";
import type { AgeTierId } from "@/lib/ageTier";
import { SOURCE_CHECKLIST } from "@/lib/researchHelp";

/** POST to /api/guide-extra and return the parsed JSON. */
async function callExtra(kind: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch("/api/guide-extra", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, ...payload }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : "The generator could not respond.");
  return data as Record<string, unknown>;
}

function useExtraCall(ageTier?: AgeTierId) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run<T>(kind: string, payload: Record<string, unknown>): Promise<T | null> {
    setLoading(true);
    setError(null);
    try {
      return (await callExtra(kind, ageTier ? { ...payload, ageTier } : payload)) as unknown as T;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      return null;
    } finally {
      setLoading(false);
    }
  }
  return { run, loading, error };
}

function ToolShell({ title, blurb, children }: { title: string; blurb: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <h3 className="text-base font-bold">{title}</h3>
      <p className="mt-1 text-sm leading-relaxed text-ink-500">{blurb}</p>
      <div className="mt-3 space-y-3">{children}</div>
    </div>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  if (!error) return null;
  return <p className="text-sm font-medium text-red-600">{error}</p>;
}

function GenerateButton({ loading, disabled, onClick, children }: {
  loading: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} disabled={loading || disabled} className="btn-primary btn-sm">
      {loading ? <><Loader2 className="h-4 w-4 animate-spin" /> Working…</> : children}
    </button>
  );
}


/* ---------------- Wave 116: Research Help ---------------- */
type ResearchResult = {
  sources: Array<{ title: string; url: string }>;
  summary: string | null;
  keyPoints?: string[];
  researchQuestions?: string[];
  outline?: string[];
  message?: string;
};
function ResearchHelpTool({ ageTier }: { ageTier?: AgeTierId }) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<ResearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    if (!question.trim() || loading) return;
    setLoading(true); setError(null);
    try {
      const res = await fetch("/api/research-help", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, ageTier }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : "Research Help could not respond.");
      setResult(data as ResearchResult);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally { setLoading(false); }
  }
  return (
    <ToolShell title="Research Help" blurb="Ask a research question. You get a summary built only from real sources — every fact cited [1], [2]… — plus sharper questions and an outline to write from yourself.">
      <div className="flex gap-2">
        <input value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void run()} placeholder="e.g. Why did the Roman Empire fall?" aria-label="Research question" className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3 py-2 text-sm" />
        <GenerateButton loading={loading} disabled={!question.trim()} onClick={() => void run()}>
          <Search className="h-4 w-4" /> Research it
        </GenerateButton>
      </div>
      <ErrorLine error={error} />
      {result?.message && <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-200">{result.message}</p>}
      {result?.summary && (
        <div className="space-y-3">
          <p className="text-sm leading-relaxed">{result.summary}</p>
          {result.keyPoints && (
            <div>
              <p className="text-sm font-bold">Key points</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed">
                {result.keyPoints.map((k, i) => <li key={i}>{k}</li>)}
              </ul>
            </div>
          )}
          {result.researchQuestions && (
            <div>
              <p className="text-sm font-bold">Sharper questions to research next</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed">
                {result.researchQuestions.map((q, i) => <li key={i}>{q}</li>)}
              </ul>
            </div>
          )}
          {result.outline && (
            <div>
              <p className="text-sm font-bold">Outline to write from</p>
              <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm leading-relaxed">
                {result.outline.map((o, i) => <li key={i}>{o}</li>)}
              </ol>
            </div>
          )}
        </div>
      )}
      {result && result.sources.length > 0 && (
        <div>
          <p className="text-sm font-bold">Sources</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm">
            {result.sources.map((src, i) => (
              <li key={i}>
                <a href={src.url} target="_blank" rel="noreferrer" className="font-semibold text-brand-700 underline decoration-brand-300 underline-offset-2 hover:text-brand-800 dark:text-brand-300">{src.title}</a>
                <span className="text-ink-400"> — Wikipedia</span>
              </li>
            ))}
          </ol>
          <div className="mt-3 rounded-xl bg-ink-50 px-3 py-2 dark:bg-ink-800">
            <p className="text-xs font-bold uppercase tracking-wide text-ink-500">Before you trust a source, check</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm leading-relaxed">
              {SOURCE_CHECKLIST.map((c) => <li key={c}>{c}</li>)}
            </ul>
          </div>
        </div>
      )}
    </ToolShell>
  );
}

/* ---------------- A5: Memory Tricks & Mnemonics ---------------- */
function MnemonicsTool({ studyGuide, ageTier }: { studyGuide?: string; ageTier?: AgeTierId }) {
  const [topic, setTopic] = useState("");
  const [result, setResult] = useState<Array<{ for: string; trick: string }> | null>(null);
  const call = useExtraCall(ageTier);
  return (
    <ToolShell title="Memory Tricks & Mnemonics" blurb="Get a memory trick for a topic — an acronym, rhyme, or vivid image that actually encodes the fact. Every trick comes from your guide, never a canned list.">
      <div className="flex gap-2">
        <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Topic, e.g. the order of the planets" className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3 py-2 text-sm" />
        <GenerateButton loading={call.loading} disabled={!topic.trim()} onClick={async () => {
          const data = await call.run<{ mnemonics: Array<{ for: string; trick: string }> }>("mnemonic", { topic, guideText: studyGuide ?? "" });
          if (data) setResult(data.mnemonics);
        }}>
          <Wand2 className="h-4 w-4" /> Make mnemonics
        </GenerateButton>
      </div>
      <ErrorLine error={call.error} />
      {result && (
        <ul className="space-y-2">
          {result.map((m, i) => (
            <li key={i} className="rounded-xl bg-ink-50 px-3 py-2 text-sm dark:bg-ink-800">
              <span className="font-bold">{m.for}:</span> {m.trick}
            </li>
          ))}
        </ul>
      )}
    </ToolShell>
  );
}

/* ---------------- A6: Citation Builder ---------------- */
function CitationTool() {
  const [style, setStyle] = useState<CitationStyle>("mla");
  const [sources, setSources] = useState<CitationSource[]>([{ title: "", authors: [""], publisher: "", year: "", url: "", accessed: "" }]);
  const [copied, setCopied] = useState(false);
  const bibliography = sources
    .filter((s) => s.title.trim())
    .map((s) => formatCitation({ ...s, authors: (s.authors ?? []).filter((a) => a.trim()) }, style))
    .join("\n");
  return (
    <ToolShell title="Citation Builder" blurb="Build a bibliography in MLA (9th ed.), APA (7th ed.), or Chicago (17th ed.) from sources you actually used. Missing fields are simply left out — nothing is invented to fill a gap.">
      <div className="flex flex-wrap gap-1.5">
        {CITATION_STYLES.map((s) => (
          <button key={s.id} type="button" onClick={() => setStyle(s.id)} className={style === s.id ? "btn-primary btn-sm" : "btn-secondary btn-sm"}>{s.label}</button>
        ))}
      </div>
      {sources.map((src, i) => (
        <div key={i} className="rounded-xl border border-ink-200 p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-ink-500">Source {i + 1}</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <input value={src.title} onChange={(e) => setSources((prev) => prev.map((s, j) => j === i ? { ...s, title: e.target.value } : s))} placeholder="Title (required)" className="rounded-xl border border-ink-200 px-3 py-2 text-sm" />
            <input value={(src.authors ?? [""])[0] ?? ""} onChange={(e) => setSources((prev) => prev.map((s, j) => j === i ? { ...s, authors: [e.target.value] } : s))} placeholder="Author (e.g. Ada Lovelace)" className="rounded-xl border border-ink-200 px-3 py-2 text-sm" />
            <input value={src.publisher ?? ""} onChange={(e) => setSources((prev) => prev.map((s, j) => j === i ? { ...s, publisher: e.target.value } : s))} placeholder="Publisher / website" className="rounded-xl border border-ink-200 px-3 py-2 text-sm" />
            <input value={src.year ?? ""} onChange={(e) => setSources((prev) => prev.map((s, j) => j === i ? { ...s, year: e.target.value } : s))} placeholder="Year" className="rounded-xl border border-ink-200 px-3 py-2 text-sm" />
            <input value={src.url ?? ""} onChange={(e) => setSources((prev) => prev.map((s, j) => j === i ? { ...s, url: e.target.value } : s))} placeholder="URL (only if the source has one)" className="rounded-xl border border-ink-200 px-3 py-2 text-sm" />
            <input value={src.accessed ?? ""} onChange={(e) => setSources((prev) => prev.map((s, j) => j === i ? { ...s, accessed: e.target.value } : s))} placeholder="Date accessed (e.g. 4 Dec. 2026)" className="rounded-xl border border-ink-200 px-3 py-2 text-sm" />
          </div>
          <button type="button" onClick={() => setSources((prev) => prev.filter((_, j) => j !== i))} className="mt-2 text-xs font-bold text-red-600">Remove this source</button>
        </div>
      ))}
      <div className="flex gap-2">
        <button type="button" onClick={() => setSources((prev) => [...prev, { title: "", authors: [""], publisher: "", year: "", url: "", accessed: "" }])} className="btn-secondary btn-sm">+ Add another source</button>
        <button
          type="button"
          className="btn-primary btn-sm"
          disabled={!bibliography}
          onClick={async () => {
            try { await navigator.clipboard.writeText(bibliography); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { /* clipboard unavailable */ }
          }}
        >
          {copied ? "Copied!" : "Copy bibliography"}
        </button>
      </div>
      {bibliography && (
        <div className="whitespace-pre-wrap rounded-xl bg-ink-50 p-3 text-sm leading-relaxed dark:bg-ink-800">{bibliography}</div>
      )}
    </ToolShell>
  );
}

/* ---------------- A7 + A8: Step-by-Step Scratchpad (line-checking) ---------------- */
type LineVerdict = { line: string; verdict: "ok" | "wrong" | "unchecked"; note: string };

function ScratchpadTool({ ageTier }: { ageTier?: AgeTierId }) {
  const [problem, setProblem] = useState("");
  const [working, setWorking] = useState("");
  const [lines, setLines] = useState<LineVerdict[] | null>(null);
  const [correctAnswer, setCorrectAnswer] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function check() {
    const ls = working.split("\n").map((l) => l.trim()).filter(Boolean);
    if (ls.length === 0) { setError("Write your working, one step per line."); return; }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/check-lines", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // ageTier (Wave 10): threaded from HomeworkHelp, which gets
        // the app's effective tier — so the step notes are worded
        // for this student instead of defaulting to Middle.
        body: JSON.stringify({ problem: problem.trim() || undefined, lines: ls, ageTier }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : "Could not check your working.");
      setLines(data.lines as LineVerdict[]);
      setCorrectAnswer(typeof data.correctAnswer === "string" ? data.correctAnswer : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <ToolShell title="Step-by-Step Scratchpad" blurb="Type your working, one step per line. The checker flags the exact step where it goes wrong and says what broke there — lines after the first error aren't checked, because they rest on a broken step. It never just re-solves the problem for you.">
      <input value={problem} onChange={(e) => setProblem(e.target.value)} placeholder="The problem (optional), e.g. Solve 2x + 6 = 14" className="w-full rounded-xl border border-ink-200 px-3 py-2 text-sm" />
      <textarea value={working} onChange={(e) => setWorking(e.target.value)} rows={6} placeholder={"Line 1: 2x = 14 − 6\nLine 2: 2x = 8\nLine 3: x = 4"} className="w-full rounded-xl border border-ink-200 px-3 py-2 font-mono text-sm" />
      <GenerateButton loading={loading} onClick={check}>Check my working</GenerateButton>
      <ErrorLine error={error} />
      {lines && (
        <ol className="space-y-2">
          {lines.map((l, i) => (
            <li key={i} className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-sm ${l.verdict === "wrong" ? "border-red-300 bg-red-50" : l.verdict === "ok" ? "border-emerald-200 bg-emerald-50/60" : "border-ink-200 opacity-70"}`}>
              {l.verdict === "ok" ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : l.verdict === "wrong" ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" /> : <span className="mt-0.5 h-4 w-4 shrink-0 text-center text-xs font-bold text-ink-400">…</span>}
              <span className="flex-1">
                <span className="font-mono">Line {i + 1}: {l.line}</span>
                {l.note && <span className="mt-0.5 block text-ink-600">{l.note}</span>}
                {/* Wave 43 Job P: the flagged step gets a ~15s
                    hook→teach→recap micro-video of the exact rule,
                    beside the checker's hint. Isolated component;
                    the checker flow above is unchanged. */}
                {l.verdict === "wrong" && (
                  <ExplainStepVisually
                    key={`${i}-${l.line}-${l.note}`}
                    ageTier={ageTier}
                    context={{
                      problem: problem.trim() || undefined,
                      previousLine: i > 0 ? lines[i - 1].line : undefined,
                      flaggedLine: l.line,
                      lineNumber: i + 1,
                      checkerNote: l.note,
                    }}
                  />
                )}
                {l.verdict === "unchecked" && <span className="mt-0.5 block text-xs text-ink-400">Not checked — fix the step above first.</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
      {correctAnswer && <p className="text-sm"><span className="font-bold">Correct final answer:</span> <span className="font-mono">{correctAnswer}</span></p>}
    </ToolShell>
  );
}

/* ---------------- A8: Roast My Essay ---------------- */
function RoastEssayTool({ ageTier }: { ageTier?: AgeTierId }) {
  const [essay, setEssay] = useState("");
  /** Optional pasted rubric (Wave 3, item a): sent with the essay
   *  so the roast grades against the teacher's own criteria. Empty
   *  means no rubric — the roast then works exactly as before. */
  const [rubric, setRubric] = useState("");
  const [result, setResult] = useState<{ scores: Array<{ criterion: string; score: number; comment: string }>; strengths: string[]; fixes: string[] } | null>(null);
  const call = useExtraCall(ageTier);
  return (
    <ToolShell title="Roast My Essay" blurb="A rubric grader that critiques your essay — thesis, evidence, structure, clarity — and tells you exactly what to fix. Paste your rubric and it grades against your teacher's criteria; without one it uses the usual criteria. It never rewrites anything for you: the fixes are yours to make.">
      <textarea value={essay} onChange={(e) => setEssay(e.target.value)} rows={8} placeholder="Paste your essay here…" className="w-full rounded-xl border border-ink-200 px-3 py-2 text-sm" />
      <label className="block text-xs font-bold uppercase tracking-wide text-ink-500">Paste your rubric (optional)</label>
      <textarea value={rubric} onChange={(e) => setRubric(e.target.value)} rows={4} placeholder="Paste your teacher's rubric here (optional) — the roast grades against its criteria…" className="w-full rounded-xl border border-ink-200 px-3 py-2 text-sm" />
      <GenerateButton loading={call.loading} disabled={essay.trim().length < 50} onClick={async () => {
        const data = await call.run<typeof result>("roast-essay", { essay, ...(rubric.trim() ? { rubric: rubric.trim() } : {}) });
        if (data) setResult(data);
      }}>
        Roast it
      </GenerateButton>
      <ErrorLine error={call.error} />
      {result && (
        <div className="space-y-3">
          {rubric.trim() && (
            <p className="text-xs font-semibold text-ink-500">Graded against your pasted rubric.</p>
          )}
          <ul className="space-y-2">
            {result.scores.map((s, i) => (
              <li key={i} className="rounded-xl border border-ink-200 px-3 py-2 text-sm">
                <span className="flex justify-between gap-2"><span className="font-bold">{s.criterion}</span><span className="font-extrabold">{s.score}/10</span></span>
                <span className="mt-0.5 block text-ink-600">{s.comment}</span>
              </li>
            ))}
          </ul>
          <div className="rounded-xl bg-emerald-50/70 px-3 py-2 text-sm ring-1 ring-inset ring-emerald-100">
            <p className="font-bold">What's working</p>
            <ul className="mt-1 list-disc pl-5">{result.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul>
          </div>
          <div className="rounded-xl bg-amber-50/70 px-3 py-2 text-sm ring-1 ring-inset ring-amber-100">
            <p className="font-bold">Fix these yourself</p>
            <ul className="mt-1 list-disc pl-5">{result.fixes.map((s, i) => <li key={i}>{s}</li>)}</ul>
          </div>
        </div>
      )}
    </ToolShell>
  );
}

/* ---------------- B2: Thesis & Argument Outliner ---------------- */
function ThesisTool({ ageTier }: { ageTier?: AgeTierId }) {
  const [prompt, setPrompt] = useState("");
  const [ideas, setIdeas] = useState(["", "", ""]);
  const [result, setResult] = useState<{ claim: string; evidence: string[]; counterargument: string; rebuttal: string } | null>(null);
  const call = useExtraCall(ageTier);
  return (
    <ToolShell title="Thesis & Argument Outliner" blurb="Anti-cheat by design: give the prompt and your three rough ideas, get back a Claim → Evidence → Counterargument outline. It never writes the essay — that's your job.">
      <input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Essay prompt, e.g. Should school start later?" className="w-full rounded-xl border border-ink-200 px-3 py-2 text-sm" />
      {ideas.map((idea, i) => (
        <input key={i} value={idea} onChange={(e) => setIdeas((prev) => prev.map((v, j) => j === i ? e.target.value : v))} placeholder={`Rough idea ${i + 1}`} className="w-full rounded-xl border border-ink-200 px-3 py-2 text-sm" />
      ))}
      <GenerateButton loading={call.loading} disabled={!prompt.trim() || ideas.some((v) => !v.trim())} onClick={async () => {
        const data = await call.run<typeof result>("thesis", { prompt, ideas });
        if (data) setResult(data);
      }}>
        Build my outline
      </GenerateButton>
      <ErrorLine error={call.error} />
      {result && (
        <div className="space-y-2 text-sm">
          <p className="rounded-xl bg-brand-50/70 px-3 py-2 ring-1 ring-inset ring-brand-100"><span className="font-bold">Claim:</span> {result.claim}</p>
          <div className="rounded-xl border border-ink-200 px-3 py-2">
            <p className="font-bold">Evidence</p>
            <ul className="mt-1 list-disc pl-5">{result.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>
          </div>
          <p className="rounded-xl border border-ink-200 px-3 py-2"><span className="font-bold">Counterargument:</span> {result.counterargument}</p>
          <p className="rounded-xl border border-ink-200 px-3 py-2"><span className="font-bold">Rebuttal direction:</span> {result.rebuttal}</p>
        </div>
      )}
    </ToolShell>
  );
}

/* ---------------- B2: Word Problem Translator ---------------- */
function WordProblemTool({ ageTier }: { ageTier?: AgeTierId }) {
  const [problem, setProblem] = useState("");
  const [result, setResult] = useState<{ equation: string; mapping: Array<{ phrase: string; symbol: string }> } | null>(null);
  const call = useExtraCall(ageTier);
  return (
    <ToolShell title="Word Problem Translator" blurb="Turn English into a math equation — and see exactly which phrase maps to which symbol. It translates, it doesn't solve.">
      <textarea value={problem} onChange={(e) => setProblem(e.target.value)} rows={3} placeholder="e.g. Maya has 3 times as many stickers as Leo. Together they have 48 stickers. How many does each have?" className="w-full rounded-xl border border-ink-200 px-3 py-2 text-sm" />
      <GenerateButton loading={call.loading} disabled={!problem.trim()} onClick={async () => {
        const data = await call.run<typeof result>("word-problem", { problem });
        if (data) setResult(data);
      }}>
        Translate to math
      </GenerateButton>
      <ErrorLine error={call.error} />
      {result && (
        <div className="space-y-2 text-sm">
          <p className="rounded-xl bg-brand-50/70 px-3 py-2 font-mono text-base font-bold ring-1 ring-inset ring-brand-100">{result.equation}</p>
          <ul className="space-y-1">
            {result.mapping.map((m, i) => (
              <li key={i} className="flex gap-2 rounded-lg bg-ink-50 px-3 py-1.5 dark:bg-ink-800"><span className="flex-1">“{m.phrase}”</span><span>→</span><span className="font-mono font-bold">{m.symbol}</span></li>
            ))}
          </ul>
        </div>
      )}
    </ToolShell>
  );
}

/* ---------------- B2: Code Bug Hunter (hint-only) ---------------- */
function BugHunterTool({ ageTier }: { ageTier?: AgeTierId }) {
  const [language, setLanguage] = useState("Python");
  const [code, setCode] = useState("");
  const [result, setResult] = useState<{ line: number; hint: string; concept: string } | null>(null);
  const call = useExtraCall(ageTier);
  const codeLines = code.split("\n");
  return (
    <ToolShell title="Code Bug Hunter — hint-only" blurb="Paste your code and get the exact buggy line plus a guiding hint. It never hands over fixed, copy-pasteable homework code — you fix it yourself.">
      <div className="flex gap-2">
        <select value={language} onChange={(e) => setLanguage(e.target.value)} className="rounded-xl border border-ink-200 px-2 py-2 text-sm" aria-label="Language">
          {["Python", "Java", "HTML/CSS", "JavaScript"].map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <textarea value={code} onChange={(e) => setCode(e.target.value)} rows={8} placeholder={"Paste your code here…"} className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3 py-2 font-mono text-sm" />
      </div>
      <GenerateButton loading={call.loading} disabled={!code.trim()} onClick={async () => {
        const data = await call.run<typeof result>("bug-hint", { language, code });
        if (data) setResult(data);
      }}>
        <Bug className="h-4 w-4" /> Hunt the bug
      </GenerateButton>
      <ErrorLine error={call.error} />
      {result && (
        <div className="space-y-2 text-sm">
          <div className="rounded-xl border border-red-200 bg-red-50/60 p-3 font-mono text-xs leading-relaxed dark:bg-red-950/30">
            {codeLines.map((l, i) => (
              <p key={i} className={i + 1 === result.line ? "rounded bg-red-200/70 px-1 font-bold text-red-900 dark:bg-red-900/50 dark:text-red-100" : ""}>
                {i + 1}: {l || " "}
              </p>
            ))}
          </div>
          <p className="rounded-xl bg-amber-50/70 px-3 py-2 ring-1 ring-inset ring-amber-100"><span className="font-bold">Hint (line {result.line}):</span> {result.hint}</p>
          <p className="text-ink-600"><span className="font-bold">Review:</span> {result.concept}</p>
        </div>
      )}
    </ToolShell>
  );
}

/* ---------------- B2: Roleplay Café & Accent Coach ---------------- */
function RoleplayTool({ ageTier }: { ageTier?: AgeTierId }) {
  const [language, setLanguage] = useState("Spanish");
  const [scenario, setScenario] = useState("Order lunch in Madrid");
  const [result, setResult] = useState<{ setup: string; lines: Array<{ speaker: string; text: string; note: string }>; tips: string[] } | null>(null);
  const [speaking, setSpeaking] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState<string | null>(null);
  const call = useExtraCall(ageTier);

  async function speak(text: string, _lang: string) { setSpeaking(text); const r=await playNaturalVoice(text); if(!r.ok){setHeard(r.error||"Natural voice unavailable.");setSpeaking(null);} else void r.done.then(()=>setSpeaking(null)); }

  function listen(expected: string, lang: string) {
    const SR = (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition
      ?? (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }).webkitSpeechRecognition;
    if (!SR) { setHeard("Speech recognition isn't available in this browser — try Chrome. The lines above still work for reading and listening practice."); return; }
    const rec = new SR();
    rec.lang = lang;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    setListening(true);
    setHeard(null);
    rec.onresult = (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
      const transcript = event.results[0]?.[0]?.transcript ?? "";
      setHeard(`You said: “${transcript}”. Expected: “${expected}”. ${transcript.trim().toLowerCase() === expected.trim().toLowerCase() ? "That matches — nice pronunciation!" : "Close — listen to the line again and try matching its sounds."}`);
      setListening(false);
    };
    rec.onerror = () => { setHeard("Could not hear you — check the microphone permission and try again."); setListening(false); };
    rec.onend = () => setListening(false);
    rec.start();
  }

  const langCode = language === "Spanish" ? "es-ES" : language === "French" ? "fr-FR" : language === "Mandarin" ? "zh-CN" : "la";
  return (
    <ToolShell title="Roleplay Café & Accent Coach" blurb="Practice real conversations — order lunch in Madrid, ask for directions in Paris, and more. Grammar, vocabulary, and pronunciation tips on every line. Pronunciation uses your browser's speech tools (Web Speech API) — the AI can't hear you, your device does the listening, and results vary by browser.">
      <div className="flex flex-wrap gap-2">
        <select value={language} onChange={(e) => setLanguage(e.target.value)} className="rounded-xl border border-ink-200 px-2 py-2 text-sm" aria-label="Language">
          {["Spanish", "French", "Mandarin", "Latin"].map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <input value={scenario} onChange={(e) => setScenario(e.target.value)} placeholder="Scenario, e.g. Order lunch in Madrid" className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3 py-2 text-sm" />
        <GenerateButton loading={call.loading} disabled={!scenario.trim()} onClick={async () => {
          const data = await call.run<typeof result>("roleplay", { language, scenario });
          if (data) setResult(data);
        }}>
          Start the scene
        </GenerateButton>
      </div>
      <ErrorLine error={call.error} />
      {language === "Latin" && <p className="text-xs text-ink-500">Latin has no native speakers — pronunciation practice uses reconstructed classical pronunciation, and the speech tools may not have a Latin voice.</p>}
      {result && (
        <div className="space-y-2 text-sm">
          <p className="rounded-xl bg-brand-50/70 px-3 py-2 ring-1 ring-inset ring-brand-100">{result.setup}</p>
          {result.lines.map((l, i) => (
            <div key={i} className="rounded-xl border border-ink-200 px-3 py-2">
              <p><span className="font-bold">{l.speaker}:</span> {l.text}</p>
              <p className="mt-1 text-xs text-ink-500">{l.note}</p>
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => speak(l.text, langCode)} className="btn-secondary btn-sm" disabled={speaking === l.text}>
                  {speaking === l.text ? "Speaking…" : "▶ Hear it"}
                </button>
                <button type="button" onClick={() => listen(l.text, langCode)} className="btn-secondary btn-sm" disabled={listening}>
                  <Mic className="h-4 w-4" /> {listening ? "Listening…" : "Try saying it"}
                </button>
              </div>
            </div>
          ))}
          {heard && <p className="rounded-xl bg-ink-50 px-3 py-2 text-sm dark:bg-ink-800">{heard}</p>}
          <div className="rounded-xl bg-ink-50 px-3 py-2 dark:bg-ink-800">
            <p className="font-bold">Sound more natural</p>
            <ul className="mt-1 list-disc pl-5">{result.tips.map((t, i) => <li key={i}>{t}</li>)}</ul>
          </div>
        </div>
      )}
    </ToolShell>
  );
}

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
};

/* ---------------- B2: Lab Report & Science Fair Graph Builder ---------------- */
function LabGraphTool({ ageTier }: { ageTier?: AgeTierId }) {
  const [dataInput, setDataInput] = useState("0, 0\n1, 2.1\n2, 3.9\n3, 6.2\n4, 8.1");
  const [conclusion, setConclusion] = useState("");
  const [kind, setKind] = useState<"scatter" | "bar" | "line">("scatter");
  const [check, setCheck] = useState<{ matches: boolean; verdict: string; graphSuggestion: string } | null>(null);
  const call = useExtraCall(ageTier);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const points = parseDataTable(dataInput);
  // All data → pixel maths lives in lib/labGraph.ts (same pattern as
  // the graphing calculator's lib/calculator-graph.ts) so the exact
  // mapping the canvas draws with is unit-tested.
  const layout = computeLabGraphLayout(points, LAB_GRAPH_WIDTH, LAB_GRAPH_HEIGHT);
  const fit = points.length >= 2 ? lineOfBestFit(points) : null;

  // Wave 34, Job B — draw on mount and whenever the data or chart
  // kind changes, not only when "Draw graph" is clicked: the tool
  // ships with pre-filled data, so before this the canvas sat blank
  // white on open (and stayed stale after switching Scatter/Bar/
  // Line) and looked like plotting was broken. The button stays as
  // a manual redraw.
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !layout) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    const { toX: px, toY: py, axisY, xMin, xMax, yMin, yMax } = layout;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "#374151";
    ctx.lineWidth = 1.5;
    // Axes: the vertical axis spans the plot area; the horizontal
    // axis is drawn where y = 0 actually is (layout.axisY), so with
    // negative data the negative points plot below it instead of
    // sitting on the bottom edge with zero-height bars.
    ctx.beginPath(); ctx.moveTo(40, 10); ctx.lineTo(40, H - 30); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(40, axisY); ctx.lineTo(W - 10, axisY); ctx.stroke();
    ctx.fillStyle = "#6b7280";
    ctx.font = "11px sans-serif";
    ctx.fillText(`x: ${formatNumber(xMin)} – ${formatNumber(xMax)}`, 44, H - 12);
    ctx.fillText(`y: ${formatNumber(yMin)} – ${formatNumber(yMax)}`, 4, 16);
    const fitEnds = kind !== "bar" ? labGraphFitEndpoints(points, layout) : null;
    if (fitEnds) {
      ctx.strokeStyle = "#dc2626";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(fitEnds.x1, fitEnds.y1);
      ctx.lineTo(fitEnds.x2, fitEnds.y2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (kind === "bar") {
      for (const r of labGraphBarRects(points, layout)) {
        ctx.fillStyle = "#2563eb";
        ctx.fillRect(r.x, r.y, r.w, r.h);
      }
    } else {
      if (kind === "line") {
        ctx.strokeStyle = "#2563eb";
        ctx.lineWidth = 2;
        ctx.beginPath();
        points.forEach((p, i) => { if (i === 0) ctx.moveTo(px(p.x), py(p.y)); else ctx.lineTo(px(p.x), py(p.y)); });
        ctx.stroke();
      }
      points.forEach((p) => {
        ctx.fillStyle = "#2563eb";
        ctx.beginPath();
        ctx.arc(px(p.x), py(p.y), 4, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }, [layout, kind]);

  useEffect(() => {
    draw();
  }, [draw]);

  return (
    <ToolShell title="Lab Report & Science Fair Graph Builder" blurb="Paste a raw data table (one x, y pair per line) and get a labeled graph with a line of best fit — plus an AI check of whether your conclusion actually matches the data.">
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="space-y-2">
          <label className="block text-xs font-bold uppercase tracking-wide text-ink-500">Data — one x, y pair per line</label>
          <textarea value={dataInput} onChange={(e) => setDataInput(e.target.value)} rows={6} className="w-full rounded-xl border border-ink-200 px-3 py-2 font-mono text-sm" />
          <div className="flex flex-wrap gap-1.5">
            {(["scatter", "bar", "line"] as const).map((k) => (
              <button key={k} type="button" onClick={() => setKind(k)} className={kind === k ? "btn-primary btn-sm" : "btn-secondary btn-sm"}>{k === "scatter" ? "Scatter" : k === "bar" ? "Bar" : "Line"}</button>
            ))}
            <button type="button" onClick={draw} className="btn-primary btn-sm">Draw graph</button>
          </div>
          {fit && <p className="text-sm font-mono font-bold">Line of best fit: {fit.equation} (R² = {fit.rSquared.toFixed(3)})</p>}
          <label className="block text-xs font-bold uppercase tracking-wide text-ink-500">Your conclusion</label>
          <textarea value={conclusion} onChange={(e) => setConclusion(e.target.value)} rows={2} placeholder="e.g. As x increases, y increases steadily." className="w-full rounded-xl border border-ink-200 px-3 py-2 text-sm" />
          <GenerateButton loading={call.loading} disabled={!conclusion.trim() || points.length < 2} onClick={async () => {
            const data = await call.run<typeof check>("lab-check", { data: dataInput, conclusion });
            if (data) setCheck(data);
          }}>
            Check my conclusion against the data
          </GenerateButton>
          <ErrorLine error={call.error} />
          {check && (
            <div className={`rounded-xl px-3 py-2 text-sm ring-1 ring-inset ${check.matches ? "bg-emerald-50/70 ring-emerald-100" : "bg-amber-50/70 ring-amber-100"}`}>
              <p className="font-bold">{check.matches ? "✓ Your conclusion matches the data." : "⚠ Your conclusion doesn't match the data."}</p>
              <p className="mt-1">{check.verdict}</p>
              <p className="mt-1 text-ink-600"><span className="font-bold">Best graph:</span> {check.graphSuggestion}</p>
            </div>
          )}
        </div>
        <div>
          <canvas ref={canvasRef} width={LAB_GRAPH_WIDTH} height={LAB_GRAPH_HEIGHT} className="h-auto w-full rounded-xl border border-ink-200" />
          <p className="mt-1 text-xs text-ink-500">{points.length} points plotted · red dashed line is the line of best fit (least squares, computed from your data).</p>
        </div>
      </div>
    </ToolShell>
  );
}

/* ---------------- B2: Primary Source Decoder ---------------- */
function SourceDecoderTool({ ageTier }: { ageTier?: AgeTierId }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState<{ modern: string; context: string[] } | null>(null);
  const call = useExtraCall(ageTier);
  return (
    <ToolShell title="Primary Source & Historical Document Decoder" blurb="Paste a speech, treaty, or Shakespeare passage and get modern English side by side with historical context — who wrote it, why, and what it leaves out.">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} placeholder="Paste the speech, treaty, or passage here…" className="w-full rounded-xl border border-ink-200 px-3 py-2 text-sm" />
      <GenerateButton loading={call.loading} disabled={!text.trim()} onClick={async () => {
        const data = await call.run<typeof result>("source-decode", { text });
        if (data) setResult(data);
      }}>
        Decode it
      </GenerateButton>
      <ErrorLine error={call.error} />
      {result && (
        <div className="space-y-2 text-sm">
          <div className="rounded-xl bg-brand-50/70 px-3 py-2 ring-1 ring-inset ring-brand-100">
            <p className="font-bold">In modern English</p>
            <p className="mt-1">{result.modern}</p>
          </div>
          <div className="rounded-xl border border-ink-200 px-3 py-2">
            <p className="font-bold">Historical context & perspective</p>
            <ul className="mt-1 list-disc pl-5">{result.context.map((c, i) => <li key={i}>{c}</li>)}</ul>
          </div>
        </div>
      )}
    </ToolShell>
  );
}

/* ---------------- B2: Unit Conversion Visualizer ---------------- */
function UnitConversionTool() {
  const [category, setCategory] = useState<UnitCategory>("length");
  const [value, setValue] = useState("5");
  const [from, setFrom] = useState("km");
  const [to, setTo] = useState("m");
  const units = category === "temperature" ? ["°C", "°F", "K"] : Object.keys(UNIT_TABLE[category]);
  const num = Number(value);
  const result = Number.isFinite(num) ? convertUnits(num, from, to, category) : null;
  return (
    <ToolShell title="Unit Conversion & Dimensional Analysis Visualizer" blurb="Convert between units and watch each unit cancel out, line by line — the way dimensional analysis is supposed to look.">
      <div className="flex flex-wrap gap-2">
        <select value={category} onChange={(e) => { const c = e.target.value as UnitCategory; setCategory(c); const u = c === "temperature" ? ["°C", "°F", "K"] : Object.keys(UNIT_TABLE[c]); setFrom(u[0]); setTo(u[1] ?? u[0]); }} className="rounded-xl border border-ink-200 px-2 py-2 text-sm" aria-label="Category">
          {(["length", "mass", "volume", "time", "temperature"] as UnitCategory[]).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" className="w-24 rounded-xl border border-ink-200 px-2 py-2 font-mono text-sm" aria-label="Value" />
        <select value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-xl border border-ink-200 px-2 py-2 text-sm" aria-label="From unit">
          {units.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
        <span className="self-center">→</span>
        <select value={to} onChange={(e) => setTo(e.target.value)} className="rounded-xl border border-ink-200 px-2 py-2 text-sm" aria-label="To unit">
          {units.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
      </div>
      {result && !("error" in result) && (
        <div className="space-y-2 text-sm">
          <p className="font-mono text-base font-bold">{formatNumber(num)} {from} = {formatNumber(result.result)} {to}</p>
          {result.steps.map((s, i) => (
            <p key={i} className="rounded-xl bg-ink-50 px-3 py-2 font-mono dark:bg-ink-800">
              {s.text} — <s className="text-red-600">{s.cancels}</s> cancels → {formatNumber(s.value)} {s.unit}
            </p>
          ))}
          <p className="text-xs text-ink-500">Each crossed-out unit appears once on top and once on the bottom, so it cancels — that's the whole trick of dimensional analysis.</p>
        </div>
      )}
      {result && "error" in result && <p className="text-sm font-medium text-red-600">{result.error}</p>}
    </ToolShell>
  );
}

/** Graphing & Scientific Calculator sub-tool (Dec 5 fix) — the same
 *  full calculator (graphing, scientific, solvers, cheat sheet)
 *  as the Homework Help page button and the floating pill, as a
 *  selectable sub-tool tab so the nav dropdown can open it.
 *  Wave 34, Job B — onInsertGraph is wired through (it used to be
 *  accepted by the calculator but passed by no caller, so the
 *  "Insert graph into scratchpad / lab report" button never
 *  appeared anywhere): the inserted graph is shown below the panel. */
function CalculatorTool({ onInsertGraph }: { onInsertGraph?: (dataUrl: string) => void }) {
  return (
    <ToolShell
      title="Graphing & Scientific Calculator"
      blurb="Graph up to 4 equations, solve quadratics and systems, run stats, or look up a formula — every answer is really computed."
    >
      <Calculator onInsertGraph={onInsertGraph} />
    </ToolShell>
  );
}

export type HomeworkToolId =
  | "research" | "mnemonics" | "citation" | "scratchpad" | "roast-essay" | "thesis"
  | "word-problem" | "bug-hunter" | "roleplay" | "lab-graph" | "source-decode" | "unit-conversion"
  | "calculator" | "video-studio";

export const HOMEWORK_TOOLS: Array<{ id: HomeworkToolId; label: string; icon: typeof Lightbulb }> = [
  { id: "research", label: "Research Help", icon: Search },
  { id: "mnemonics", label: "Memory Tricks", icon: Lightbulb },
  { id: "citation", label: "Citation Builder", icon: Quote },
  { id: "scratchpad", label: "Step-by-Step Scratchpad", icon: PenLine },
  { id: "roast-essay", label: "Roast My Essay", icon: ClipboardCheck },
  { id: "thesis", label: "Thesis Outliner", icon: BookOpen },
  { id: "word-problem", label: "Word Problem Translator", icon: Sigma },
  { id: "bug-hunter", label: "Code Bug Hunter", icon: Bug },
  { id: "roleplay", label: "Roleplay Café", icon: Languages },
  { id: "lab-graph", label: "Lab Graph Builder", icon: FlaskConical },
  { id: "source-decode", label: "Source Decoder", icon: ScrollText },
  { id: "unit-conversion", label: "Unit Converter", icon: Sparkles },
  // Dec 5 fix — the calculator is a real sub-tool now, so the
  // Homework Help dropdown entry ("Graphing & Scientific Calculator")
  // opens it with the tool selected.
  { id: "calculator", label: "Graphing & Scientific Calculator", icon: CalculatorIcon },
];

/**
 * Homework Help sub-tools (Batch 4, A5/A6/A8/B2) — one panel, twelve
 * tools. Every tool works from what the student actually supplies;
 * the hint-only tools never hand over a finished answer or fixed code.
 */
export default function HomeworkSubTools({
  studyGuide,
  initialTool = "mnemonics",
  /** Age & grade tier (Batch 4, B8) — forwarded to every AI tool
   *  so mnemonics, roasts, outlines, hints and decodes use the
   *  student's level. */
  ageTier,
}: {
  studyGuide?: string;
  initialTool?: HomeworkToolId;
  ageTier?: AgeTierId;
}) {
  const [tool, setTool] = useState<HomeworkToolId>(initialTool);
  /** Graph inserted from the calculator's Graphing tab ("Insert
   *  graph into scratchpad / lab report") — shown below the panel
   *  so it survives switching tabs; the student can paste it into
   *  their lab report or scratchpad work from there. */
  const [insertedGraph, setInsertedGraph] = useState<string | null>(null);
  /** Dec 5 fix — a nav-dropdown request for a different tool while
   *  the panel is already open used to be ignored (useState only
   *  reads initialTool on mount), so picking "Graphing &
   *  Scientific Calculator" from the dropdown did nothing when the
   *  sub-tools were already showing another tool. The panel now
   *  follows the requested tool. */
  useEffect(() => {
    setTool(initialTool);
  }, [initialTool]);
  return (
    <div>
      <div className="flex flex-wrap gap-1.5 rounded-2xl bg-ink-100/70 p-1.5">
        {HOMEWORK_TOOLS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTool(id)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition-all ${
              tool === id ? "bg-white text-brand-700 shadow-soft" : "text-ink-500 hover:text-ink-800"
            }`}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>
      {tool === "research" && <ResearchHelpTool ageTier={ageTier} />}
      {tool === "mnemonics" && <MnemonicsTool studyGuide={studyGuide} ageTier={ageTier} />}
      {tool === "citation" && <CitationTool />}
      {tool === "scratchpad" && <ScratchpadTool ageTier={ageTier} />}
      {tool === "roast-essay" && <RoastEssayTool ageTier={ageTier} />}
      {tool === "thesis" && <ThesisTool ageTier={ageTier} />}
      {tool === "word-problem" && <WordProblemTool ageTier={ageTier} />}
      {tool === "bug-hunter" && <BugHunterTool ageTier={ageTier} />}
      {tool === "roleplay" && <RoleplayTool ageTier={ageTier} />}
      {tool === "lab-graph" && <LabGraphTool ageTier={ageTier} />}
      {tool === "source-decode" && <SourceDecoderTool ageTier={ageTier} />}
      {tool === "unit-conversion" && <UnitConversionTool />}
      {tool === "calculator" && <CalculatorTool onInsertGraph={setInsertedGraph} />}
      {insertedGraph && (
        <div className="mt-4 rounded-2xl border border-ink-200 p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold">Graph inserted from the calculator</p>
            <button type="button" onClick={() => setInsertedGraph(null)} className="btn-secondary btn-sm">Remove</button>
          </div>
          <img src={insertedGraph} alt="Graph inserted from the calculator" className="mt-2 w-full rounded-xl border border-ink-200" />
          <p className="mt-2 text-xs text-ink-500">Right-click / long-press the image to save it into your lab report or scratchpad work.</p>
        </div>
      )}
    </div>
  );
}
