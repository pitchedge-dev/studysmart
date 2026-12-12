import Link from "next/link";
import { SHARE_WATERMARK_TEXT } from "@/lib/shareWatermark";

/**
 * Share watermark (Wave 46): "Made with StudySMART — Try Free" on
 * public/shared surfaces — shared guides & flashcards (Browse
 * cards, public /guide/[id]), Arena rooms, shared progress
 * snapshots. Footer variant for pages, badge variant for cards.
 */
export default function ShareWatermark({
  variant = "footer",
}: {
  variant?: "footer" | "badge";
}) {
  if (variant === "badge") {
    return (
      <p className="mt-3 text-[11px] font-semibold text-ink-400">
        <Link href="/" className="hover:text-brand-600 hover:underline">
          {SHARE_WATERMARK_TEXT}
        </Link>
      </p>
    );
  }
  return (
    <footer className="mx-auto max-w-2xl px-4 pb-10 pt-6 text-center">
      <p className="text-xs font-semibold text-ink-400">
        <Link href="/" className="hover:text-brand-600 hover:underline">
          {SHARE_WATERMARK_TEXT}
        </Link>
      </p>
    </footer>
  );
}
