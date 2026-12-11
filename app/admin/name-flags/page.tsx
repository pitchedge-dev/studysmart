"use client";

import { useEffect, useState } from "react";

type Flag = {
  id: string;
  attempted_name: string;
  surface: string;
  bypass_attempt: boolean;
  user_id: string | null;
  created_at: string;
};

/**
 * /admin/name-flags — founder view of blocked username /
 * display-name / Arena-nickname attempts (Wave 38 Job C).
 * Founder passcode cookie required (sign in on /admin/outreach
 * first); data comes from GET /api/name-flags. Until migration
 * 0059 is applied live this says so honestly instead of showing
 * an empty list as if nobody ever tried.
 */
export default function NameFlagsPage() {
  const [flags, setFlags] = useState<Flag[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/name-flags");
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          flags?: Flag[];
          needsMigration?: boolean;
          error?: string;
        } | null;
        if (!res.ok || !data?.ok) {
          setMessage(
            data?.error ??
              "Founder only — sign in on /admin/outreach first, then come back.",
          );
          setFlags([]);
          return;
        }
        if (data.needsMigration) {
          setMessage(
            "Name flags aren't stored yet — migration 0059 (name_filter_flags) still needs to be applied in Supabase. Blocked names are still refused in the app.",
          );
        }
        setFlags(data.flags ?? []);
      } catch {
        setMessage("Could not load name flags — try again in a moment.");
        setFlags([]);
      }
    })();
  }, []);

  return (
    <main className="mx-auto max-w-5xl space-y-4 p-4">
      <h1 className="text-2xl font-bold text-ink-900 dark:text-white">
        Blocked name attempts
      </h1>
      <p className="text-sm text-ink-600 dark:text-ink-300">
        Usernames, display names and Arena nicknames the name filter
        refused, newest first.{" "}
        <a href="/admin/outreach" className="font-semibold text-indigo-700 dark:text-indigo-300">
          ← Founder Outreach
        </a>
      </p>
      {message && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          {message}
        </p>
      )}
      {flags === null ? (
        <p className="text-ink-600 dark:text-ink-300">Loading…</p>
      ) : flags.length === 0 ? (
        <p className="text-ink-600 dark:text-ink-300">
          No blocked attempts recorded.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-ink-100 dark:border-ink-700">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-ink-100 dark:border-ink-700">
                <th className="px-3 py-2">Attempted name</th>
                <th className="px-3 py-2">Where</th>
                <th className="px-3 py-2">Bypass attempt</th>
                <th className="px-3 py-2">When</th>
              </tr>
            </thead>
            <tbody>
              {flags.map((f) => (
                <tr key={f.id} className="border-b border-ink-50 dark:border-ink-800">
                  <td className="px-3 py-2 font-semibold">{f.attempted_name}</td>
                  <td className="px-3 py-2">{f.surface}</td>
                  <td className="px-3 py-2">{f.bypass_attempt ? "Yes" : "No"}</td>
                  <td className="px-3 py-2">
                    {new Date(f.created_at).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
