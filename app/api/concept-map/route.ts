import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getModelsFor,
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";

export const maxDuration = 60;

/**
 * Diagram & concept-map generator (Dec 1–3 mega-spec, item 20):
 * given a guide's concepts, return a small node/edge map the client
 * renders as an SVG diagram. Nodes and edges come ONLY from the
 * concepts supplied — the model arranges them and labels the
 * relationships, it never adds a concept the guide does not have.
 * Capped at 12 nodes so the diagram stays readable.
 */

const ConceptMapSchema = z.object({
  nodes: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        detail: z.string(),
      })
    )
    .min(2)
    .max(12),
  edges: z
    .array(
      z.object({
        from: z.string(),
        to: z.string(),
        label: z.string(),
      })
    )
    .max(20),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { guideTitle, concepts } = body as {
      guideTitle?: string;
      concepts?: Array<{ title?: string; definition?: string }>;
    };
    const list = (Array.isArray(concepts) ? concepts : [])
      .filter((c) => c && typeof c.title === "string" && c.title.trim())
      .slice(0, 12);
    if (list.length < 2) {
      return NextResponse.json(
        { error: "A concept map needs at least 2 concepts from the guide." },
        { status: 400 }
      );
    }
    const models = getModelsFor("guides");
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    const conceptText = list
      .map((c, i) => `${i + 1}. ${c.title}${c.definition ? ` — ${c.definition}` : ""}`)
      .join("\n");
    const system =
      `You build a concept map from the concepts below (guide: "${typeof guideTitle === "string" && guideTitle.trim() ? guideTitle : "study guide"}"). ` +
      `Return nodes (one per concept, id = its number as a string, label = the concept title, detail = one short phrase saying what it is) and edges (from/to are node ids; label = the relationship in 1–4 words, e.g. "causes", "is a type of", "needs"). ` +
      `Use ONLY the concepts listed — never add a concept, and never invent a relationship the concepts do not support. Keep edges to the clearest relationships (at most 20). ` +
      `Concepts:\n${conceptText}`;
    let lastErr: unknown = null;
    for (const model of models.slice(0, 3)) {
      try {
        const { object } = await generateObjectSafe({
          model,
          zodSchema: ConceptMapSchema,
          system,
          messages: [{ role: "user", content: "Build the concept map." }],
          maxTokens: 2048,
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(15000),
        });
        // Drop edges that point at nodes that do not exist — a broken
        // edge is worse than a missing one.
        const ids = new Set(object.nodes.map((n) => n.id));
        return NextResponse.json({
          nodes: object.nodes,
          edges: object.edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to),
        });
      } catch (err) {
        lastErr = err;
        if (isOverloadedError(err) || isRetryableProviderError(err)) continue;
        break;
      }
    }
    console.error("[/api/concept-map] all attempts failed:", lastErr);
    return NextResponse.json(
      { error: "Couldn't build the concept map right now — the AI providers didn't answer. Try again in a moment." },
      { status: 502 }
    );
  } catch (err) {
    console.error("[/api/concept-map] error:", err);
    return NextResponse.json({ error: "Couldn't build the concept map right now." }, { status: 500 });
  }
}
