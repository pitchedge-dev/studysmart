import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import FeaturePage from "@/components/FeaturePage";
export const metadata: Metadata = pageMeta("AI Music Studio: Note-by-Note Pitch & Camera Practice Coach | StudySMART", "Upload sheet music, isolate your part, and practice with real-time microphone pitch feedback, camera posture checks, and a /100 scorecard across pitch, rhythm, posture, tone, and fluency.", "/features/music-studio");
export default function Page() {
  return <FeaturePage h1="AI Music Studio: Note-by-Note Pitch & Camera Practice Coach" intro="Upload sheet music, isolate your part, and practice with real-time microphone pitch feedback, camera posture checks, and a /100 scorecard across pitch, rhythm, posture, tone, and fluency." bullets={["Note-by-note breakdown of your exact instrument or vocal part",
    "Live pitch tuner and camera hand-position feedback, processed locally in your browser",
    "/100 adjudicator-style scorecard after every take",
    "Built for band, orchestra, and choir students"]} />;
}
