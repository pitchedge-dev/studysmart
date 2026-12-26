import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import TeacherDemo from "@/components/TeacherDemo";

export const metadata: Metadata = pageMeta("Teacher Demo — See StudySMART in 60 Seconds", "No signup: a guided 60-second tour of a labelled sample StudySMART classroom — roster, assigning guides, student progress, Battle Arena and the school admin view.", "/demo");

export default function DemoPage() {
  return <TeacherDemo />;
}
