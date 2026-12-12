import type { Metadata } from "next";
import ParentPortal from "@/components/ParentPortal";

export const metadata: Metadata = {
  title: "Parent Portal — StudySMART",
  description:
    "See your child's study activity, set permissions, share family codes, track family quests, and answer their calls.",
  robots: { index: false, follow: false },
};

export default function ParentPortalPage() {
  return <ParentPortal />;
}
