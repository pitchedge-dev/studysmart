import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { isRetryableProviderError } from "@/lib/gemini";
import { ageTierById, moderateText, scrubPrompt, tierGuidance } from "@/lib/ageTier";
import { dispatch } from "@/lib/ai/dispatcher";
import { attemptWithService, serviceModels } from "@/lib/ai/run";
import {
  parseWikipediaSources,
  researchPrompt,
  wikipediaResearchUrl,
} from "@/lib/researchHelp";

export const maxDuration = 60;

/**
 * Wave 116 — Research Help (Homework section).
 * Real sources first (Wikipedia API), then a grounded synthesis
 * that may only cite those sources. No sources → honest empty
 * result, never an invented answer.
 */

const SCHEMA = z.object({
  summary: z.string().min(40).max(1600),
  keyPoints: z.array(z.string().min(10).max(400)).min(3).max(6),
  researchQuestions: z.array(z.string().min(10).max(240)).min(2).max(4),
  outline: z.array(z.string().min(5).max(240)).min(3).max(6),
});

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const question = scrubPrompt(
      typeof body.question === "string" ? body.question.trim().slice(0, 300) : ""
    );
    if (question.length < 4) {
      return NextResponse.json(
        { error: "Type a research question or topic first — for example, “Why is the sky blue?”" },
        { status: 400 }
      );
    }
    const tier = ageTierById(
      typeof body.ageTier === "string" ? body.ageTier : undefined
    ).id;

    // 1. Real sources from Wikipedia's public API.
    let sources: ReturnType<typeof parseWikipediaSources> = [];
    try {
      const wiki = await fetch(wikipediaResearchUrl(question), {
        headers: { "User-Agent": "StudySMART Research Help (educational)" },
        signal: AbortSignal.timeout(10000),
      });
      if (wiki.ok) sources = parseWikipediaSources(await wiki.json());
    } catch {
      sources = [];
    }
    if (!sources.length) {
      return NextResponse.json({
        question,
        sources: [],
        summary: null,
        message:
          "No reliable sources found for that yet. Try rewording it with the key terms — for example, add the subject or the time period.",
      });
    }

    // 2. Grounded synthesis over those sources only.
    const serviceTier = dispatch({
      serviceId: "homework-tools",
      taskKind: "homework-help",
      inputLength: question.length,
    }).tier;
    const models = serviceModels("homework-tools", { tier: serviceTier });
    const system = `${tierGuidance(tier)}\n\nYou are Research Help inside Homework Help. You teach a student to research properly: summarise only from the supplied sources with [n] citations, pull out key points, suggest sharper research questions, and give an outline they can write from themselves. Never write their essay for them.`;
    const startedAt = Date.now();
    let lastErr: unknown = null;
    for (const model of models) {
      if (Date.now() - startedAt >= 40000) break;
      try {
        const { object } = await attemptWithService(
          "homework-tools",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: SCHEMA,
              system,
              messages: [{ role: "user", content: researchPrompt(question, sources) }],
              maxTokens: 1400,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(
                Math.max(4000, 40000 - (Date.now() - startedAt))
              ),
            }),
          { isRetryable: isRetryableProviderError }
        );
        const check = moderateText(JSON.stringify(object), tier);
        if (!check.ok) {
          return NextResponse.json(
            { error: `That reply was held back by the age-appropriate content check (${check.reason}). Try a different topic.` },
            { status: 422 }
          );
        }
        return NextResponse.json({
          question,
          sources: sources.map(({ title, url }) => ({ title, url })),
          ...object,
        });
      } catch (e) {
        lastErr = e;
      }
    }
    // Sources are real even if synthesis is busy — return them so
    // the student can still research, and say so honestly.
    return NextResponse.json({
      question,
      sources: sources.map(({ title, url }) => ({ title, url })),
      summary: null,
      message:
        "Found real sources below, but the summary writer is busy right now. Open a source to start reading, then try again in a moment for the summary.",
      detail: lastErr instanceof Error ? lastErr.message.slice(0, 120) : undefined,
    });
  } catch {
    return NextResponse.json(
      { error: "Research Help could not run just now — try again in a moment." },
      { status: 502 }
    );
  }
}
