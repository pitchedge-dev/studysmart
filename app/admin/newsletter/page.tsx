"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Mail, SendHorizonal } from "lucide-react";
import type { NewsletterIssueType } from "@/lib/newsletter";
import {
  renderNewsletterHtml,
  type NewsletterIssueContent,
} from "@/lib/newsletterTemplate";

/**
 * /admin/newsletter — founder newsletter control room (Wave 60).
 * Same founder passcode gate as /admin/outreach + /admin/marketing.
 *
 * Preview the three template variants (weekly / milestone /
 * feature), see subscriber count + draft/queued issues, build
 * this week's draft from real stats, queue a draft.
 *
 * SENDING IS OFF — clearly labelled below — until Aarav buys the
 * domain email and names the from-address. There is no send
 * button on purpose.
 *
 * Preview content below is SAMPLE data, labelled as such in this
 * UI only; it never reaches subscribers. Real issues are built
 * server-side from real counts (lib/newsletterServer.ts).
 */

const SAMPLE: Record<NewsletterIssueType, NewsletterIssueContent> = {
  weekly: {
    type: "weekly",
    subject: "StudySMART this week",
    preheader: "How the site is doing, and the major stuff that happened this week.",
    headline: "This week on StudySMART",
    intro:
      "Here's how the site is doing, whether everything's fine, and the major stuff that happened this week — straight from the founder.",
    stats: [
      { label: "Guides this week", value: "128", note: "Sample number" },
      { label: "Arena games", value: "64", note: "Sample number" },
      { label: "Guides all-time", value: "1,024", note: "Sample number" },
      { label: "Accounts", value: "312", note: "Sample number" },
    ],
    sections: [
      {
        heading: "Major this week",
        body: "Sample section — a real issue lists the week's actual shipped work here, written by the founder before queueing.",
        bullets: ["Sample bullet one", "Sample bullet two"],
        ctaLabel: "See what's new",
        ctaUrl: "https://studysmart-tau.vercel.app",
      },
    ],
  },
  milestone: {
    type: "milestone",
    subject: "A StudySMART milestone",
    preheader: "Something special just happened on StudySMART.",
    headline: "We just hit a milestone",
    intro:
      "Sample milestone copy — a real special is written when a genuine milestone happens, and only then.",
    stats: [{ label: "Milestone", value: "Sample", note: "Sample only" }],
    sections: [
      {
        heading: "What happened",
        body: "Sample section — the real milestone, what it took, and what it unlocks next.",
        ctaLabel: "Open StudySMART",
        ctaUrl: "https://studysmart-tau.vercel.app",
      },
    ],
  },
  feature: {
    type: "feature",
    subject: "New on StudySMART",
    preheader: "A new feature just went public.",
    headline: "New feature, live now",
    intro:
      "Sample feature copy — every time a feature goes public, subscribers hear about it here first.",
    sections: [
      {
        heading: "What's new",
        body: "Sample section — what the feature does, who it's for, and how to try it in one tap.",
        bullets: ["Sample benefit one", "Sample benefit two"],
        ctaLabel: "Try it now",
        ctaUrl: "https://studysmart-tau.vercel.app",
      },
    ],
  },
};

type Issue = {
  id: string;
  type: string;
  subject: string;
  status: string;
  created_at: string;
};

export default function AdminNewsletterPage() {
  const [phase, setPhase] = useState<"loading" | "locked" | "unconfigured" | "ready">("loading");
  const [passcode, setPasscode] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [variant, setVariant] = useState<NewsletterIssueType>("weekly");
  const [subscriberCount, setSubscriberCount] = useState<number | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [needsMigration, setNeedsMigration] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const auth = (await (await fetch("/api/outreach/auth")).json().catch(() => ({}))) as {
        configured?: boolean;
        authed?: boolean;
      };
      if (!auth.configured) return setPhase("unconfigured");
      if (!auth.authed) return setPhase("locked");
      const res = await fetch("/api/admin/newsletter");
      const data = (await res.json().catch(() => ({}))) as {
        subscriberCount?: number | null;
        issues?: Issue[];
        needsMigration?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setNotice(data.error ?? "Could not load newsletter data.");
        return setPhase("ready");
      }
      setSubscriberCount(data.subscriberCount ?? null);
      setIssues(Array.isArray(data.issues) ? data.issues : []);
      setNeedsMigration(data.needsMigration === true);
      setPhase("ready");
    } catch {
      setNotice("Could not load newsletter data.");
      setPhase("ready");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function unlock() {
    const res = await fetch("/api/outreach/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode }),
    }).catch(() => null);
    if (!res?.ok) return setNotice("That passcode isn't right.");
    setPasscode("");
    setNotice(null);
    await load();
  }

  async function action(body: Record<string, unknown>) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) setNotice(data.error ?? "That didn't save.");
      else await load();
    } finally {
      setBusy(false);
    }
  }

  const previewHtml = useMemo(() => renderNewsletterHtml(SAMPLE[variant]), [variant]);

  if (phase === "loading") return <main className="p-8 text-sm text-ink-500">Loading…</main>;
  if (phase === "unconfigured")
    return (
      <main className="mx-auto max-w-lg p-8">
        <h1 className="text-2xl font-extrabold">Newsletter</h1>
        <p className="mt-3 text-sm text-ink-500">
          Founder passcode isn't configured on the server yet (OUTREACH_PASSCODE).
        </p>
      </main>
    );
  if (phase === "locked")
    return (
      <main className="mx-auto max-w-lg p-8">
        <h1 className="text-2xl font-extrabold">Newsletter</h1>
        <label className="mt-5 block text-sm font-bold" htmlFor="founder-passcode">
          Founder passcode
        </label>
        <input
          id="founder-passcode"
          type="password"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          className="input mt-2"
        />
        {notice && <p className="mt-3 text-sm font-medium text-rose-600">{notice}</p>}
        <button type="button" className="btn-primary mt-4" disabled={!passcode} onClick={unlock}>
          Unlock
        </button>
      </main>
    );

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <h1 className="flex items-center gap-2 text-3xl font-extrabold tracking-tight">
        <Mail className="h-7 w-7 text-brand-600" /> Newsletter
      </h1>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-500">
        Weekly digest, milestone specials, and a new-feature announcement every
        time a feature goes public. Signup popup shows to new accounts, current
        accounts, and signed-out visitors.
      </p>
      <div className="mt-4 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
        <SendHorizonal className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          <strong>Sending is OFF.</strong> Issues are drafts/queued only until the
          domain email is bought and the from-address is named. Nothing has been
          emailed to anyone.
        </span>
      </div>
      {needsMigration && (
        <p className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
          Migration 0087 (newsletter tables) isn't applied yet — signup returns an
          honest "not set up yet" until it is.
        </p>
      )}
      {notice && <p className="mt-3 text-sm font-medium text-rose-600">{notice}</p>}

      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        <div className="card p-5">
          <div className="text-3xl font-extrabold">{subscriberCount ?? "—"}</div>
          <div className="mt-1 text-xs font-bold uppercase tracking-wider text-ink-400">Subscribers</div>
        </div>
        <div className="card p-5">
          <div className="text-3xl font-extrabold">{issues.filter((i) => i.status === "draft").length}</div>
          <div className="mt-1 text-xs font-bold uppercase tracking-wider text-ink-400">Drafts</div>
        </div>
        <div className="card p-5">
          <div className="text-3xl font-extrabold">{issues.filter((i) => i.status === "queued").length}</div>
          <div className="mt-1 text-xs font-bold uppercase tracking-wider text-ink-400">Queued (not sent)</div>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary" disabled={busy}
          onClick={() => action({ action: "weekly-draft" })}>
          Build this week's draft from real stats
        </button>
        <span className="text-xs text-ink-400">Creates a draft only. Never sends.</span>
      </div>

      {issues.length > 0 && (
        <section className="card mt-6 p-5">
          <h2 className="font-extrabold">Issues</h2>
          <ul className="mt-3 divide-y divide-ink-100">
            {issues.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                <span className="chip">{i.type}</span>
                <span className="font-semibold">{i.subject}</span>
                <span className="text-ink-400">{new Date(i.created_at).toLocaleDateString()}</span>
                <span className="ml-auto font-bold uppercase tracking-wide text-ink-500">{i.status}</span>
                {i.status === "draft" && (
                  <button type="button" className="btn-secondary px-3 py-1.5" disabled={busy}
                    onClick={() => action({ action: "queue", id: i.id })}>
                    Queue
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-8">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-extrabold">Template preview</h2>
          <span className="chip-amber">Sample data — preview only, never sent</span>
          <div className="ml-auto flex gap-1.5">
            {(["weekly", "milestone", "feature"] as const).map((t) => (
              <button key={t} type="button" onClick={() => setVariant(t)}
                className={variant === t ? "btn-primary px-4 py-2" : "btn-secondary px-4 py-2"}>
                {t === "weekly" ? "Weekly" : t === "milestone" ? "Milestone" : "New feature"}
              </button>
            ))}
          </div>
        </div>
        <iframe
          title={`Newsletter ${variant} preview (sample data)`}
          srcDoc={previewHtml}
          className="mt-4 h-[900px] w-full rounded-3xl border border-ink-100 bg-white shadow-card"
        />
      </section>
    </main>
  );
}
