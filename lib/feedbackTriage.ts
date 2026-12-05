import { generateObjectSafe } from "./safeGenerate";
import { modelLabel } from "./providers";
import { FeedbackTriageSchema } from "./routeSchemas";
import type { z } from "zod";
import { dispatch } from "./ai/dispatcher";
import { attemptWithService, serviceModels } from "./ai/run";
import { isRetryableProviderError } from "./gemini";

/**
 * Feedback triage — the AI that reads every "what should we improve"
 * suggestion and judges it BEFORE anything is built. It never builds
 * anything itself: it only writes a verdict, reasoning, and a suggested
 * implementation onto the feedback row, and Muse reviews the queue
 * (docs/feedback-owner-guide.md). Nothing auto-implements, ever.
 *
 * The prompt is grounded in what StudySMART actually is (read from
 * the repo, not invented): a free study app whose guides are
 * generated on demand from the student's own topic or notes — never
 * hardcoded, never premade; Battle Arena games; friends and group
 * chats; achievements and rewards; Homework Help (a hint-first AI
 * that explains principles instead of giving answers, plus a
 * sketchpad). Its purpose is to help students study and to keep
 * growing the site for students.
 *
 * For each suggestion the triage decides four things, in this order:
 *   1. Is it logical? Does the idea make sense as a feature or change?
 *   2. Is the person serious, or just joking?
 *   3. Does it fit the site's purpose?
 *   4. Would it help students, or help the site grow?
 * A suggestion is worth doing only when all four pass. A joke, an
 * illogical idea, an off-purpose request, or something that would make
 * the site worse is not worth doing — and the reasoning must say
 * plainly which check failed, so Muse can see why at a glance.
 */

export type TriageVerdict =
  | "worth_doing"
  | "not_worth_doing"
  | "needs_more_info";

export type FeedbackTriage = z.infer<typeof FeedbackTriageSchema>;

export const FEEDBACK_TRIAGE_SYSTEM_PROMPT = `You are StudySMART's feedback triage — a smart, logical reviewer that reads suggestions for improving the site and judges them honestly. You never build anything; you only judge, and a person reviews every verdict before anything is implemented.

What StudySMART is: a free study app for students. A student types a topic or pastes their notes, and the app generates a study guide on demand — guides are never hardcoded and never premade. It also has practice quizzes, an AI Tutor, a Battle Arena trivia game, friends and group chats, achievements with certificates, and Homework Help — an AI that gives hints and explains the principles instead of just giving answers, plus a sketchpad to work problems out on. Its purpose is to help students study, and to keep growing into a better study site for students.

For each suggestion, judge four things:
1. LOGICAL — does the idea make sense as a feature or change? Could it actually be built and used?
2. SERIOUS — is the person seriously suggesting this, or just joking? Jokes, memes, absurd requests, and "lol" bait are not serious, even if they sound like a feature.
3. FITS — does it fit what StudySMART is for (studying: guides, practice, games, friends, achievements)? Something that belongs in a different kind of app entirely does not fit, even if it is a good idea on its own.
4. BENEFICIAL — would it help students study better, or help the site grow for students?

Verdict rules:
- worth_doing ONLY when all four pass: logical AND serious AND fits AND beneficial.
- needs_more_info when the idea might fit but is too vague to judge — the suggestion does not say clearly enough what should change.
- not_worth_doing when it is a joke, illogical, off-purpose, or would make the site worse. In reasoning, say plainly which check failed.
- Never invent facts about the person who wrote it, and judge ONLY the text you were given. Never suggest collecting personal data, charging students, or showing students' work to strangers.
- implementation: one concrete, short suggestion for how to build it, in plain words. Empty when the verdict is not_worth_doing.`;

/** One attempt takes at most 15s — triage must not eat the budget. */
const TRIAGE_ATTEMPT_MS = 15000;

/**
 * A rating with no suggestion text has nothing to judge. This verdict
 * is deterministic — no AI call, no provider budget spent — and says so.
 */
export function ratingOnlyTriage(): FeedbackTriage {
  return {
    verdict: "needs_more_info",
    serious: true,
    fitsPurpose: true,
    reasoning:
      "Rating only — no suggestion was written, so there is nothing to judge.",
    implementation: "",
  };
}

/**
 * Mechanical guard on the AI's own verdict — the prompt's rules, as
 * code, so a self-contradictory verdict can never reach the queue:
 * a joke (serious: false) or an off-purpose idea (fitsPurpose: false)
 * can never be "worth doing"; a "worth doing" verdict must name how
 * to build it; a "not worth doing" verdict must not name an
 * implementation. triageSuggestion() treats an inconsistent verdict
 * exactly like a failed attempt and walks on to the next model; if
 * every model contradicts itself, the row stays untriaged.
 */
export function isConsistentTriage(t: FeedbackTriage): boolean {
  if (typeof t.reasoning !== "string" || t.reasoning.trim().length === 0) {
    return false;
  }
  if (t.verdict === "worth_doing") {
    return (
      t.serious === true &&
      t.fitsPurpose === true &&
      typeof t.implementation === "string" &&
      t.implementation.trim().length > 0
    );
  }
  if (t.verdict === "not_worth_doing") {
    return (
      (t.serious === false || t.fitsPurpose === false) &&
      t.implementation.trim().length === 0
    );
  }
  // needs_more_info: the idea might fit but is too vague — no
  // implementation is claimed either way.
  return true;
}

/**
 * Run the triage AI over one suggestion, walking the chat-category
 * fallback chain (fastest first). Returns null when every provider
 * failed — the caller must leave the row untriaged (visible as
 * "awaiting triage") rather than inventing a verdict.
 */
export async function triageSuggestion(args: {
  text: string;
  rating: number;
  topic?: string | null;
}): Promise<FeedbackTriage | null> {
  const text = args.text.trim();
  if (text.length === 0) return ratingOnlyTriage();

  // Per-section AI service (Dec 5): the Feedback AI triages through
  // its own 5-deep chain with per-model breaker + health tracking.
  // No queue slot: triage runs as a background fire-and-forget task
  // after a student submits feedback, never on the student's path.
  // A null return means "leave untriaged" — never an invented verdict.
  const serviceTier = dispatch({
    serviceId: "feedback",
    taskKind: "triage",
    inputLength: text.length,
  }).tier;
  const models = serviceModels("feedback", { tier: serviceTier });
  if (models.length === 0) return null;

  const prompt = [
    `Suggestion (rating ${args.rating} out of 5${args.topic ? `, about "${args.topic}"` : ""}):`,
    `"${text}"`,
  ].join("\n");

  let lastErr: unknown = null;
  for (const model of models) {
    try {
      const { object } = await attemptWithService(
        "feedback",
        serviceTier,
        model,
        () =>
          generateObjectSafe({
            model,
            zodSchema: FeedbackTriageSchema,
            system: FEEDBACK_TRIAGE_SYSTEM_PROMPT,
            prompt,
            maxTokens: 800,
            maxRetries: 0,
            abortSignal: AbortSignal.timeout(TRIAGE_ATTEMPT_MS),
          }),
        { isRetryable: isRetryableProviderError }
      );
      if (!isConsistentTriage(object)) {
        console.error(
          `[feedbackTriage] inconsistent verdict from ${modelLabel(model)} (verdict ${object.verdict}, serious ${object.serious}, fits ${object.fitsPurpose}) — trying the next model`
        );
        continue;
      }
      return object;
    } catch (err) {
      lastErr = err;
      console.error(
        `[feedbackTriage] attempt failed on ${modelLabel(model)}:`,
        err
      );
    }
  }
  console.error("[feedbackTriage] all providers failed:", lastErr);
  return null;
}
