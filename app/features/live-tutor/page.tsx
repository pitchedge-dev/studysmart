import type { Metadata } from "next";
import FeaturePage from "@/components/FeaturePage";
export const metadata: Metadata = {
  title: "Live 1-on-1 AI Video Tutor — Socratic Homework Help | StudySMART",
  description: "A live AI tutor call that asks questions instead of giving answers. Show your homework on camera, talk it through, and actually learn it — built for students, free to start.",
  alternates: { canonical: "/features/live-tutor" },
};
export default function Page() {
  return <FeaturePage h1="Live 1-on-1 AI Video Tutor" intro="Stuck on homework? Start a live tutor call. StudySMART's tutor sees your work, asks the right questions, and guides you to the answer yourself — it never just does it for you." bullets={["Socratic by design: questions and hints, never copy-paste answers",
    "Show homework on camera or upload a snapshot",
    "Talk naturally with voice, or type — your choice",
    "Works above test level, so the real test feels easier"]} />;
}
