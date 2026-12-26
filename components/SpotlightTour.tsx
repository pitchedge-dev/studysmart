"use client";
/**
 * Wave 69: the old 3-step card modal is replaced by the guided
 * spotlight tour (components/GuidedTour.tsx) — one first-run
 * experience that points at real elements. Kept as a re-export
 * so app/layout.tsx mounting stays untouched.
 */
export { default } from "@/components/GuidedTour";
