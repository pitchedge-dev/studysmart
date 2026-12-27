"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  Bug,
  ChevronDown,
  CreditCard,
  GraduationCap,
  Heart,
  KeyRound,
  LifeBuoy,
  MessageSquareHeart,
  Music,
  PawPrint,
  Search,
  ShieldCheck,
  Swords,
  User,
  Users,
  Wrench,
  BadgeCheck,
  Clock3,
  Sparkles,
} from "lucide-react";
import {
  HELP_CATEGORIES,
  articlesInCategory,
  categoryOf,
  searchHelpArticles,
  summarizeAiHealth,
  type HelpArticle,
  type HelpCategoryId,
} from "@/lib/helpCenter";
import { submitFeedback } from "@/lib/feedback";
import SiteHeader from "@/components/SiteHeader";

/**
 * Wave 98 — Help Center. Google/Khan/Duolingo pattern: search hero,
 * live status, popular articles, problem-based category grid,
 * expandable step articles, then contact + bug report (existing
 * feedback path, with diagnostics). Reached from Settings / the
 * You menu / footer — deliberately not a top-nav section.
 */

const CATEGORY_ICONS: Record<HelpCategoryId, typeof User> = {
  account: User,
  "codes-plans": KeyRound,
  guides: BookOpen,
  arena: Swords,
  pet: PawPrint,
  friends: Users,
  music: Music,
  schools: GraduationCap,
  billing: CreditCard,
  privacy: ShieldCheck,
  technical: Wrench,
};

function ArticleCard({ article, defaultOpen }: { article: HelpArticle; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  return (
    <article className="rounded-2xl border border-ink-100 bg-white shadow-sm dark:border-ink-800 dark:bg-ink-900">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center justify-between gap-3 px-5 py-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
      >
        <span>
          <span className="block text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand-600">
            {categoryOf(article.category).label}
          </span>
          <span className="mt-0.5 block font-extrabold tracking-tight text-ink-900 dark:text-white">
            {article.title}
          </span>
        </span>
        <ChevronDown
          className={`h-5 w-5 shrink-0 text-ink-400 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>
      {open && (
        <div className="space-y-3 px-5 pb-5 text-sm leading-relaxed text-ink-600 dark:text-ink-300">
          {article.body.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
          {article.link && (
            <Link
              href={article.link.href}
              className="inline-flex min-h-11 items-center font-bold text-brand-700 hover:underline dark:text-brand-300"
            >
              {article.link.label} →
            </Link>
          )}
        </div>
      )}
    </article>
  );
}

type FormKind = "contact" | "bug";

function SupportForm({ kind }: { kind: FormKind }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [message, setMessage] = useState("");

  async function send() {
    const trimmed = text.trim();
    if (trimmed.length < 10) {
      setState("error");
      setMessage("Please write a little more detail (at least 10 characters) so we can actually help.");
      return;
    }
    setState("sending");
    const diagnostics =
      kind === "bug" && typeof window !== "undefined"
        ? `\n\n[Diagnostics: ${window.location.pathname} · ${window.innerWidth}x${window.innerHeight} · ${navigator.onLine ? "online" : "offline"} · ${navigator.userAgent.slice(0, 160)}]`
        : "";
    const result = await submitFeedback({
      rating: 3,
      text: (trimmed + diagnostics).slice(0, 2000),
      topic: kind === "bug" ? "help-center bug report" : "help-center contact",
    });
    if (result.ok) {
      setState("sent");
      setText("");
      setMessage(
        kind === "bug"
          ? "Bug report sent — thank you. It goes straight into the review queue."
          : "Message sent — thank you. It goes straight into the review queue.",
      );
    } else {
      setState("error");
      setMessage(("message" in result && result.message) || "Sending failed — please try again in a minute.");
    }
  }

  return (
    <div className="rounded-2xl border border-ink-100 bg-white p-5 shadow-sm dark:border-ink-800 dark:bg-ink-900">
      <h3 className="flex items-center gap-2 font-extrabold tracking-tight text-ink-900 dark:text-white">
        {kind === "bug" ? (
          <Bug className="h-5 w-5 text-brand-600" aria-hidden />
        ) : (
          <MessageSquareHeart className="h-5 w-5 text-brand-600" aria-hidden />
        )}
        {kind === "bug" ? "Report a bug" : "Contact us"}
      </h3>
      <p className="mt-1 text-sm leading-relaxed text-ink-500">
        {kind === "bug"
          ? "What did you tap, what did you expect, what happened instead? Your browser and screen size are attached automatically — never send passwords."
          : "Questions, ideas, or anything the articles didn't answer. Never send passwords or card numbers."}
      </p>
      <label className="sr-only" htmlFor={`help-${kind}`}>
        {kind === "bug" ? "Describe the bug" : "Your message"}
      </label>
      <textarea
        id={`help-${kind}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        maxLength={1800}
        placeholder={kind === "bug" ? "I tapped… and instead of… it…" : "Hi! I was wondering…"}
        className="mt-3 w-full rounded-xl border border-ink-200 bg-transparent px-4 py-3 text-sm outline-none placeholder:text-ink-400 focus:ring-2 focus:ring-brand-400 dark:border-ink-700"
      />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={send}
          disabled={state === "sending"}
          className="btn-primary min-h-11 px-5 py-2.5 disabled:opacity-60"
        >
          {state === "sending" ? "Sending…" : kind === "bug" ? "Send bug report" : "Send message"}
        </button>
        {message && (
          <p
            role="status"
            className={`text-sm font-medium ${state === "error" ? "text-red-600" : "text-teal-700 dark:text-teal-300"}`}
          >
            {message}
          </p>
        )}
      </div>
    </div>
  );
}

export default function HelpCenter() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<HelpCategoryId | null>(null);
  const [status, setStatus] = useState<{ state: string; label: string }>({
    state: "unknown",
    label: "Checking AI status…",
  });

  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled) setStatus(summarizeAiHealth(data));
      })
      .catch(() => {
        if (!cancelled)
          setStatus({ state: "unknown", label: "AI status unavailable right now" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const searching = query.trim().length > 0;
  const results = useMemo(() => searchHelpArticles(query), [query]);
  const shown = category ? articlesInCategory(category) : results;

  const dot =
    status.state === "up"
      ? "bg-teal-500"
      : status.state === "degraded"
        ? "bg-amber-500"
        : status.state === "down"
          ? "bg-red-500"
          : "bg-ink-300";

  return (
    <>
    <SiteHeader current="help-center" />
    <main className="mx-auto max-w-5xl px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
      {/* Grand hero — this is where people land when something went
          wrong, so it has to restore faith in the first screen:
          calm, beautiful, honest status, a human at the end. */}
      <section className="relative overflow-hidden rounded-[2rem] border border-brand-100 bg-gradient-to-br from-brand-50 via-white to-teal-50 px-6 py-12 text-center shadow-lift dark:border-ink-800 dark:from-ink-900 dark:via-ink-900 dark:to-ink-800 sm:px-12 sm:py-16">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(36rem_16rem_at_50%_-10%,rgba(79,70,229,0.18),transparent_65%),radial-gradient(24rem_12rem_at_90%_110%,rgba(20,184,166,0.16),transparent_60%)]" />
        <div className="relative">
          <p className="flex items-center justify-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.24em] text-brand-600">
            <LifeBuoy className="h-4 w-4" aria-hidden /> StudySMART Help Center
          </p>
          <h1 className="mx-auto mt-4 max-w-2xl text-4xl font-extrabold leading-[1.05] tracking-tight text-ink-900 dark:text-white sm:text-6xl">
            Something went wrong?
            <br />
            <span className="gradient-text">We&apos;ll make it right.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-ink-500 sm:text-lg">
            Real answers, honest status, and a real human at the end of
            every path — the founder reads these himself.
          </p>
          <div className="mx-auto mt-8 max-w-2xl text-left">
        <label className="sr-only" htmlFor="help-search">
          Search help articles
        </label>
        {/* Wave 102: ONE border only — wrapper owns border+ring,
            the input itself is borderless/appearance-none (native
            search-input chrome was drawing a second inner border). */}
        <div className="flex items-center gap-2 rounded-full border border-ink-200 bg-white p-2 shadow-lift transition focus-within:border-brand-400 focus-within:ring-2 focus-within:ring-brand-400/40 dark:border-ink-700 dark:bg-ink-900">
          <Search className="ml-3 h-5 w-5 shrink-0 text-ink-400" aria-hidden />
          <input
            id="help-search"
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCategory(null);
            }}
            placeholder="Search help — try “code”, “streak”, “sign in”…"
            className="min-w-0 flex-1 appearance-none border-0 bg-transparent py-2 text-base shadow-none outline-none ring-0 placeholder:text-ink-400 focus:border-0 focus:outline-none focus:ring-0 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
          />
        </div>
        <p className="mt-3 flex items-center justify-center gap-2 text-sm font-medium text-ink-500" role="status">
          <span className={`h-2.5 w-2.5 rounded-full ${dot}`} aria-hidden />
          {status.label}
        </p>
          </div>
          <ul className="mx-auto mt-8 flex max-w-2xl flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm font-bold text-ink-600 dark:text-ink-300">
            <li className="flex items-center justify-center gap-1.5 text-center"><BadgeCheck className="h-4 w-4 text-teal-600" aria-hidden /> Free to start — no card</li>
            <li className="flex items-center justify-center gap-1.5 text-center"><ShieldCheck className="h-4 w-4 text-teal-600" aria-hidden /> Your work stays private unless you publish it</li>
            <li className="flex items-center justify-center gap-1.5 text-center"><Clock3 className="h-4 w-4 text-teal-600" aria-hidden /> Every message enters the review queue</li>
          </ul>
        </div>
      </section>

      {!searching && !category && (
        <>
          <h2 className="mt-12 text-sm font-extrabold uppercase tracking-[0.14em] text-ink-400">
            Popular articles
          </h2>
          <div className="mt-4 grid gap-3">
            {results.map((a) => (
              <ArticleCard key={a.id} article={a} />
            ))}
          </div>

          <h2 className="mt-12 text-sm font-extrabold uppercase tracking-[0.14em] text-ink-400">
            Browse by topic
          </h2>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {HELP_CATEGORIES.map((c) => {
              const Icon = CATEGORY_ICONS[c.id];
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategory(c.id)}
                  className="group rounded-3xl border border-ink-100 bg-white p-6 text-left shadow-sm transition duration-300 hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 dark:border-ink-800 dark:bg-ink-900"
                >
                  <span className="inline-flex rounded-2xl bg-brand-50 p-3 transition group-hover:bg-brand-100 dark:bg-ink-800"><Icon className="h-6 w-6 text-brand-600" aria-hidden /></span>
                  <span className="mt-3 block font-extrabold tracking-tight text-ink-900 dark:text-white">
                    {c.label}
                  </span>
                  <span className="mt-0.5 block text-sm text-ink-500">{c.blurb}</span>
                  <span className="mt-2 block text-xs font-bold text-ink-400">
                    {articlesInCategory(c.id).length} articles
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}

      {(searching || category) && (
        <section aria-label="Help articles" className="mt-10">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-extrabold uppercase tracking-[0.14em] text-ink-400">
              {category
                ? HELP_CATEGORIES.find((c) => c.id === category)?.label
                : `${shown.length} result${shown.length === 1 ? "" : "s"} for “${query.trim()}”`}
            </h2>
            <button
              type="button"
              onClick={() => {
                setCategory(null);
                setQuery("");
              }}
              className="min-h-11 text-sm font-bold text-brand-700 hover:underline dark:text-brand-300"
            >
              ← All topics
            </button>
          </div>
          <div className="mt-4 grid gap-3">
            {shown.map((a, i) => (
              <ArticleCard key={a.id} article={a} defaultOpen={searching && i === 0} />
            ))}
            {shown.length === 0 && (
              <div className="rounded-2xl border border-dashed border-ink-200 p-6 text-center dark:border-ink-700">
                <p className="font-bold text-ink-900 dark:text-white">
                  No article matches “{query.trim()}” yet.
                </p>
                <p className="mt-1 text-sm text-ink-500">
                  Try two or three short words — or ask us directly below.
                </p>
              </div>
            )}
          </div>
        </section>
      )}

      <section aria-label="A note from the founder" className="mt-14 overflow-hidden rounded-[2rem] border border-amber-200/70 bg-gradient-to-br from-amber-50 via-white to-brand-50 p-6 shadow-sm dark:border-ink-800 dark:from-ink-900 dark:via-ink-900 dark:to-ink-800 sm:p-10">
        <p className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.22em] text-brand-600">
          <Sparkles className="h-4 w-4" aria-hidden /> A note from the founder
        </p>
        <blockquote className="mt-4 max-w-3xl text-lg leading-relaxed text-ink-700 dark:text-ink-200 sm:text-xl">
          “I built StudySMART because studying felt harder than it had to
          be. If something here frustrated you, that&apos;s on us — not
          you. Tell us below, plainly, and we&apos;ll fix it. I read
          these myself.”
        </blockquote>
        <p className="mt-4 text-sm font-extrabold text-ink-900 dark:text-white">
          Aarav Khanna <span className="font-medium text-ink-500">· Founder of StudySMART, 8th grader at The Rivers School</span>
        </p>
        <ol className="mt-8 grid gap-3 text-sm sm:grid-cols-3">
          {[
            ["1 · Search or browse", "Most answers are above, in plain English."],
            ["2 · Message us", "Contact or bug form below — it lands in the review queue, not a void."],
            ["3 · Talk to Aarav", "Still stuck? Send the founder a note directly."],
          ].map(([t, d]) => (
            <li key={t} className="rounded-2xl bg-white/80 p-4 shadow-sm dark:bg-ink-900/80">
              <span className="block font-extrabold text-ink-900 dark:text-white">{t}</span>
              <span className="mt-1 block leading-relaxed text-ink-500">{d}</span>
            </li>
          ))}
        </ol>
      </section>

      <h2 className="mt-14 text-sm font-extrabold uppercase tracking-[0.14em] text-ink-400">
        Still need help?
      </h2>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <SupportForm kind="contact" />
        <SupportForm kind="bug" />
      </div>
      <p className="mt-6 flex flex-wrap items-center gap-2 text-sm text-ink-500">
        <Heart className="h-4 w-4 text-brand-600" aria-hidden />
        Want to talk to the founder?
        <Link href="/founder#note" className="font-bold text-brand-700 hover:underline dark:text-brand-300">
          Send Aarav a note →
        </Link>
      </p>
    </main>
    </>
  );
}
