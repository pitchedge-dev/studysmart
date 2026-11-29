import { NextRequest, NextResponse } from "next/server";
import { generateText } from "ai";
import {
  getModelsFor,
  isOverloadedError,
  MISSING_KEY_MESSAGE,
  modelLabel,
  OVERLOADED_MESSAGE,
} from "@/lib/gemini";
import { buildChatSystemPrompt } from "@/lib/homeworkTutor";

export const maxDuration = 60;

type ChatMessage = { role: "user" | "assistant"; content: string };

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { messages, studyGuide, context, hintMode, homeworkMode } = body as {
      messages?: ChatMessage[];
      studyGuide?: string;
      context?: string;
      hintMode?: boolean;
      /** Homework Help: strict hint-first mode — never just gives the
       *  answer (see lib/homeworkTutor.ts). Wins over hintMode. */
      homeworkMode?: boolean;
    };

    if (!Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json(
        { error: "Provide at least one message." },
        { status: 400 }
      );
    }

    // Chat routes to the chat category: Groq first (fastest replies),
    // then Gemini Lite, then OpenRouter.
    const models = getModelsFor("chat");
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }

    const guideContext =
      typeof studyGuide === "string" && studyGuide.trim().length > 0
        ? `Here is the student's current study guide. Use it as the context for your answers, rewrites, and explanations:\n\n${studyGuide}`
        : "No study guide has been generated yet. Answer from the conversation and any extra context provided.";

    const extraContext =
      typeof context === "string" && context.trim().length > 0
        ? `\n\nAdditional context for this question (for example, the quiz question and the answer the student picked):\n${context}`
        : "";

    const system = buildChatSystemPrompt({
      guideContext,
      extraContext,
      hintMode,
      homeworkMode,
    });

    // Walk the model fallback chain — each model tried at most once.
    // Chat replies are short: a model that has not answered in 8s
    // is hanging. The total budget below guarantees the route always
    // answers with its own JSON before the 60s wall — and every
    // attempt's cap is clamped to the time left, so an attempt
    // started with 3s of budget left gets a 3s cap, never a full 8s.
    // Five live models x 8s = 40s, so the whole live chain fits
    // inside the 42s budget; a hanging model can no longer eat the
    // wall and strand the models after it (the 2026-11-28 fix's 12s
    // cap x 4 attempts = 48s meant Gemini 3.8, last in the chain,
    // was never reached when the first attempts hung).
    //
    // The loop NEVER stops early on an error's shape. It used to
    // break out when isRetryableProviderError(err) was false — but
    // that classifier matches substrings of the error MESSAGE, and
    // the AI SDK's APICallError keeps the HTTP status in a separate
    // statusCode property that never appears in the message: a
    // provider 500 ("Internal Server Error"), 502 ("Bad Gateway"),
    // 404 ("Not Found") or a plain network failure ("fetch failed")
    // matches NO pattern, so the chain died on the FIRST provider
    // without ever trying the rest. That is the 2026-11-29 tutor
    // failure: Pollinations (then first in the chain) failed that
    // way on ~half the questions and the route returned 500 having
    // tried one model — and the client's one retry hit the same
    // first provider again. For plain-text chat there is no "our
    // request is bad" failure — the messages array is validated
    // above — so every provider error just means "try the next
    // model". The shared classifier is left untouched (other routes
    // depend on it); this route simply does not use it.
    const CHAT_ATTEMPT_MS = 8000;
    const CHAT_TOTAL_BUDGET_MS = 42000;
    const startedAt = Date.now();
    let lastErr: unknown = null;
    for (const model of models) {
      const remaining = CHAT_TOTAL_BUDGET_MS - (Date.now() - startedAt);
      if (remaining <= 0) break;
      try {
        const { text } = await generateText({
          model,
          system,
          messages: messages.map((m) => ({
            role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
            content: m.content,
          })),
          maxTokens: 2048,
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(
            Math.min(CHAT_ATTEMPT_MS, remaining)
          ),
        });
        return NextResponse.json({ reply: text });
      } catch (err) {
        lastErr = err;
        console.error(
          `[/api/chat] attempt failed (${modelLabel(model)}):`,
          err
        );
      }
    }

    if (isOverloadedError(lastErr)) {
      return NextResponse.json(
        { error: OVERLOADED_MESSAGE },
        { status: 503 }
      );
    }
    throw lastErr;
  } catch (err) {
    console.error("[/api/chat] error:", err);
    return NextResponse.json(
      { error: "The tutor could not respond. Please try again." },
      { status: 500 }
    );
  }
}
