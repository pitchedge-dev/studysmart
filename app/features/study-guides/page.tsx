import type { Metadata } from "next";
import FeaturePage from "@/components/FeaturePage";
export const metadata: Metadata = {
  title: "AI Study Guide Generator & 60-Second Brain Dump | StudySMART",
  description: "Turn notes, textbook photos, or any topic into an active-recall study guide with 20+ practice questions, hints instead of answers, and a 60-Second Brain Dump that highlights what you forgot.",
  alternates: { canonical: "/features/study-guides" },
};
export default function Page() {
  return <FeaturePage h1="AI Study Guide Generator & 60-Second Brain Dump" intro="Turn notes, textbook photos, or any topic into an active-recall study guide with 20+ practice questions, hints instead of answers, and a 60-Second Brain Dump that highlights what you forgot." bullets={["Upload photos of notes or type a topic — guides generate on demand, never premade",
    "20+ questions per guide including multi-step application questions",
    "Hint-only guidance: learn it, don't copy it",
    "60-Second Brain Dump shows your blind spots in yellow"]} />;
}
