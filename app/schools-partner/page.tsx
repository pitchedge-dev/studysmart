import type { Metadata } from "next";
import { getSupabase } from "@/lib/supabase";
import {
  FOUNDING_SCHOOLS_LIMIT,
  foundingSlotsRemaining,
  SCHOOL_PRICE_MONTHLY_USD,
  SCHOOL_PRICE_YEARLY_USD,
} from "@/lib/school";
import SchoolsPartnerForms from "@/components/SchoolsPartnerForms";

/**
 * /schools-partner — executive overview for school decision-makers
 * (Dec 5, full Stripe spec). UNLISTED: noindex + nofollow, and it is
 * NOT linked from the main nav or footer — reachable only by direct
 * link or QR (e.g. from outreach). Every capability claim below was
 * verified against the codebase before it was written (Dec 5):
 *   - Study Mode tab-lock is BROWSER-LIMITED, not OS lockdown: the
 *     copy says tab-exit logging, never "locks the tab".
 *   - Class schedules are a manual CSV/ICS import or a feed URL the
 *     admin sets — the copy says "import", never "auto-synced".
 *   - Music Studio camera/pitch checks run on-device with nothing
 *     uploaded; only a performance the student CHOOSES to share is
 *     uploaded to the recordings bucket.
 *   - COPPA/FERPA is design intent ("designed to be"), never a
 *     certification — legal compliance cannot be verified from code.
 */

export const metadata: Metadata = {
  title: "StudySMART for Schools — Partner Overview",
  description:
    "StudySMART for your whole school: study guides, homework help, Battle Arena, and Music Studio — with classroom controls and student privacy built in.",
  robots: "noindex, nofollow",
};

/** Demo video slot: the video does not exist yet (it is recorded
 *  after publish). Keep this empty until there is a real URL — never
 *  invent one, never fake a player. (Module-level const, NOT an
 *  export: Next.js only allows specific exports from a page file.) */
const VIDEO_URL = "";

/** Founding-10 remaining slots, from the DB when the migration has
 *  landed; null when the count cannot be determined — the copy then
 *  says "first 10 schools" with no invented number. */
async function foundingRemaining(): Promise<number | null> {
  try {
    const sb = getSupabase();
    if (!sb) return null;
    const { data, error } = await sb.rpc("founding_school_count");
    if (error || typeof data !== "number") return null;
    return foundingSlotsRemaining(data);
  } catch {
    return null;
  }
}

export default async function SchoolsPartnerPage() {
  const remaining = await foundingRemaining();
  const foundingLine =
    remaining === null
      ? `Founding 10 rate lock — the first ${FOUNDING_SCHOOLS_LIMIT} schools pay $${SCHOOL_PRICE_MONTHLY_USD}/month or $${SCHOOL_PRICE_YEARLY_USD.toLocaleString()}/year, locked in. The standard rate after the first ${FOUNDING_SCHOOLS_LIMIT} is $499/month.`
      : remaining > 0
        ? `Founding 10 rate lock — ${remaining} of the first ${FOUNDING_SCHOOLS_LIMIT} founding slots remain. Founding schools pay $${SCHOOL_PRICE_MONTHLY_USD}/month or $${SCHOOL_PRICE_YEARLY_USD.toLocaleString()}/year, locked in. The standard rate after the first ${FOUNDING_SCHOOLS_LIMIT} is $499/month.`
        : `The Founding 10 rate lock is fully claimed — the standard rate is $499/month.`;

  return (
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "24px 16px 64px", fontFamily: "system-ui, sans-serif", lineHeight: 1.6 }}>
      <p style={{ fontSize: 13, opacity: 0.7, marginBottom: 4 }}>
        StudySMART for Schools
      </p>
      <h1 style={{ fontSize: 32, lineHeight: 1.2, margin: "0 0 8px" }}>
        One study platform for your whole school
      </h1>
      <p style={{ fontSize: 17, margin: "0 0 24px" }}>
        Study guides, homework help, Battle Arena games, and Music Studio —
        for every student, every subject, Academics and Arts. This page is
        for Principals, Technology Directors, and Department Chairs.
      </p>

      {VIDEO_URL ? (
        <video
          src={VIDEO_URL}
          controls
          style={{ width: "100%", borderRadius: 12, marginBottom: 32 }}
        />
      ) : (
        <p
          style={{
            border: "1px dashed #bbb",
            borderRadius: 12,
            padding: 16,
            marginBottom: 32,
            fontSize: 14,
          }}
        >
          A short demo video for school leaders is being recorded and will
          appear here soon.
        </p>
      )}

      <section style={{ marginBottom: 32 }}>
        <h2 style={{ fontSize: 22 }}>Classroom control, built in</h2>
        <ul>
          <li>
            <strong>Study Mode</strong> — when a teacher activates it, the
            student&apos;s session runs in fullscreen with tab exits logged,
            so the teacher sees when a student leaves the study screen.
            Tab-exit detection is browser-based: it logs exits, it does
            not lock the device.
          </li>
          <li>
            <strong>Calculator controls</strong> — teachers can block the
            calculator entirely, or allow scientific-only, per class.
          </li>
          <li>
            <strong>Customizable hint blocks</strong> — block hints, worked
            examples, copy-paste, and similar-question suggestions per
            class, so assessments stay assessments.
          </li>
          <li>
            <strong>Hint-Only Socratic tutor</strong> — the Homework Helper
            asks what the student has tried first and gives one hint at a
            time; it never hands over the final answer.
          </li>
        </ul>
      </section>

      <section style={{ marginBottom: 32 }}>
        <h2 style={{ fontSize: 22 }}>Full-school coverage — Academics and Arts</h2>
        <ul>
          <li>
            <strong>Assignment Builder</strong> — build worksheets and
            problem sets with a subject-adaptive symbol keyboard (math,
            science, and more).
          </li>
          <li>
            <strong>3-Level Class Splitter</strong> — paste a study kit
            once and get three reading levels: Foundational/Guided,
            Grade-Level Standard, and Honors/Extension.
          </li>
          <li>
            <strong>Class schedules</strong> — import your master schedule
            from CSV or ICS, or point StudySMART at a schedule feed URL,
            so classes and periods are in place for teachers.
          </li>
          <li>
            <strong>Graphing calculator</strong> — a Desmos-style graphing
            calculator built in, so students graph f(x) without leaving
            the app.
          </li>
          <li>
            <strong>AI Video Studio</strong> — generate narrated explainer
            videos from a study guide.
          </li>
          <li>
            <strong>Music Studio</strong> — students practice and get
            scored out of 100 on pitch and performance.
          </li>
        </ul>
      </section>

      <section style={{ marginBottom: 32 }}>
        <h2 style={{ fontSize: 22 }}>Student privacy and safety</h2>
        <ul>
          <li>
            StudySMART is designed to be COPPA/FERPA-friendly for school
            use.
          </li>
          <li>
            Music Studio camera and pitch checks run locally in the
            browser — no student video is stored. Only a performance a
            student chooses to share is uploaded, and only so it can be
            shared back as a link.
          </li>
          <li>
            Strict age-appropriate filtering on AI content, with stricter
            rules for younger students.
          </li>
        </ul>
      </section>

      <section style={{ marginBottom: 32 }}>
        <h2 style={{ fontSize: 22 }}>School License — ${SCHOOL_PRICE_MONTHLY_USD}/month or ${SCHOOL_PRICE_YEARLY_USD.toLocaleString()}/year</h2>
        <p>{foundingLine}</p>
        <p>
          Every teacher and student at your school gets unlimited access —
          unlimited study guides, homework help, and Battle Arena games.
          No per-student pricing, no card required for the pilot.
        </p>
      </section>

      <SchoolsPartnerForms foundingRemaining={remaining} />
    </main>
  );
}
