import { NextRequest, NextResponse } from "next/server";
import { SOCRATIC_SYSTEM, runWithFailover, tierLabel, type TutorTier } from "@/lib/tutorRouter";
export const maxDuration = 60;
// Keys sent by the owner in the request body are used for this call only,
// never stored, logged, or returned. No key -> StudySMART server key if set.
async function callProvider(tier: TutorTier, messages: { role: string; content: string }[], image?: string) {
  const key = tier.key || process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if (!key) throw new Error("not-connected");
  if ((tier.provider || "gemini") === "openai") {
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: "gpt-4o-mini", max_tokens: 220, messages: [{ role: "system", content: SOCRATIC_SYSTEM },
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
    body: JSON.stringify({ contents: [{ parts }], generationConfig: { maxOutputTokens: 220, temperature: 0.7 } }),
  });
  if (!r.ok) throw new Error(`provider ${r.status}`);
  const j = await r.json(); return j.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
}
export async function POST(req: NextRequest) {
  try {
    const b = await req.json();
    const messages = (Array.isArray(b.messages) ? b.messages : []).slice(-12)
      .filter((m: { content?: unknown }) => typeof m?.content === "string")
      .map((m: { role?: string; content: string }) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content.slice(0, 2000) }));
    if (!messages.length) return NextResponse.json({ error: "Say something to your tutor first." }, { status: 400 });
    const tiers: TutorTier[] = [];
    for (const id of ["primary", "backup1", "backup2"] as const) {
      const k = b.keys?.[id];
      if (k?.key) tiers.push({ id, label: tierLabel(id), provider: k.provider, key: String(k.key) });
    }
    tiers.push({ id: "studysmart", label: tierLabel("studysmart"), provider: "gemini" });
    const result = await runWithFailover(tiers, t => callProvider(t, messages, typeof b.image === "string" ? b.image.slice(0, 2_000_000) : undefined));
    return NextResponse.json(result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "error";
    return NextResponse.json({ error: msg === "not-connected" ? "AI tutor not connected yet — add an API key in API Keys & Failover Settings." : "Your tutor is busy right now — try again in a moment.", notConnected: msg === "not-connected" }, { status: 502 });
  }
}
