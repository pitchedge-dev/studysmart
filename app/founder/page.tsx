import type { Metadata } from "next";
import Link from "next/link";
import FounderNoteBox from "@/components/FounderNoteBox";
import FounderNewsletter from "@/components/FounderNewsletter";
import { SAME_AS, SITE_URL } from "@/lib/seo";
import { ogImageUrl } from "@/lib/og";

export const metadata: Metadata = {
  title: "Founder's Story — A Letter from Aarav Khanna | StudySMART",
  description:
    "Hi, I'm Aarav. In late 2026, as I began 8th grade, I noticed the increase in workload and expectations on assessments — so I built StudySMART to help reduce test stress and improve mental wellness across my school community and beyond.",
  alternates: { canonical: "/founder" },
  openGraph: {
    title: "Founder's Story — A Letter from Aarav Khanna | StudySMART",
    description:
      "Why 8th-grade founder Aarav Khanna built StudySMART: to help reduce test stress and improve mental wellness across his school community and beyond.",
    url: "/founder",
    type: "profile",
    images:[{url:ogImageUrl("Founder's Story — Aarav Khanna"),width:1200,height:630}],
  },
  twitter:{card:"summary_large_image",title:"Founder's Story — Aarav Khanna | StudySMART",description:"Why Aarav built StudySMART.",images:[ogImageUrl("Founder's Story — Aarav Khanna")]},
};

/** Person + Organization schema so Google can tie the founder to the
 *  brand entity (same @id as the site-wide graph in lib/seo.ts).
 *  sameAs lists only channels that really exist. */
const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Person",
      "@id": `${SITE_URL}/founder#aarav-khanna`,
      name: "Aarav Khanna",
      url: `${SITE_URL}/founder`,
      jobTitle: "Founder, StudySMART",
      worksFor: { "@id": `${SITE_URL}/#org` },
      sameAs: SAME_AS,
    },
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#org`,
      name: "StudySMART",
      url: SITE_URL,
      founder: { "@id": `${SITE_URL}/founder#aarav-khanna` },
      sameAs: SAME_AS,
    },
  ],
};

export default function FounderPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600">
        About the Founder
      </p>
      <h1 className="mt-2 text-4xl font-extrabold tracking-tight">
        Hi, I&apos;m Aarav. I built StudySMART.
      </h1>
      <p className="mt-3 max-w-2xl text-lg leading-relaxed text-ink-500 dark:text-ink-400">
        I&apos;m an 8th grader at The Rivers School in Weston, Massachusetts.
        StudySMART started as study guides I coded for myself — it&apos;s now
        the platform below, built so students can study properly without
        the test stress. Here&apos;s the story, in my own words.
      </p>
      <ul className="mt-5 flex flex-wrap gap-2 text-sm font-bold" aria-label="Quick facts">
        {["8th grade · The Rivers School", "Founder, StudySMART", "Built for students, teachers & schools"].map((chip) => (
          <li key={chip} className="rounded-full border border-brand-100 bg-brand-50 px-3.5 py-1.5 text-brand-700 dark:border-brand-900/50 dark:bg-brand-950/30 dark:text-brand-300">
            {chip}
          </li>
        ))}
      </ul>

      {/* The founder's letter, word-for-word as Aarav wrote it. */}
      <article className="mt-8 rounded-3xl border border-ink-100 bg-white p-6 shadow-sm dark:border-ink-800 dark:bg-ink-900 sm:p-10">
        <div className="space-y-5 text-lg leading-relaxed text-ink-700 dark:text-ink-200">
          <p>Hi, I’m Aarav.</p>
          <p>
            In late 2026, as I began 8th grade, I instantly noticed the
            increase in workload and expectations on assessments. I had
            managed to get through 7th grade with relative ease and made
            every honors class available in 8th. That&apos;s when I turned to
            coding digitized study guides for myself with the help of AI.
            This strategy really helped me feel more prepared in the fleeting
            moments before my tests.
          </p>
          <p>
            That&apos;s when I realized my classmates were having the same
            issues, so I began publishing these study guides to the web and
            watching them engage with tools that helped both them and me.
          </p>
          <p>
            The real spark that made me create this site, though, was
            realizing I wasn&apos;t in every class at my school: meaning I
            couldn&apos;t manually make targeted study guides for everyone.
            That is why I made StudySMART: to help reduce test stress and
            improve mental wellness across my school community and beyond.
          </p>
          <p>
            Eventually, I managed to expand it to the platform it is today,
            and I am extremely grateful for all the support I have received
            so far.
          </p>
          <p>
            Good luck studying,
            <br />
            Aarav Khanna
            <br />
            Founder, StudySMART
          </p>
        </div>
      </article>

      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/" className="btn-primary px-6 py-3 text-base">
          Try StudySMART Free
        </Link>
        <Link href="/demo" className="btn-secondary px-6 py-3 text-base">
          See the 60-Second Teacher Demo
        </Link>
        <Link href="/schools" className="btn-secondary px-6 py-3 text-base">
          For Schools
        </Link>
      </div>

      <div id="note" className="mt-10 scroll-mt-24">
        <FounderNoteBox />
      </div>

      <div className="mt-6">
        <FounderNewsletter />
      </div>

      <nav className="mt-12 flex flex-wrap gap-4 text-sm underline">
        <Link href="/whats-new">What&apos;s New</Link>
        <Link href="/about">Our Story</Link>
        <Link href="/features/study-guides">Study Guides</Link>
        <Link href="/features/battle-arena">Battle Arena</Link>
        <Link href="/features/music-studio">Music Studio</Link>
        <Link href="/browse">Browse Guides</Link>
      </nav>
    </main>
  );
}
