"use client";
import StudyHubDirectory from "@/components/StudyHubDirectory";
import type { SectionId } from "@/lib/navGroups";

/**
 * Wave 68 — the full feature directory on its own page (/features).
 * Aarav: the homepage was cluttered and didn't tell users what
 * exists; the searchable catalogue lives here now, grouped by what
 * you're trying to do. Tapping a feature deep-links back into the
 * app at the exact section/tool (?section=…&anchor=…).
 */
export default function FeaturesDirectory() {
  const go = (section: SectionId, anchor?: string) => {
    const q = new URLSearchParams({ section });
    if (anchor) q.set("anchor", anchor);
    window.location.href = `/?${q.toString()}`;
  };
  return (
    <StudyHubDirectory
      onSection={(s) => go(s)}
      onAnchor={(s, a) => go(s, a)}
      hasClassroom
      hideHeader
    />
  );
}
