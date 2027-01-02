import type { Metadata } from "next";
import ReferralPanel from "@/components/ReferralPanel";

export const metadata: Metadata = {
  title: "Invite a friend to join StudySMART — free Scholar week",
  description:
    "Send your join link. When your friend joins and finishes their first study guide or test, you both get 7 days of Scholar free.",
};

/**
 * Wave 120 — the referral (join + free Scholar week) is its OWN
 * page (Aarav Dec 30). Friends → Invite a friend is for searching
 * people's names and friending them on the site; this page is
 * only for bringing someone new to StudySMART.
 */
export default function InvitePage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10">
      <h1 className="text-3xl font-extrabold tracking-tight text-ink-900">
        Invite a friend to join
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-500">
        This page is for friends who aren&apos;t on StudySMART yet. To friend
        someone who already has an account, search their name in{" "}
        <a href="/#friends/invite" className="font-bold text-brand-700 underline">
          Friends → Invite a friend
        </a>
        .
      </p>
      <div className="mt-6">
        <ReferralPanel />
      </div>
      <p className="mt-4 text-sm text-ink-500">
        Sign in first if your invite link doesn&apos;t show — it&apos;s tied to
        your account so the free Scholar week can land on both of you.
      </p>
    </main>
  );
}
