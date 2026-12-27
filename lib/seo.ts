/** Wave 49 — SEO / brand entity single source of truth.
 * sameAs lists ONLY channels that really exist (verified Dec 12 2026):
 * YouTube @StudySMARTApp, Instagram @studysmartapp_. TikTok/Facebook/
 * LinkedIn/X do not exist yet — never invent their URLs here. */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || "https://studysmart-tau.vercel.app"
).replace(/\/+$/, "");
export const SITE_TITLE =
  "StudySMART — Free AI Study Guide Generator, Battle Arena & Homework Help";
export const SITE_DESCRIPTION =
  "Free AI study app for students and teachers: turn your notes into study guides with practice questions, play Battle Arena review games, get hint-first homework help, and practice music. Built by 8th-grade founder Aarav Khanna.";
export const SITE_KEYWORDS = [
  "AI study guide generator", "study app for students", "free study guides",
  "homework help", "flashcards", "practice tests", "Battle Arena",
  "music practice app", "study app for teachers", "StudySMART",
];
export const SAME_AS = [
  "https://www.youtube.com/@StudySMARTApp",
  "https://www.instagram.com/studysmartapp_/",
  "https://www.facebook.com/studysmartapp",
];
export const PUBLIC_PATHS = [
  "/",
  "/about",
  "/founder",
  "/browse",
  "/demo",
  "/whats-new",
  "/help-center",
  "/features",
  "/features/study-guides",
  "/features/battle-arena",
  "/features/music-studio",
  "/features/graphing-calculator",
  "/features/live-tutor",
  "/features/memorize",
  "/features/homework-help",
  "/schools",
  "/upgrade-pricing",
];
export const PRIVATE_PATHS = [
  "/admin/",
  "/schools-partner",
  "/upgrade-scholar",
  "/upgrade-family",
  "/parent-portal",
  "/connect",
  "/pilot-ended",
  "/api/",
];
export const FAQS = [
  { q: "What is StudySMART?", a: "StudySMART is an all-in-one AI study platform built by 8th-grade founder Aarav Khanna. It turns notes, photos, or a topic into an active-recall study guide with practice questions, hints instead of answers, a 3D Battle Arena review game, and a note-by-note Music Studio." },
  { q: "Is StudySMART free?", a: "Yes. The Free plan includes study guides, Homework Helper, Battle Arena games, and Music/Video previews every week. Scholar, Family, and School plans add more." },
  { q: "Does StudySMART do my homework for me?", a: "No. StudySMART is built with anti-cheat guardrails: it gives hints and step-by-step guidance so you learn the material instead of copying answers." },
  { q: "Can schools use StudySMART?", a: "Yes. Schools get student, teacher, admin, and tech-department portals, Activate Study Mode tab-lock controls, and a free 30-day pilot." },
];
export function jsonLdGraph() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Organization", "@id": `${SITE_URL}/#org`, name: "StudySMART", alternateName: "StudySMART AI Study App", url: SITE_URL, logo: `${SITE_URL}/icon.svg`,
        founder: { "@type": "Person", name: "Aarav Khanna" }, sameAs: SAME_AS },
      { "@type": "WebSite", "@id": `${SITE_URL}/#site`, name: "StudySMART", url: SITE_URL,
        publisher: { "@id": `${SITE_URL}/#org` },
        potentialAction: { "@type": "SearchAction",
          target: { "@type": "EntryPoint", urlTemplate: `${SITE_URL}/browse?q={search_term_string}` },
          "query-input": "required name=search_term_string" } },
      { "@type": "SoftwareApplication", name: "StudySMART", url: SITE_URL,
        applicationCategory: "EducationalApplication", operatingSystem: "Web",
        description: SITE_DESCRIPTION, featureList: ["AI study guide generator", "Battle Arena review games", "Hint-first homework help (AI Video and text)", "Music Studio practice", "Graphing calculator", "Teacher classroom tools"], author: { "@type": "Person", name: "Aarav Khanna" },
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }, sameAs: SAME_AS },
      { "@type": "FAQPage", mainEntity: FAQS.map((f) => ({
        "@type": "Question", name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a } })) },
    ],
  };
}
/** Per-page metadata with correct canonical + OG/Twitter (Wave 79).
 *  Root layout must NOT set a canonical: it would be inherited by
 *  pages that forget their own (that made /demo canonicalize to /). */
export function pageMeta(title: string, description: string, path: string) {
  return {
    title, description,
    alternates: { canonical: path },
    openGraph: { title, description, url: `${SITE_URL}${path}`, siteName: "StudySMART", type: "website" as const },
    twitter: { card: "summary_large_image" as const, title, description },
  };
}
export function slugify(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "study-guide";
}
/** /browse/<topic-slug>-study-guide--<uuid> — descriptive + unique. */
export function browseSlug(title: string, id: string): string {
  const base = slugify(title.replace(/\bstudy guide\b/i, ""));
  return `${base}-study-guide--${id}`;
}
export function idFromBrowseSlug(slug: string): string | null {
  const m = slug.match(/--([0-9a-f]{8}-[0-9a-f-]{27})$/i);
  return m ? m[1] : null;
}
export const CHANNEL_STATUS = [
  { channel: "YouTube", handle: "@StudySMARTApp", url: SAME_AS[0], status: "Live" },
  { channel: "Instagram", handle: "@studysmartapp_", url: SAME_AS[1], status: "Live (bio link: add in mobile app)" },
  { channel: "TikTok", handle: "—", url: "", status: "Signup rate-limited Dec 12 — auto-retry scheduled" },
  { channel: "Facebook", handle: "@studysmartapp", url: SAME_AS[2], status: "Live Dec 26 2026" },
  { channel: "LinkedIn", handle: "—", url: "", status: "Not created (dropped by founder Dec 12)" },
  { channel: "X", handle: "—", url: "", status: "Not created" },
];
const TAGLINE = "All-in-one AI study platform: active-recall guides, 3D Battle Arena, Music Studio — built by an 8th-grade founder.";
export const DIRECTORY_KIT = ["Product Hunt", "Crunchbase", "AlternativeTo", "G2", "Capterra", "GitHub"].map((name) => ({
  name,
  headline: `StudySMART — ${TAGLINE}`,
  body: `StudySMART turns notes, photos, or any topic into an active-recall study guide with 20+ practice questions and hints (never copy-paste answers), plus a 3D Battle Arena review game, note-by-note Music Studio with /100 scorecards, a Desmos-style graphing calculator, and teacher/admin/tech portals with Activate Study Mode anti-cheat tab lock. Free plan available; Scholar $5.99/mo, Family $9.99/mo, School $299/mo with a free 30-day pilot. Founded by Aarav Khanna, 8th grader, Weston, MA. ${SITE_URL}`,
  note: name === "AlternativeTo" ? "List as alternative to Quizlet, Gimkit, Blooket, Desmos." :
    name === "GitHub" ? "Repo: github.com/pitchedge-dev/studysmart — set repo description + homepage to the site URL." :
    "Submit manually with founder/parent account; no reviews may be solicited or faked.",
}));
