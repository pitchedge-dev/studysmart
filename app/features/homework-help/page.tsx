import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import FeaturePage from "@/components/FeaturePage";
export const metadata: Metadata = pageMeta("Homework Help — AI Video & AI Text Assistance | StudySMART", "Homework help that teaches: step-by-step hints, worked examples above test level, a graphing calculator, AI Video and AI Text Assistance — free for students to start.", "/features/homework-help");
export default function Page() {
  return <FeaturePage h1="Homework Help" intro="Get unstuck without cheating. StudySMART explains the step you're missing, shows a worked example, and checks you can do the next one alone." bullets={["Hint ladders: small nudge first, full reasoning when you need it",
    "Above-test examples so classwork feels manageable",
    "One big toggle: AI Video to talk face-to-face, AI Text Assistance to chat",
    "Parents and teachers see real progress, not copied answers"]} />;
}
