import type { Metadata } from "next";
import FeaturePage from "@/components/FeaturePage";
export const metadata: Metadata = {
  title: "3D Battle Arena Classroom Review Games & Infinite Practice | StudySMART",
  description: "Review any study guide as a full-screen 3D multiplayer game — Crystal Vault Heist, Dragon's Keep, Cyber Factory, and Magma Climb — with live leaderboards and Infinite Practice.",
  alternates: { canonical: "/features/battle-arena" },
};
export default function Page() {
  return <FeaturePage h1="3D Battle Arena Classroom Review Games & Infinite Practice" intro="Review any study guide as a full-screen 3D multiplayer game — Crystal Vault Heist, Dragon's Keep, Cyber Factory, and Magma Climb — with live leaderboards and Infinite Practice." bullets={["Pick a realm, answer questions, climb the live leaderboard with friends",
    "Exact question counts you choose, 10 to 100",
    "Infinite Practice endless survival mode",
    "Teachers see the questions the class misses most"]} />;
}
