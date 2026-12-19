import { NextRequest, NextResponse } from "next/server";
import { generateText, type CoreMessage } from "ai";
import { SOCRATIC_SYSTEM, runWithFailover, safetyFilter, tierLabel, type TutorTier } from "@/lib/tutorRouter";
import { dispatch } from "@/lib/ai/dispatcher";
import { attemptWithService, serviceModels } from "@/lib/ai/run";
import { isRetryableProviderError, modelLabel } from "@/lib/gemini";
import { chatAttemptCapMs, CHAT_TOTAL_BUDGET_MS } from "@/lib/chatFallback";
import { isVisionCapableModel } from "@/lib/homeworkUploads";
export const maxDuration = 60;
// Keys sent by the owner in the request body are used for this call only,
// never stored, logged, or returned. No owner key -> the SAME server
// provider chain Homework Help uses (service "tutor-chat": Gemini ->
// Pollinations -> Sarvam -> Cohere ... via lib/ai/run + lib/providers,
// keys from the env vars already set in Production+Preview). The old
// route made ONE raw gemini-2.5-flash call with maxOutputTokens 220:
// 2.5-flash spends output tokens on thinking, so replies came back
// empty ("empty reply" -> "tutor is busy") and there was no fallback
// provider when that single model was busy/quota'd.
type Msg = { role: "user" | "assistant"; content: string };
async function callOwnerProvider(tier: TutorTier, messages: Msg[], image?: string) {
  const key = tier.key;
  if (!key) throw new Error("not-connected");
  if ((tier.provider || "gemini") === "openai") {
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: "gpt-4o-mini", max_tokens: 400, messages: [{ role: "system", content: SOCRATIC_SYSTEM },
        ...messages.slice(0, -1),
        { role: "user", content: image?.startsWith("data:image")
          ? [{ type: "text", text: messages[messages.length - 1]?.content ?? "" }, { type: "image_url", image_url: { url: image } }]
          : messages[messages.length - 1]?.content ?? "" }] }),
    });
    if (!r.ok) throw new Error(`provider ${r.status}`);
    const j = await r.json(); return j.choices?.[0]?.message?.content ?? "";
  }
  const parts: unknown[] = [{ text: `${SOCRATIC_SYSTEM}\n\nConversation:\n${messages.map(m => `${m.role}: ${m.content}`).join("\n")}\nTutor:` }];
  if (image?.startsWith("data:image")) parts.push({ inlineData: { mimeType: image.slice(5, image.indexOf(";")), data: image.split(",")[1] } });
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent", {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    // thinkingBudget 0 + a real token budget: with thinking on and a
    // 220-token cap the model returned no visible text at all.
    body: JSON.stringify({ contents: [{ parts }], generationConfig: { maxOutputTokens: 1024, temperature: 0.7, thinkingConfig: { thinkingBudget: 0 } } }),
  });
  if (!r.ok) throw new Error(`provider ${r.status}`);
  const j = await r.json(); return j.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
}
/** StudySMART server tier: walk the tutor-chat chain like /api/chat. */
async function callServerChain(messages: Msg[], image?: string) {
  const hasImage = !!image?.startsWith("data:image");
  const tier = dispatch({ serviceId: "tutor-chat", taskKind: "homework-help",
    inputLength: messages.reduce((n, m) => n + m.content.length, 0), hasImage }).tier;
  const models = serviceModels("tutor-chat", { tier });
  if (!models.length) throw new Error("not-connected");
  const startedAt = Date.now();
  let lastErr: unknown = new Error("empty reply");
  for (const model of models) {
    const remaining = CHAT_TOTAL_BUDGET_MS - (Date.now() - startedAt);
    if (remaining <= 0) break;
    const label = modelLabel(model);
    const sees = hasImage && isVisionCapableModel(label);
    const core: CoreMessage[] = messages.map((m, i) => {
      if (!hasImage || i !== messages.length - 1 || m.role !== "user") return { role: m.role, content: m.content } as CoreMessage;
      if (!sees) return { role: "user", content: `${m.content}\n\n(Note: the student attached a homework image, but you cannot see images. Say so honestly and ask them to read the problem aloud or type it.)` } as CoreMessage;
      return { role: "user", content: [{ type: "text", text: m.content }, { type: "image", image }] } as CoreMessage;
    });
    try {
      const { text } = await attemptWithService("tutor-chat", tier, model, () =>
        generateText({ model, system: SOCRATIC_SYSTEM, messages: core, maxTokens: 600, maxRetries: 0,
          abortSignal: AbortSignal.timeout(Math.min(chatAttemptCapMs(label), remaining)) }),
        { isRetryable: isRetryableProviderError });
      if (text?.trim()) return { text: safetyFilter(text), tier: tierLabel("studysmart"), latencyMs: Date.now() - startedAt };
      lastErr = new Error("empty reply");
    } catch (e) { lastErr = e; /* next provider in the chain */ }
  }
  throw lastErr;
}
export async function POST(req: NextRequest) {
  try {
    const b = await req.json();
    const messages: Msg[] = (Array.isArray(b.messages) ? b.messages : []).slice(-12)
      .filter((m: { content?: unknown }) => typeof m?.content === "string")
      .map((m: { role?: string; content: string }) => ({ role: m.role === "assistant" ? "assistant" as const : "user" as const, content: m.content.slice(0, 2000) }));
    if (!messages.length) return NextResponse.json({ error: "Say something to your tutor first." }, { status: 400 });
    const image = typeof b.image === "string" ? b.image.slice(0, 2_000_000) : undefined;
    const ownerTiers: TutorTier[] = [];
    for (const id of ["primary", "backup1", "backup2"] as const) {
      const k = b.keys?.[id];
      if (k?.key) ownerTiers.push({ id, label: tierLabel(id), provider: k.provider, key: String(k.key) });
    }
    if (ownerTiers.length) {
      try { return NextResponse.json(await runWithFailover(ownerTiers, t => callOwnerProvider(t, messages, image), 20000)); }
      catch { /* owner tiers exhausted -> StudySMART server chain below */ }
    }
    return NextResponse.json(await callServerChain(messages, image));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "error";
    return NextResponse.json({ error: msg === "not-connected" ? "AI tutor not connected yet — add an API key in API Keys & Failover Settings." : "Your tutor is busy right now — try again in a moment.", notConnected: msg === "not-connected" }, { status: 502 });
  }
}
