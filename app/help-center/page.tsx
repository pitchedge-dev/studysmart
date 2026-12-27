import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import HelpCenter from "@/components/HelpCenter";

/**
 * Wave 98 — /help-center: searchable support articles, live AI
 * status, contact + bug report. Reached from Settings, the You
 * menu and the footer — deliberately not a top-nav section.
 */
export const metadata: Metadata = pageMeta(
  "Help Center | StudySMART",
  "Answers about accounts, codes, study guides, Battle Arena, your pet, messaging, schools and billing — plus live AI status and a way to contact us.",
  "/help-center",
);

export default function HelpCenterPage() {
  return <HelpCenter />;
}
