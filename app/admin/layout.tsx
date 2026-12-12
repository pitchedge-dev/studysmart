"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { getMyProfile, getSupabase } from "@/lib/supabase";
import { listMySchoolMemberships } from "@/lib/schoolSupabase";
import { portalRedirectForAccount } from "@/lib/portalGuard";

/**
 * /admin/* — founder admin guard (Wave 39 Job B).
 *
 * A signed-in student/learner account opening any founder-admin
 * URL directly is blocked and redirected to the Study Hub — the
 * Dec 11 preview check found /admin staying on the Founder tab
 * index for a student because the Wave 38 check only recognised
 * an onboarding role that literally said "student", which a fresh
 * student account does not carry. The shared classification
 * (lib/portalGuard.ts classifyPortalAccount) now decides.
 *
 * Everyone else is unchanged: guests and staff see the tab index /
 * passcode prompts exactly as before (each tab and its APIs stay
 * passcode-gated), and a founder-passcode-authed browser is never
 * redirected — the founder's own account may be a learner-version
 * account, and the passcode, not a school role, is this portal's
 * gate. A failed membership read is "unknown" and redirects
 * nobody; the passcode gates still protect every tab.
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const sb = getSupabase();
        const session = sb
          ? (await sb.auth.getSession()).data.session
          : null;
        if (session?.user) {
          const [profile, memberships, founderAuthed] = await Promise.all([
            getMyProfile(session.user.id).catch(() => null),
            listMySchoolMemberships(
              session.user.id,
              session.access_token,
            ).catch(() => null),
            fetch("/api/outreach/auth")
              .then((res) => res.json())
              .then(
                (body: { authed?: unknown }) => body?.authed === true,
              )
              .catch(() => false),
          ]);
          const redirect = portalRedirectForAccount(
            "/admin",
            {
              signedIn: true,
              signalsSettled: true,
              memberships,
              onboardingRole: profile?.onboarding_school_role ?? null,
              storedSiteVersion: profile?.site_version ?? null,
              onboardingCompleted: profile?.onboarding_completed ?? null,
            },
            { founderAuthed },
          );
          if (!cancelled && redirect) {
            router.replace(redirect);
            return;
          }
        }
      } catch {
        // Fall through to the passcode-gated tabs.
      }
      if (!cancelled) setChecking(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (checking) {
    return (
      <main className="mx-auto max-w-5xl p-4">
        <p className="text-ink-600 dark:text-ink-300">Checking access…</p>
      </main>
    );
  }
  return <>{children}</>;
}
