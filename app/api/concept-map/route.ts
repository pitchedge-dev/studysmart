import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { getCached, setCached } from "@/lib/ai/cache";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, moderateText, tierGuidance } from "@/lib/ageTier";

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
  // Per-section AI service (Dec 5): Concept Map AI — its own cache,
  // queue and 5-deep chain. The slot is released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const { guideTitle, concepts, ageTier } = body as {
      guideTitle?: string;
      concepts?: Array<{ title?: string; definition?: string }>;
      ageTier?: string;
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
    // The StudySMART Brain decides the tier from the concepts'
    // combined length: a short list goes Easy, a long one Complex.
    const serviceTier = dispatch({
      serviceId: "concept-map",
      inputLength: list.reduce(
        (n, c) => n + (c.title?.length ?? 0) + (c.definition?.length ?? 0),
        0
      ),
    }).tier;
    const models = serviceModels("concept-map", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    const conceptText = list
      .map((c, i) => `${i + 1}. ${c.title}${c.definition ? ` — ${c.definition}` : ""}`)
      .join("\n");
    // Age tier (Batch 4, B8): wording instruction + tutor tone.
    // Defaults to Middle when the client sends none.
    const tier = ageTierById(ageTier);
    const tierNote = tierGuidance(tier.id);
    const system =
      `You build a concept map from the concepts below (guide: "${typeof guideTitle === "string" && guideTitle.trim() ? guideTitle : "study guide"}"). ` +
      `Return nodes (one per concept, id = its number as a string, label = the concept title, detail = one short phrase saying what it is) and edges (from/to are node ids; label = the relationship in 1–4 words, e.g. "causes", "is a type of", "needs"). ` +
      `Use ONLY the concepts listed — never add a concept, and never invent a relationship the concepts do not support. Keep edges to the clearest relationships (at most 20). ` +
      `${tierNote} ` +
      `Concepts:\n${conceptText}`;
    // Identical map requests are served from the Concept Map AI's
    // cache — no provider call.
    const cacheKeyInput = JSON.stringify({
      guideTitle: typeof guideTitle === "string" ? guideTitle.trim() : "",
      concepts: list.map((c) => ({
        title: c.title?.trim() ?? "",
        definition: c.definition?.trim() ?? "",
      })),
      ageTier: tier.id,
    });
    const cached = (await getCached(
      "concept-map",
      serviceTier,
      cacheKeyInput
    )) as Record<string, unknown> | null;
    if (cached) {
      return NextResponse.json({ ...cached, cached: true });
    }
    slot = await acquireServiceSlot("concept-map", serviceTier);
    let lastErr: unknown = null;
    for (const model of models) {
      try {
        const { object } = await attemptWithService(
          "concept-map",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: ConceptMapSchema,
              system,
              messages: [{ role: "user", content: "Build the concept map." }],
              maxTokens: 2048,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(15000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        // Drop edges that point at nodes that do not exist — a broken
        // edge is worse than a missing one.
        const ids = new Set(object.nodes.map((n) => n.id));
        const edges = object.edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
        // Moderation gate (same pattern as /api/generate): a flagged
        // map is refused honestly, never shown.
        const check = moderateText(JSON.stringify({ nodes: object.nodes, edges }), tier.id);
        if (!check.ok) {
          return NextResponse.json(
            { error: "That concept map was held back: it tripped the age-appropriate content check." },
            { status: 422 }
          );
        }
        const payload = {
          nodes: object.nodes,
          edges,
        };
        await setCached("concept-map", serviceTier, cacheKeyInput, payload);
        return NextResponse.json(payload);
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
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/concept-map] error:", err);
    return NextResponse.json({ error: "Couldn't build the concept map right now." }, { status: 500 });
  } finally {
    slot?.release();
  }
}
