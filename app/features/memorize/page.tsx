import type { Metadata } from "next";
import FeaturePage from "@/components/FeaturePage";
export const metadata: Metadata = {
  title: "Memorize — Active Recall That Actually Sticks | StudySMART",
  description: "Paste your notes and Memorize hides them in stages: heavy cloze, trap questions, then blank-page recall graded by what you remembered. Free to start.",
  alternates: { canonical: "/features/memorize" },
};
export default function Page() {
  return <FeaturePage h1="Memorize: Recall It or Lose It" intro="Reading notes over and over doesn't work. Memorize turns your own notes into three stages of active recall, ending with a blank page where you prove what stuck." bullets={["Stage 1: most words hidden — fill the gaps from memory",
    "Stage 2: trap questions catch the mistakes students actually make",
    "Stage 3: blank-page reconstruction, graded recalled vs forgotten",
    "Flip the Guide type toggle to Memorize right in Make a Study Guide — no separate section","Send your deck to Battle Arena for a Memorize Recall Duel"]} />;
}
