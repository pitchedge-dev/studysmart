import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isRetryableProviderError } from "@/lib/providers";
import { getCached, setCached } from "@/lib/ai/cache";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, moderateText, tierForGradeRange, tierGuidance } from "@/lib/ageTier";
import { getSupabaseWithToken } from "@/lib/supabase";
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
  // Per-section AI service (Dec 5): Teacher Material AI — its own
  // cache, queue and 5-deep chain. The slot is released in the
  // finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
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

    // Teacher material is always Complex — targeted practice for a
    // whole class, built from the teacher's weak-concept list.
    const serviceTier = dispatch({
      serviceId: "teacher-material",
      taskKind: "teacher-material",
      inputLength: weakConcepts.join("; ").length,
    }).tier;
    const models = serviceModels("teacher-material", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ ok: false, error: "No AI provider is available right now — check the provider keys and try again." }, { status: 503 });
    }
    const prompt =
      `Write a targeted practice task for a ${className || "class"} that is struggling with these concepts: ${weakConcepts.join("; ")}. ` +
      `The task must practise exactly those concepts — nothing else. ` +
      `Give it a clear title, a short description telling students what to do, and 3–10 practice questions. ` +
      `Questions must be answerable from the concepts listed; do not invent facts, dates, or sources.`;
    // Age tier (Batch 4, B8 — Wave 10): the class level, in priority
    // order — (1) the tier the teacher's client sends, (2) the tier
    // auto-detected from the school's grade range via
    // tierForGradeRange (the designed School Plan path — a class's
    // vocabulary should match its grades, not silently default to
    // Middle because the client sent nothing), (3) Middle. The
    // school read degrades gracefully: an unset grade range, a
    // missing migration, or an RLS denial just falls through to
    // Middle instead of failing the generation.
    const bodyTier =
      typeof body?.ageTier === "string" ? body.ageTier : undefined;
    let tier = ageTierById(bodyTier);
    if (!bodyTier) {
      try {
        const sb = getSupabaseWithToken(token);
        const { data: schoolRow } = (await sb
          ?.from("schools")
          .select("grade_range_min, grade_range_max")
          .eq("id", schoolId)
          .maybeSingle()) ?? {};
        const row = schoolRow as {
          grade_range_min?: number | null;
          grade_range_max?: number | null;
        } | null;
        if (row) {
          tier = ageTierById(
            tierForGradeRange(row.grade_range_min ?? null, row.grade_range_max ?? null)
          );
        }
      } catch {
        // Grade range unreadable — keep the Middle default.
      }
    }
    const tierNote = tierGuidance(tier.id);
    // Identical material requests are served from the Teacher
    // Material AI's cache — the generated task is still saved as a
    // new school task on every request; only the generation is cached.
    const cacheKeyInput = JSON.stringify({
      weakConcepts,
      className,
      ageTier: tier.id,
    });
    const cached = (await getCached(
      "teacher-material",
      serviceTier,
      cacheKeyInput
    )) as z.infer<typeof AiMaterialSchema> | null;
    let generated: z.infer<typeof AiMaterialSchema> | null = cached;
    let lastError: unknown = null;
    if (!generated) {
      slot = await acquireServiceSlot("teacher-material", serviceTier);
    }
    for (const model of models) {
      if (generated) break;
      try {
        const { object } = await attemptWithService(
          "teacher-material",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: AiMaterialSchema,
              system: `You write targeted school practice tasks. Only use the concepts the teacher listed. ${tierNote}`,
              prompt,
              maxTokens: 2000,
            }),
          { isRetryable: isRetryableProviderError }
        );
        generated = object;
        await setCached("teacher-material", serviceTier, cacheKeyInput, object);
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
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    return NextResponse.json({ ok: false, error: "Could not generate AI material right now." }, { status: 500 });
  } finally {
    slot?.release();
  }
}
