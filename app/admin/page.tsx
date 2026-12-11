/**
 * /admin — founder admin index (Wave 38 Job B). The tabs themselves
 * are passcode-gated (OUTREACH_PASSCODE cookie, lib/outreachAuth.ts);
 * this page only links them, so it shows nothing sensitive.
 */

const TABS = [
  {
    href: "/admin/outreach",
    label: "Outreach",
    blurb: "School outreach tracker and the email campaign engine.",
  },
  {
    href: "/admin/ai-lab",
    label: "AI Lab",
    blurb: "Per-section AI health, accuracy checks, and staging models.",
  },
  {
    href: "/admin/reviews",
    label: "Reviews & Praise",
    blurb:
      "Every real review — pin the best to the Praise for StudySMART wall, hide the rest.",
  },
];

export default function AdminIndexPage() {
  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-6">
      <h1 className="text-2xl font-extrabold tracking-tight text-ink-900 dark:text-white">
        Founder admin
      </h1>
      <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
        Each tab asks for the founder passcode before showing anything.
      </p>
      <ul className="mt-6 grid gap-3 sm:grid-cols-3">
        {TABS.map((tab) => (
          <li key={tab.href}>
            <a
              href={tab.href}
              className="block h-full rounded-2xl border border-ink-200 bg-white/70 p-4 backdrop-blur transition hover:border-amber-300 hover:shadow-[0_0_18px_rgba(251,191,36,0.25)] dark:border-ink-700 dark:bg-white/5 dark:hover:border-amber-400/40"
            >
              <span className="font-extrabold text-ink-900 dark:text-white">
                {tab.label}
              </span>
              <span className="mt-1 block text-sm leading-relaxed text-ink-500 dark:text-ink-400">
                {tab.blurb}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}
