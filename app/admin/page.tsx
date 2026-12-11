"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getMyProfile, getSupabase } from "@/lib/supabase";
import { isStudentRole } from "@/lib/portalGuard";

/**
 * /admin index (Wave 38): founder area. A signed-in student is
 * blocked and redirected to the Study Hub; everyone else goes to
 * the founder outreach dashboard, whose passcode gate is the
 * real enforcement (lib/outreachAuth.ts).
 */
export default function AdminIndexPage() {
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
          const profile = await getMyProfile(session.user.id).catch(
            () => null,
          );
          if (
            !cancelled &&
            isStudentRole(profile?.onboarding_school_role ?? null)
          ) {
            router.replace("/");
            return;
          }
        }
      } catch {
        // Fall through to the passcode-gated dashboard.
      }
      if (!cancelled) {
        setChecking(false);
        router.replace("/admin/outreach");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <main className="mx-auto max-w-5xl p-4">
      <p className="text-ink-600 dark:text-ink-300">
        {checking ? "Checking access…" : "Opening the founder area…"}
      </p>
    </main>
  );
}
