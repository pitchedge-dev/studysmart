/**
 * /admin — founder admin index (Wave 38 Jobs B+C+D). The student
 * block + redirect lives in app/admin/layout.tsx (Wave 39 Job B),
 * which guards every /admin/* route with the shared portal
 * classification. Everyone who reaches this index sees links to
 * the founder tabs; each tab itself is passcode-gated
 * (OUTREACH_PASSCODE cookie, lib/outreachAuth.ts), so this page
 * shows nothing sensitive.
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
  {
    href: "/admin/codes",
    label: "Codes & QR",
    blurb:
      "Scholar, VIP, school role, and classroom codes — search, copy, QR PNG, revoke, create.",
  },
  {
    href: "/admin/marketing",
    label: "Marketing",
    blurb:
      "Viral marketing engine: Sunday trend scan, series, formats, 7-day ready-to-post queue. Nothing auto-posts.",
  },
  {
    href: "/admin/health",
    label: "System Health",
    blurb:
      "1-click flight check across all 8 engines, stress + crawler, code sandbox, watchdog.",
  },
  {
    href: "/admin/seo",
    label: "SEO & Brand",
    blurb:
      "Brand presence tracker, search-engine submission checklist, directory launch kit.",
  },
  {
    href: "/admin/announcements",
    label: "Announcements",
    blurb:
      "Slim top banner for site news — set text, link, priority, and expiry. Changelog lives at /whats-new.",
  },
  {
    href: "/admin/name-flags",
    label: "Name Flags",
    blurb: "Blocked username and display-name attempts, flagged for review.",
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
