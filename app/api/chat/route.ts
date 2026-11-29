import { NextRequest, NextResponse } from "next/server";
import { generateText } from "ai";
import {
  getModelsFor,
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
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
    let lastErr: unknown = null;
    for (const model of models) {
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
          abortSignal: AbortSignal.timeout(20000),
        });
        return NextResponse.json({ reply: text });
      } catch (err) {
        lastErr = err;
        console.error("[/api/chat] attempt failed:", err);
        if (!isRetryableProviderError(err)) break;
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
