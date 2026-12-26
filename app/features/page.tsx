import type { Metadata } from "next";
import FeaturesDirectory from "@/components/FeaturesDirectory";

export const metadata: Metadata = {
  title: "All Features | StudySMART",
  description:
    "Everything StudySMART offers in one place: study guides, Battle Arena, AI Tutor, calculator, your pet, music studio, friends, tasks and more — grouped by what you are trying to do.",
  alternates: { canonical: "/features" },
};

export default function Page() {
  return <FeaturesDirectory />;
}
