import type { Metadata } from "next";
import TeacherDemo from "@/components/TeacherDemo";

export const metadata: Metadata = {
  title: "Teacher Demo — See StudySMART in 60 Seconds",
  description:
    "No signup: a guided 60-second tour of a labelled sample StudySMART classroom — roster, assigning guides, student progress, Battle Arena and the school admin view.",
};

export default function DemoPage() {
  return <TeacherDemo />;
}
