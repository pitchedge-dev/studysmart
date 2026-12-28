import type { Metadata } from "next";
import PublicProfile from "@/components/PublicProfile";

export async function generateMetadata(
  { params }: { params: Promise<{ username: string }> }
): Promise<Metadata> {
  const { username } = await params;
  const handle = decodeURIComponent(username);
  return {
    title: handle === "me" ? "My Profile | StudySMART" : `@${handle} | StudySMART`,
    description: "Study streaks, coins, badges and published guides on StudySMART.",
    robots: { index: false, follow: false },
  };
}

export default async function ProfilePage(
  { params }: { params: Promise<{ username: string }> }
) {
  const { username } = await params;
  return (
    <main className="min-h-screen bg-gradient-to-b from-teal-50/60 via-white to-white">
      <PublicProfile username={decodeURIComponent(username)} />
    </main>
  );
}
