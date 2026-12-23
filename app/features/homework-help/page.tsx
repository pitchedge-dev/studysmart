import type { Metadata } from "next";
import FeaturePage from "@/components/FeaturePage";
export const metadata: Metadata = {
  title: "AI Homework Helper — Hints, Not Answers | StudySMART",
  description: "Homework help that teaches: step-by-step hints, worked examples above test level, a graphing calculator, and a live tutor — free for students to start.",
  alternates: { canonical: "/features/homework-help" },
};
export default function Page() {
  return <FeaturePage h1="Homework Help That Teaches" intro="Get unstuck without cheating. StudySMART explains the step you're missing, shows a worked example, and checks you can do the next one alone." bullets={["Hint ladders: small nudge first, full reasoning when you need it",
    "Above-test examples so classwork feels manageable",
    "Built-in graphing calculator and live tutor call",
    "Parents and teachers see real progress, not copied answers"]} />;
}
