import type { Metadata } from "next";
import { OfflineLibrary } from "@/components/OfflineGuides";

export const metadata: Metadata = {
  title: "Offline Library — StudySMART",
  description:
    "Guides saved on this device, readable with flashcards and quiz even with no connection.",
};

export default function OfflinePage() {
  return (
    <main className="min-h-screen">
      <OfflineLibrary />
      <p className="mx-auto max-w-4xl px-4 pb-10 text-sm text-ink-500 sm:px-6">
        Guides get here two ways: tap “Save offline” on any saved guide, or
        just open one — recently opened guides are kept automatically (the
        newest 20). Everything stays on this device.
      </p>
    </main>
  );
}
