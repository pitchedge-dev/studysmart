import type { Metadata } from "next";
import FeaturePage from "@/components/FeaturePage";
export const metadata: Metadata = {
  title: "Free Online Desmos-Style Graphing & Scientific Calculator | StudySMART",
  description: "Plot equations, drag variable sliders, and check answers with equivalent-answer grading (1/2 = 0.5) — a free graphing and scientific calculator built into your study workspace.",
  alternates: { canonical: "/features/graphing-calculator" },
};
export default function Page() {
  return <FeaturePage h1="Free Online Desmos-Style Graphing & Scientific Calculator" intro="Plot equations, drag variable sliders, and check answers with equivalent-answer grading (1/2 = 0.5) — a free graphing and scientific calculator built into your study workspace." bullets={["Graph functions with adjustable variable sliders",
    "Scientific calculator for homework and tests",
    "Equivalent answers graded correctly: fractions, decimals, and forms",
    "Pinned floating calculator while you study"]} />;
}
