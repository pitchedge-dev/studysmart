import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
export const metadata: Metadata = pageMeta("StudySMART for Schools — AI Study Platform & Free 30-Day Pilot", "One platform for students, teachers, admins, and tech teams: active-recall guides, anti-cheat Study Mode, live tutor, and Battle Arena. Free 30-day school pilot, $299/mo after.", "/schools");
export default function SchoolsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
