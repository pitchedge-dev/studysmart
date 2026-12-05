import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getModelsFor } from "@/lib/providers";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, moderateText, tierGuidance } from "@/lib/ageTier";
import { createSchoolTask, getMySchoolMembership } from "@/lib/schoolSupabase";

/**
 * POST /api/school/ai-material { schoolId, userId, accessToken,
 *   weakConcepts[], className?, dueDate?, hintOnly? }
 *
 * AI material generator (school-admin section c): a teacher picks the
 * concepts their class is actually struggling with (from the tracker —
 * real guide_errors rows, never invented), and the provider chain
 * generates a targeted practice task for those concepts. The generated
 * task is saved as a school_tasks row (hint_only respected) — the
 * teacher reviews it in /school-admin before students ever see it.
 * Generation uses the same provider fallback chain as /api/generate;
 * when every provider fails, the route says so honestly (503) instead
 * of returning invented material.
 */
export const maxDuration = 60;

const AiMaterialSchema = z.object({
  title: z.string().min(1).max(120),
  description: z.string().min(1).max(2000),
  questions: z.array(z.string().min(1)).min(3).max(10),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const schoolId = typeof body?.schoolId === "string" ? body.schoolId : "";
    const userId = typeof body?.userId === "string" ? body.userId : "";
    const token =
      typeof body?.accessToken === "string" && body.accessToken.trim()
        ? body.accessToken.trim()
        : null;
    const weakConcepts = Array.isArray(body?.weakConcepts)
      ? (body.weakConcepts as unknown[]).filter((c): c is string => typeof c === "string" && c.trim().length > 0).slice(0, 10)
      : [];
    const className = typeof body?.className === "string" ? body.className : "";
    const dueDate = typeof body?.dueDate === "string" ? body.dueDate : null;
    const hintOnly = body?.hintOnly === true;
    const calculatorPermission =
      body?.calculatorPermission === "scientific" || body?.calculatorPermission === "none"
        ? body.calculatorPermission
        : "full";
    if (!schoolId || !userId || weakConcepts.length === 0) {
      return NextResponse.json({ ok: false, error: "schoolId, userId and at least one weak concept are required." }, { status: 400 });
    }
    const membership = await getMySchoolMembership(schoolId, userId);
    if (!membership || membership.status !== "approved" || membership.role === "student") {
      return NextResponse.json({ ok: false, error: "Only your school's teachers or admin can generate AI material." }, { status: 403 });
    }

    const models = getModelsFor("guides");
    if (models.length === 0) {
      return NextResponse.json({ ok: false, error: "No AI provider is available right now — check the provider keys and try again." }, { status: 503 });
    }
    const prompt =
      `Write a targeted practice task for a ${className || "class"} that is struggling with these concepts: ${weakConcepts.join("; ")}. ` +
      `The task must practise exactly those concepts — nothing else. ` +
      `Give it a clear title, a short description telling students what to do, and 3–10 practice questions. ` +
      `Questions must be answerable from the concepts listed; do not invent facts, dates, or sources.`;
    // Age tier (Batch 4, B8): the class level, when the teacher's
    // client sends it — wording instruction + tutor tone. Defaults
    // to Middle when none is sent.
    const tier = ageTierById(
      typeof body?.ageTier === "string" ? body.ageTier : undefined
    );
    const tierNote = tierGuidance(tier.id);
    let generated: z.infer<typeof AiMaterialSchema> | null = null;
    let lastError: unknown = null;
    for (const model of models) {
      try {
        const { object } = await generateObjectSafe({
          model,
          zodSchema: AiMaterialSchema,
          system: `You write targeted school practice tasks. Only use the concepts the teacher listed. ${tierNote}`,
          prompt,
          maxTokens: 2000,
        });
        generated = object;
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!generated) {
      return NextResponse.json(
        { ok: false, error: `AI generation failed on every provider (${lastError instanceof Error ? lastError.message : "unknown error"}). Nothing was created — try again.` },
        { status: 503 }
      );
    }
    // Moderation gate (same pattern as /api/generate): check the
    // generated task BEFORE it is saved as a school task — a flagged
    // task is refused honestly, never stored or shown to students.
    const check = moderateText(JSON.stringify(generated), tier.id);
    if (!check.ok) {
      return NextResponse.json(
        { ok: false, error: "That material was held back: it tripped the age-appropriate content check. Try different concepts." },
        { status: 422 }
      );
    }
    const task = await createSchoolTask(
      {
        school_id: schoolId,
        created_by: userId,
        title: generated.title,
        description: `${generated.description}\n\nPractice questions:\n${generated.questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}`,
        class_name: className,
        due_date: dueDate,
        hint_only: hintOnly,
        guide_id: null,
        calculator_permission: calculatorPermission,
      },
      token
    );
    if (!task) {
      return NextResponse.json({ ok: false, error: "The material was generated but could not be saved as a task." }, { status: 500 });
    }
    return NextResponse.json({ ok: true, task });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not generate AI material right now." }, { status: 500 });
  }
}
