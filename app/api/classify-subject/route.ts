import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isOverloadedError, isRetryableProviderError, MISSING_KEY_MESSAGE } from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { scrubPrompt } from "@/lib/ageTier";
import { acquireServiceSlot, attemptWithService, serviceErrorResponse, serviceModels } from "@/lib/ai/run";
import { autoClassifySubject, SUBJECT_TAGS } from "@/lib/subjectClassifier";
export const maxDuration = 60;
const Body = z.object({ title: z.string().max(500).optional(), text: z.string().max(4000).optional(), kind: z.string().max(30).optional() });
const Out = z.object({ subject_tag: z.enum(SUBJECT_TAGS), subtopic: z.string().max(60) });
export async function POST(req: NextRequest) {
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "title/text required" }, { status: 400 });
    const local = autoClassifySubject(parsed.data as never);
    if (local.confidence >= 0.6) return NextResponse.json({ subject_tag: local.subject_tag, subtopic: local.subtopic, source: "rules" });
    const models = serviceModels("teacher-material", { tier: "easy" as never });
    if (!models.length) return NextResponse.json({ subject_tag: local.subject_tag, subtopic: local.subtopic, source: "rules", note: MISSING_KEY_MESSAGE });
    slot = await acquireServiceSlot("teacher-material", "easy" as never);
    for (const model of models) {
      try {
        const { object } = await attemptWithService("teacher-material", "easy" as never, model, () =>
          generateObjectSafe({ model, zodSchema: Out, system: `Classify school study material into exactly one subject_tag from: ${SUBJECT_TAGS.join(", ")}. Give a short subtopic like "Biology" or "Algebra".`, messages: [{ role: "user", content: scrubPrompt(`${parsed.data.title ?? ""}\n${parsed.data.text ?? ""}`) }], maxTokens: 200, maxRetries: 0, abortSignal: AbortSignal.timeout(15000) }),
          { isRetryable: isRetryableProviderError });
        return NextResponse.json({ ...object, source: "ai" });
      } catch (e) { if (isOverloadedError(e) || isRetryableProviderError(e)) continue; break; }
    }
    return NextResponse.json({ subject_tag: local.subject_tag, subtopic: local.subtopic, source: "rules" });
  } catch (err) { const b = serviceErrorResponse(err); if (b) return b; return NextResponse.json({ error: "bad request" }, { status: 400 }); }
  finally { slot?.release(); }
}
