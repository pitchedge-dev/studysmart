"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { GraduationCap } from "lucide-react";
import type { GenerateResult } from "@/app/page";
import { finalTestTargetCount, saveLocalGuideForFinalTest } from "@/lib/finalTest";

/**
 * Graded Final Test card (Dec 1–3 mega-spec, item 7; Dec 5 fix —
 * the button was missing from the inline Study Hub guide view,
 * where the live test found no "Graded Final Test" link at all).
 *
 * Sits right after the practice quiz (and, in the inline view,
 * after the printable worksheet). A saved guide links straight to
 * /final-test/[id]; an unsaved in-session guide (signed-out
 * generation) stashes the guide in this tab's sessionStorage and
 * opens /final-test/local-<hash> instead — the test page reads it
 * back from there, so the button works without an account. The
 * card says so honestly instead of linking nowhere.
 */
export default function FinalTestCard({
  guideId,
  result,
}: {
  /** Saved Supabase row id, or null for an unsaved in-session guide. */
  guideId: string | null;
  result: GenerateResult;
}) {
  const router = useRouter();
  // One guide is one topic: the promised count is exactly 20
  // (lib/finalTest.ts finalTestTargetCount), however many
  // modules the guide has — Wave 37 Job A: a 3-module guide was
  // promised 25 here while the page served 20. The card and
  // the page read the same target, so they cannot disagree.
  const questionCount = finalTestTargetCount(result);

  function startLocalTest() {
    const id = saveLocalGuideForFinalTest(result);
    if (id) router.push(`/final-test/${id}`);
  }

  return (
    <div className="card p-5 sm:p-6">
      <h2 className="text-base font-bold tracking-tight text-ink-900">Graded Final Test</h2>
      <p className="mt-1 text-sm leading-relaxed text-ink-600">
        A timed {questionCount}-question open-ended final test at 1.2× above-test intensity — rubric-graded step by step, letter grade,
        breakdown, and every question explained afterwards.
      </p>
      {guideId ? (
        <Link href={`/final-test/${guideId}`} className="btn-primary mt-3 inline-flex">
          <GraduationCap className="h-4 w-4" /> Take the graded final test
        </Link>
      ) : (
        <button type="button" onClick={startLocalTest} className="btn-primary mt-3 inline-flex">
          <GraduationCap className="h-4 w-4" /> Take the graded final test
        </button>
      )}
      {!guideId && (
        <p className="mt-2 text-xs leading-relaxed text-ink-400">
          This guide isn&apos;t saved to an account yet, so the test runs from this tab — sign in to save the guide
          and retake it anytime.
        </p>
      )}
    </div>
  );
}
