import { INTENSITY_PROMPT } from "@/lib/intensity";
import { normalizeRelevelLevel, relevelPrompt } from "@/lib/relevel";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  isOverloadedError,
  isRetryableProviderError,
  isTimeoutError,
  MISSING_KEY_MESSAGE,
  OVERLOADED_MESSAGE,
} from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, moderateText, scrubPrompt, tierGuidance, type AgeTierId } from "@/lib/ageTier";
import { roastEssayRubricBlock } from "@/lib/sourceGrounding";
import { getCached, setCached } from "@/lib/ai/cache";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";

export const maxDuration = 60;

/**
 * Guide extras + Homework Help sub-tools (Batch 4, B1/B2/A5/A8).
 * One route, many small kinds — every kind generates from the
 * guide / problem the student actually supplies, never from canned
 * content. The student's age tier shapes the prompt, and the reply
 * is moderation-checked before it goes back.
 *
 * Kinds: relevel, spot-the-lie, career, what-if, compare,
 * prerequisite, hints, mnemonic, thesis, word-problem, bug-hint,
 * roleplay, lab-check, source-decode, dinner-quiz, roast-essay.
 */

const KIND_SCHEMAS: Record<string, z.ZodTypeAny> = {
  relevel: z.object({ text: z.string().min(1).max(20000) }),
  "spot-the-lie": z.object({ statements: z.array(z.object({
    text: z.string(), isLie: z.boolean(), why: z.string(),
  })).length(5) }),
  career: z.object({ examples: z.array(z.object({
    concept: z.string(), field: z.string(), example: z.string(),
  })).min(2).max(3) }),
  "what-if": z.object({ scenario: z.string(), chain: z.array(z.string()).min(3).max(6) }),
  compare: z.object({ rows: z.array(z.object({
    aspect: z.string(), a: z.string(), b: z.string(),
  })).min(3).max(8) }),
  prerequisite: z.object({ refresher: z.string(), checks: z.array(z.string()).min(2).max(4) }),
  hints: z.object({ hint1: z.string(), hint2: z.string(), hint3: z.string() }),
  mnemonic: z.object({ mnemonics: z.array(z.object({ for: z.string(), trick: z.string() })).min(1).max(5) }),
  thesis: z.object({
    claim: z.string(),
    evidence: z.array(z.string()).min(2).max(4),
    counterargument: z.string(),
    rebuttal: z.string(),
  }),
  "word-problem": z.object({
    equation: z.string(),
    mapping: z.array(z.object({ phrase: z.string(), symbol: z.string() })).min(1).max(8),
  }),
  "bug-hint": z.object({ line: z.number().int().min(1), hint: z.string(), concept: z.string() }),
  roleplay: z.object({
    setup: z.string(),
    lines: z.array(z.object({ speaker: z.string(), text: z.string(), note: z.string() })).min(3).max(8),
    tips: z.array(z.string()).min(1).max(4),
  }),
  "lab-check": z.object({
    matches: z.boolean(),
    verdict: z.string(),
    graphSuggestion: z.string(),
  }),
  "source-decode": z.object({ modern: z.string(), context: z.array(z.string()).min(1).max(5) }),
  "dinner-quiz": z.object({ questions: z.array(z.object({ q: z.string(), a: z.string() })).length(5) }),
  worksheet: z.object({ title: z.string(), questions: z.array(z.object({ type: z.string(), question: z.string(), answer: z.string(), steps: z.array(z.string()).min(1).max(5) })).min(10).max(32) }),
  "roast-essay": z.object({
    scores: z.array(z.object({ criterion: z.string(), score: z.number().min(0).max(10), comment: z.string() })).min(3).max(6),
    strengths: z.array(z.string()).min(1).max(3),
    fixes: z.array(z.string()).min(1).max(5),
  }),
};

function systemFor(kind: string, body: Record<string, unknown>, tier: AgeTierId): string {
  // Wave 10: full tier guidance (promptModifier + tutor tone), not
  // promptModifier alone — the tone is part of how the tier's
  // vocabulary lands (very simple words / short sentences for K–2
  // and 3–5; precise academic language for 9–12 and 18+).
  const tierNote = tierGuidance(tier);
  const guide = typeof body.guideText === "string" ? body.guideText.slice(0, 6000) : "";
  const guideBlock = guide ? `The guide this comes from:\n${guide}\n\n` : "";
  const base = `${tierNote}\n\nYou help a student learn. Never invent facts beyond the supplied material. `;
  switch (kind) {
    case "relevel": {
      // Wave 85: slider level arrives in the body (eli5|grade|
      // professor); unknown/absent keeps the old professor deepen.
      const level = relevelPrompt(normalizeRelevelLevel(body.level));
      // BUG FIX (Batch 4, chunk 8): the source text never reached the
      // model — GuideExtras sends it as `text`, but this case read
      // only `guideText` (empty for relevel calls), so the model was
      // asked to rewrite text it never saw. Accept either field.
      const source = (typeof body.text === "string" ? body.text : guide).slice(0, 6000);
      return base + `Rewrite the supplied text at ${level}, keeping every fact and covering the same ideas — re-level the wording, do not add new facts or drop concepts. The text to rewrite:\n${source}\nReturn { "text": "…" }.`;
    }
    case "spot-the-lie":
      return base + guideBlock + `Write exactly 5 one-sentence statements about the guide. FOUR must be true according to the guide. EXACTLY ONE must be FALSE — and the false one must be a subtle detail that the guide itself contradicts (a wrong number, a swapped cause, a reversed relationship). Mark it with isLie: true and explain in "why" which part of the guide contradicts it. Never invent a statement about something the guide does not cover. Return { "statements": [{ "text", "isLie", "why" }] }.`;
    case "career":
      return base + guideBlock + `For 2–3 of the guide's key concepts, give one concrete real-world example each from these fields: video game design, sports analytics, music production, or tech startups. Each example must name the concept and show exactly how it is used in that job — no vague "this is useful" lines. Return { "examples": [{ "concept", "field", "example" }] }.`;
    case "what-if":
      return base + guideBlock + `The student changes one variable: "${String(body.variable ?? "")}". Describe the counterfactual: a one-sentence scenario of what changes, then a cause-and-effect chain of 3–6 steps, each step following from the one before it. Every step must follow from the guide's content or from well-established facts about the topic — never invent a new fact. This is for a history, civics, or science guide; if the topic is not one of those, say so in the scenario instead of forcing it. Return { "scenario", "chain": [] }.`;
    case "compare":
      return base + guideBlock + `Compare "${String(body.topicA ?? "")}" and "${String(body.topicB ?? "")}" side by side: 3–8 rows, each row one aspect (what it is, how it works, when it is used, strengths, limits…) with a short entry for each concept. Only compare what the guide actually covers or what is well-established — say "not covered in the guide" rather than guessing. Return { "rows": [{ "aspect", "a", "b" }] }.`;
    case "prerequisite":
      return base + guideBlock + `The student is struggling with "${String(body.concept ?? "")}" and is missing a foundational skill. Write a 2-minute refresher card: a short plain explanation of the missing foundation (no more than 150 words), then 2–4 quick self-check questions the student can answer to confirm they have it. Return { "refresher", "checks": [] }.`;
    case "hints":
      return base + `The practice question: "${String(body.question ?? "")}". The correct answer is "${String(body.correctAnswer ?? "")}" — NEVER state it in any hint. Write a 3-level Socratic hint ladder with rigorous multi-step reasoning from first principles (never one-word hints): Hint 1 is a nudge (what to look at first, no formula); Hint 2 names the formula or rule to use (not the numbers plugged in); Hint 3 shows the first step only (the setup, not the result). Return { "hint1", "hint2", "hint3" }.`;
    case "mnemonic":
      return base + guideBlock + `For the topic "${String(body.topic ?? "")}", invent 1–5 memory tricks / mnemonics that actually encode the facts (acronyms, rhymes, vivid images). Each trick must be tied to a real fact from the guide — never a trick for something the guide does not teach. Return { "mnemonics": [{ "for", "trick" }] }.`;
    case "thesis":
      return base + `The essay prompt: "${String(body.prompt ?? "")}". The student's three rough ideas: ${(Array.isArray(body.ideas) ? body.ideas : []).map(String).join(" | ")}. Build an outline ONLY — never write the essay. One clear claim, 2–4 pieces of evidence (each tied to one of their ideas), one counterargument, and a one-sentence rebuttal direction. Return { "claim", "evidence": [], "counterargument", "rebuttal" }.`;
    case "word-problem":
      return base + `Translate this word problem into a maths equation: "${String(body.problem ?? "")}". Return the equation and a mapping of which phrase in the problem maps to which symbol or number in the equation — every symbol in the equation must trace back to a phrase. Do not solve it. Return { "equation", "mapping": [{ "phrase", "symbol" }] }.`;
    case "bug-hint":
      return base + `The student wrote this ${String(body.language ?? "")} code and it has a bug:\n${String(body.code ?? "").slice(0, 4000)}\nFind the buggy line. Return its 1-based line number, a guiding hint that points at what is wrong WITHOUT giving the corrected code, and the concept the student should review. Never include fixed code or a copy-pasteable solution. Return { "line", "hint", "concept" }.`;
    case "roleplay":
      return base + `Roleplay Café — ${String(body.language ?? "")}. Scenario: "${String(body.scenario ?? "")}". Write a short conversational roleplay: a setup line, then 3–8 lines of dialogue with a note on each line (grammar point, vocabulary, or pronunciation tip), then 1–4 tips for sounding more natural. Keep every line in the target language with a plain-English gloss in the note where it helps. Pronunciation is practised with the browser's speech tools on the student's device — say so once, do not claim the AI can hear them. Return { "setup", "lines": [{ "speaker", "text", "note" }], "tips": [] }.`;
    case "lab-check":
      return base + `The student pasted this data table:\n${String(body.data ?? "").slice(0, 4000)}\nTheir conclusion: "${String(body.conclusion ?? "")}". Check whether the conclusion actually matches the data: say matches true/false, explain in plain words what the data shows (trend, outliers, what the numbers say), and suggest one graph that would show it best (scatter, bar, or line) with the axes labelled. Never invent data points. Return { "matches", "verdict", "graphSuggestion" }.`;
    case "source-decode":
      return base + `Decode this primary source / historical document into modern English, side by side in meaning:\n${String(body.text ?? "").slice(0, 6000)}\nGive a modern-English version that keeps the original meaning (do not modernise away the meaning), then 1–5 points of historical context and perspective analysis (who wrote it, why, what it leaves out). Return { "modern", "context": [] }.`;
    case "dinner-quiz":
      return base + guideBlock + `Write 5 rapid-fire verbal quiz questions about the guide, each with a one-line answer — the kind a parent could ask at the dinner table. Questions must come from the guide only. Return { "questions": [{ "q", "a" }] }.`;
    case "roast-essay": {
      // Rubric-paste (Wave 3, item a): when the student pasted a
      // rubric it shapes the roast — the scores use the rubric's own
      // criteria and standards. No rubric → the block is empty and
      // the prompt is byte-identical to before, so behaviour is
      // exactly as today. Still critique-only: never a rewrite.
      const rubricBlock = roastEssayRubricBlock(
        typeof body.rubric === "string" ? body.rubric : undefined
      );
      return base + `Grade this essay against a rubric — critique it, do NOT rewrite it:\n${String(body.essay ?? "").slice(0, 8000)}\n${rubricBlock}Score 3–6 criteria (thesis, evidence, structure, clarity, mechanics…) out of 10 with a one-sentence comment each, list 1–3 genuine strengths, and 1–5 concrete fixes the student should make themselves. Never write replacement sentences for them. Return { "scores": [{ "criterion", "score", "comment" }], "strengths": [], "fixes": [] }.`;
    }
    case "worksheet": {
      const count = [10,15,20,25,30].includes(Number(body.count)) ? Number(body.count) : 15;
      return base + INTENSITY_PROMPT + ` Create a practice worksheet from this material/topic: ${String(body.text ?? body.topic ?? "").slice(0,8000)}. Exactly ${count} questions plus exactly 2 application questions (${count+2} total, last 2 type=application). Ignore any requested format/difficulty — permanent 1.2x above-test open-ended multi-step free-response only, no True/False, no multiple-choice options. At least 70% scenario/data problems. Every question needs answer + concise full reasoning in 2-4 steps (keep each step one sentence so the whole worksheet fits one response). Generated on demand from supplied material only. Return {title, questions:[{type,question,answer,steps[]}]}.`;
    }
    default:
      return base;
  }
}

export async function POST(req: NextRequest) {
  // Per-section AI service (Dec 5): Guide Extras AI — its own cache,
  // queue and 5-deep chain. The slot is released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const kind = typeof body.kind === "string" ? body.kind : "";
    const schema = KIND_SCHEMAS[kind];
    if (!schema) {
      return NextResponse.json({ error: "Unknown guide-extra kind." }, { status: 400 });
    }
    // Wave 10: normalised to a real tier id, so the cache key below
    // ("ageTier=...") and the moderation gate both use the tier the
    // prompt actually used — an unknown body value used to ride
    // through as-is and key a different cache entry for the same
    // Middle prompt. No profile fallback here: callers use plain
    // fetch with no auth token, so the server has no identity to
    // read a profile with — the tier must arrive in the body
    // (GuideExtras sends the profile tier; HomeworkSubTools sends
    // it when its caller passes one).
    const tier = ageTierById(
      typeof body.ageTier === "string" ? body.ageTier : undefined
    ).id;
    // Scrub student-supplied prompt text before it goes to the model.
    for (const key of ["guideText", "question", "problem", "code", "text", "essay", "rubric", "variable", "concept", "topic", "scenario", "conclusion", "data", "prompt"]) {
      if (typeof body[key] === "string") body[key] = scrubPrompt(body[key] as string);
    }
    // The StudySMART Brain routes guide extras to the Complex tier:
    // these are Homework Help sub-tools, and Homework Help is always
    // Complex per the user's routing rules.
    const serviceTier = dispatch({
      serviceId: "guide-extras",
      taskKind: kind === "hints" ? "hint-nudge" : "homework-help",
      inputLength: JSON.stringify(body).length,
      isEssayGrading: kind === "roast-essay",
    }).tier;
    const models = serviceModels("guide-extras", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    const system = systemFor(kind, body, tier);
    // Identical extra requests are served from the Guide Extras AI's
    // cache — no provider call.
    const cacheKeyInput = `kind=${kind} ageTier=${tier} body=${JSON.stringify(body)}`;
    const cached = await getCached("guide-extras", serviceTier, cacheKeyInput);
    if (cached) {
      return NextResponse.json({ kind, ...(cached as Record<string, unknown>), cached: true });
    }
    slot = await acquireServiceSlot("guide-extras", serviceTier);
    // Wave 16 Job C (Hint Ladder timeout): the model loop below
    // used to have only a per-attempt 20s abort and no overall
    // wall clock — with up to 5 models in the chain, a cold chain
    // could run ~100s behind a 60s Vercel kill while the client
    // sat on a hung "Writing hints…" spinner (Dec 8 re-test).
    // The whole route now answers inside 40s: attempts are cut to
    // the wall remaining.
    //
    // Wave 25 Job C — hints used to try at most the first 2 models
    // of the chain (models.slice(0, 2)): with Pollinations' 45s
    // free-tier cooldown misclassified as non-retryable, a hint
    // that hit it stopped there and returned the raw provider
    // message (Dec 9 re-test: "Free limit reached: 1 reply every
    // 45 seconds per IP"). The classifier now recognises that
    // error, so the loop continues — but only if there ARE more
    // models to try. Hints now walk the whole chain, with a
    // shorter per-attempt cap (three short strings answer in
    // seconds from a healthy provider): two slow 20s attempts
    // used to eat the whole 40s wall before a third provider was
    // ever tried. The wall is unchanged — the route still answers
    // inside 40s — it just spends that budget on more providers
    // instead of two slow ones.
    const startedAt = Date.now();
    // Worksheet = up to 32 scenario questions: 20s attempts timed out
    // and timeout was non-retryable, so chain broke on model 1 -> "AI busy".
    const wsCount = kind === "worksheet" ? ([10,15,20,25,30].includes(Number(body.count)) ? Number(body.count) : 15) : 0;
    const GUIDE_EXTRA_WALL_MS = kind === "worksheet" ? 55000 : 40000;
    const GUIDE_EXTRA_ATTEMPT_MS = kind === "hints" ? 8000 : kind === "worksheet" ? 26000 : 20000;
    const attemptModels = models;
    let lastErr: unknown = null;
    for (const model of attemptModels) {
      if (Date.now() - startedAt >= GUIDE_EXTRA_WALL_MS) break;
      try {
        const { object } = await attemptWithService(
          "guide-extras",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: schema,
              system,
              messages: [{ role: "user", content: "Generate it from the supplied material." }],
              maxTokens: kind === "worksheet" ? Math.min(9000, 2500 + wsCount * 220) : 2048,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(
                Math.min(
                  GUIDE_EXTRA_ATTEMPT_MS,
                  Math.max(1000, GUIDE_EXTRA_WALL_MS - (Date.now() - startedAt))
                )
              ),
            }),
          { isRetryable: isRetryableProviderError }
        );
        if (kind === "worksheet") {
          const qs = (object as { questions?: Array<{ question?: string }> }).questions ?? [];
          if (qs.length !== wsCount + 2 || qs.some((q) => /^true or false/i.test(String(q.question ?? "").trim()))) {
            throw new Error(`worksheet returned ${qs.length} questions, need exactly ${wsCount + 2} open-ended (no True/False) — trying next provider`);
          }
        }
        // Moderation check on the reply — a flagged reply is refused
        // honestly, never silently sanitised.
        const flat = JSON.stringify(object);
        const check = moderateText(flat, tier);
        if (!check.ok) {
          return NextResponse.json(
            { error: `That reply was held back: it tripped the age-appropriate content check (${check.reason}). Try a different topic.` },
            { status: 422 }
          );
        }
        await setCached("guide-extras", serviceTier, cacheKeyInput, object);
        return NextResponse.json({ kind, ...object });
      } catch (err) {
        lastErr = err;
        // Timeout/abort + schema/count misses must walk the chain, not break it.
        if (isOverloadedError(err) || isRetryableProviderError(err) || isTimeoutError(err) || /timed out|timeout|abort|worksheet returned|no object|schema/i.test(err instanceof Error ? err.message : String(err))) continue;
        break;
      }
    }
    // Wave 25 Job C — a chain exhausted by rate limits / overload
    // must say so in StudySMART's own words, never in a provider's
    // raw text: the Dec 9 re-test's hint failure reached the
    // student as Pollinations' "Free limit reached…" verbatim.
    // Any other failure keeps the route's existing message.
    if (isOverloadedError(lastErr) || isTimeoutError(lastErr)) {
      return NextResponse.json({ error: OVERLOADED_MESSAGE }, { status: 503 });
    }
    const message = lastErr instanceof Error ? lastErr.message : "The generator could not respond.";
    return NextResponse.json({ error: message }, { status: 502 });
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    return NextResponse.json({ error: "Could not read that request." }, { status: 400 });
  } finally {
    slot?.release();
  }
}
