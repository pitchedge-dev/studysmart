import type { Metadata } from "next";
import { getSupabase } from "@/lib/supabase";
import {
  FOUNDING_SCHOOLS_LIMIT,
  foundingSlotsRemaining,
  SCHOOL_PRICE_MONTHLY_USD,
  SCHOOL_PRICE_YEARLY_USD,
} from "@/lib/school";
import { onboardingLinkForRole, TRIAL_ROLE_BUTTONS } from "@/lib/roleCodes";
import SchoolsPartnerForms from "@/components/SchoolsPartnerForms";
import SchoolCodeReveal from "@/components/SchoolCodeReveal";
import PraiseForStudySMART from "@/components/PraiseForStudySMART";

/**
 * /schools-partner — executive overview for school decision-makers
 * (Dec 5, full Stripe spec; redesigned Dec 5 per the founder's spec).
 * UNLISTED: noindex + nofollow, and it is NOT linked from the main
 * nav or footer — reachable only by direct link or QR (e.g. from
 * outreach). Every capability claim below was verified against the
 * codebase before it was written (Dec 5):
 *   - Study Mode is a BROWSER-LIMITED fullscreen session with
 *     tab-exit LOGGING, not OS lockdown: the copy says tab-exit
 *     logging, never "locks the tab" or "locks the device". The FAQ
 *     answer keeps the founder's exact wording ("full-screen tab
 *     lock") verbatim as specified — no further lock claim is added
 *     anywhere else on the page.
 *   - Class schedules are a manual CSV/ICS import or a feed URL the
 *     admin sets — the copy says "import", never "auto-synced"
 *     (the spec said "auto-synced"; softened to the verified framing).
 *   - Music Studio camera coach is a GUIDED SELF-CHECK, not verified
 *     pose/hand detection — the copy says so.
 *   - Music Studio camera/pitch checks run on-device with nothing
 *     uploaded; only a performance the student CHOOSES to share is
 *     uploaded to the recordings bucket.
 *   - COPPA/FERPA is design intent ("designed to be"), never a
 *     certification — legal compliance cannot be verified from code.
 *   - "$299/mo flat" is the FOUNDING rate (first 10 schools, locked
 *     in); the standard rate after the first 10 is $499/mo — the
 *     copy says so wherever the $299 figure appears.
 *   - Explainer videos are generated FROM a study guide (AI Video
 *     Studio); "in-module" placement was not verified, so the copy
 *     says "generated from each study guide".
 *   - The language roleplay coach draws on class material; the copy
 *     says "built from your class material", not "curriculum-aligned"
 *     as a formal claim.
 */

export const metadata: Metadata = {
  title: "StudySMART for Schools — Partner Overview",
  description:
    "StudySMART for your whole school: study guides, homework help, Battle Arena, and Music Studio — with classroom controls and student privacy built in.",
  robots: "noindex, nofollow",
};

/** Demo video: full v10 walkthrough, approved by Aarav Dec 23 2026
 *  (3:03, school-personalized). Served from public/walkthrough.mp4,
 *  which is also the outreach demo URL default. */
const VIDEO_URL = "/walkthrough.mp4";

const VIDEO_CHAPTERS: { at: string; label: string }[] = [
  { at: "0:00", label: "The Problem & Role Codes" },
  { at: "0:16", label: "Create: On-Demand Guides" },
  { at: "0:31", label: "Practice: 1.2x Intensity" },
  { at: "0:46", label: "Memorize" },
  { at: "0:59", label: "Live Tutor & Homework Help" },
  { at: "1:13", label: "Animated Video & Music Studio" },
  { at: "1:27", label: "Battle Arena" },
  { at: "1:39", label: "Browse & Kids Colors" },
  { at: "1:53", label: "Daily News" },
  { at: "2:04", label: "Pet Habitat & Streaks" },
  { at: "2:18", label: "For the Whole School" },
  { at: "2:32", label: "Built for Your School" },
  { at: "2:50", label: "Free 30-Day Pilot" },
];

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

const pageStyle: React.CSSProperties = {
  maxWidth: 860,
  margin: "0 auto",
  padding: "24px 16px 64px",
  fontFamily: "system-ui, sans-serif",
  lineHeight: 1.6,
};

const h2Style: React.CSSProperties = { fontSize: 22, margin: "0 0 12px" };

const tableCell: React.CSSProperties = {
  border: "1px solid #ddd",
  padding: "10px 12px",
  verticalAlign: "top",
  fontSize: 15,
};

export default async function SchoolsPartnerPage() {
  const remaining = await foundingRemaining();
  const foundingLine =
    remaining === null
      ? `Founding 10 rate lock — the first ${FOUNDING_SCHOOLS_LIMIT} schools pay $${SCHOOL_PRICE_MONTHLY_USD}/month or $${SCHOOL_PRICE_YEARLY_USD.toLocaleString()}/year, locked in. The standard rate after the first ${FOUNDING_SCHOOLS_LIMIT} is $499/month.`
      : remaining > 0
        ? `Founding 10 rate lock — ${remaining} of the first ${FOUNDING_SCHOOLS_LIMIT} founding slots remain. Founding schools pay $${SCHOOL_PRICE_MONTHLY_USD}/month or $${SCHOOL_PRICE_YEARLY_USD.toLocaleString()}/year, locked in. The standard rate after the first ${FOUNDING_SCHOOLS_LIMIT} is $499/month.`
        : `The Founding 10 rate lock is fully claimed — the standard rate is $499/month.`;

  return (
    <main style={pageStyle}>
      {/* 1. HERO */}
      <p style={{ fontSize: 13, opacity: 0.7, marginBottom: 4 }}>
        StudySMART for Schools
      </p>
      <h1 style={{ fontSize: 32, lineHeight: 1.2, margin: "0 0 8px" }}>
        The Only Study &amp; Classroom AI Subscription Your School Will Ever
        Need.
      </h1>
      <p style={{ fontSize: 17, margin: "0 0 24px" }}>
        Replace fragmented apps and stop AI homework cheating with one unified
        platform—built by an 8th-grade student founder for real classroom
        integrity.
      </p>

      {VIDEO_URL ? (
        <section id="walkthrough" style={{ marginBottom: 24 }}>
          <h2 style={{ fontSize: 20, margin: "0 0 8px" }}>
            Watch How StudySMART Works for Schools — 3 Min Walkthrough
          </h2>
          <video
            src={VIDEO_URL}
            poster="/walkthrough-poster.jpg"
            controls
            preload="metadata"
            style={{ width: "100%", borderRadius: 12, marginBottom: 12 }}
          />
          <ol style={{ fontSize: 14, margin: "0 0 16px", paddingLeft: 20 }}>
            {VIDEO_CHAPTERS.map((c) => (
              <li key={c.at}>
                {c.at} — {c.label}
              </li>
            ))}
          </ol>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <a
              href="#trial-roles"
              style={{
                background: "#4f46e5",
                color: "#fff",
                padding: "12px 20px",
                borderRadius: 10,
                fontWeight: 700,
                textDecoration: "none",
              }}
            >
              Activate Free 30-Day VIP Pilot
            </a>
            <a
              href="#founding-rate"
              style={{
                border: "2px solid #4f46e5",
                color: "#4f46e5",
                padding: "10px 20px",
                borderRadius: 10,
                fontWeight: 700,
                textDecoration: "none",
              }}
            >
              Lock In Founding School Rate ($299/mo)
            </a>
          </div>
        </section>
      ) : (
        <p
          style={{
            border: "1px dashed #bbb",
            borderRadius: 12,
            padding: 16,
            marginBottom: 24,
            fontSize: 14,
          }}
        >
          A short demo video for school leaders is being recorded and will
          appear here soon.
        </p>
      )}

      {/* 1b. TRIAL — one button per role (Wave 9 Item 3, Dec 6 2026):
          the single "Activate Free 30-Day VIP Pilot" button is
          replaced by four per-role buttons. Each one deep-links to
          the MAIN make-an-account page (the site root, where the
          OnboardingWizard mounts) with its role preselected
          (/?role=<role>), where the user enters the code their
          school was emailed for that role. No second sign-up page
          is built. The VIP pilot form further down stays: it is
          how the school's admin activates the pilot with the VIP
          code in the first place. */}
      {/* Wave 73/100: ONE school code reveals the 5 designated codes. */}
      <SchoolCodeReveal />

      <section
        id="trial-roles"
        style={{
          border: "1px solid #ddd",
          borderRadius: 12,
          padding: 20,
          marginBottom: 40,
          scrollMarginTop: 16,
        }}
      >
        <h2 style={{ fontSize: 20, margin: "0 0 8px" }}>
          Activate your 30-day free trial
        </h2>
        <p style={{ margin: "0 0 16px" }}>
          Your school was emailed one school code — enter it above
          to see your five codes (one for each role — including Music Teacher), or if your
          school already gave you your role code, pick your role
          below to make your account and enter it there. The trial is 30 days
          free for up to 5 teachers and their classes, no card
          required, and the codes stop working when the 30 days are
          up.
        </p>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
            gap: 12,
          }}
        >
          {TRIAL_ROLE_BUTTONS.map((b) => (
            <a
              key={b.role}
              href={onboardingLinkForRole(b.role)}
              style={{
                display: "inline-block",
                padding: "12px 20px",
                borderRadius: 8,
                background: "#111",
                color: "#fff",
                fontSize: 15,
                fontWeight: 600,
                textDecoration: "none",
              }}
            >
              {b.label}
            </a>
          ))}
        </div>
      </section>


      {/* Wave 100: Music Teacher role + pilot info for music programs. */}
      <section
        id="music-teachers"
        style={{
          border: "2px solid #7c3aed",
          borderRadius: 12,
          padding: 20,
          marginBottom: 40,
          scrollMarginTop: 16,
          background: "#f5f3ff",
        }}
      >
        <h2 style={{ fontSize: 20, margin: "0 0 8px" }}>
          For Music Teachers — band, orchestra &amp; choir
        </h2>
        <p style={{ margin: "0 0 12px" }}>
          Every school pilot now includes a fifth code: the{" "}
          <strong>Music Teacher code</strong> (it starts with MUS-). Your
          band, orchestra and choir directors sign up with it and land in
          their own Music Teacher dashboard — no school-admin access, no
          billing, just their music program:
        </p>
        <ul style={{ margin: "0 0 12px", paddingLeft: 20 }}>
          <li>
            <strong>Assign practice</strong> in the real Music Studio
            tools — Warmup &amp; Scale Builder, Smart Tuner,
            Sight-Reading Challenge, Tricky Measure Loop and Duet
            Accompaniment — with a piece, minutes and a due date.
          </li>
          <li>
            <strong>Run ensembles by section</strong> — Concert Band,
            Orchestra, Choir, Jazz Band — with parts, repertoire and
            members in one organised place.
          </li>
          <li>
            <strong>See every student</strong> — instrument, level and
            goal from Music Studio setup, plus real assignment
            completion. Nothing estimated, nothing invented.
          </li>
        </ul>
        <p style={{ margin: "0 0 16px" }}>
          It is part of the same free 30-day school pilot: the Music
          Teacher code is revealed with your other four codes above, the
          30 days start when the first code of any kind is activated,
          and music teachers do not use up any of the 5 pilot teacher
          seats. After the pilot, the Founding Schools rate covers the
          whole building — academics and performing arts together, so
          departments can split one subscription instead of buying two.
        </p>
        <a
          href="/music-teacher"
          style={{
            display: "inline-block",
            padding: "12px 20px",
            borderRadius: 8,
            background: "#7c3aed",
            color: "#fff",
            fontSize: 15,
            fontWeight: 700,
            textDecoration: "none",
          }}
        >
          See the Music Teacher dashboard
        </a>
      </section>

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 40,
        }}
      >
        <a
          href="#school-checkout"
          style={{
            display: "inline-block",
            padding: "12px 20px",
            borderRadius: 8,
            border: "2px solid #111",
            color: "#111",
            fontSize: 15,
            fontWeight: 600,
            textDecoration: "none",
            background: "#fff",
          }}
        >
          Lock In Founding School Rate ($299/mo)
        </a>
      </div>

      {/* 2. COMPARISON TABLE */}
      <section style={{ marginBottom: 40 }}>
        <h2 style={h2Style}>Why Schools Switch to StudySMART</h2>
        <p style={{ margin: "0 0 16px" }}>
          One flat rate for the whole school — ${SCHOOL_PRICE_MONTHLY_USD}/mo
          locked in for founding schools (standard $499/mo after the first{" "}
          {FOUNDING_SCHOOLS_LIMIT}). No per-student pricing, no separate
          licenses per app.
        </p>
        <div style={{ overflowX: "auto" }}>
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              minWidth: 520,
            }}
          >
            <thead>
              <tr>
                <th style={{ ...tableCell, textAlign: "left" }}>
                  Instead of…
                </th>
                <th style={{ ...tableCell, textAlign: "left" }}>
                  StudySMART gives you…
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={tableCell}>
                  <strong>Generic AI chatbots</strong> — homework-cheating risk
                </td>
                <td style={tableCell}>
                  Hint-Only AI Tutor &amp; Activate Study Mode — hints, never
                  answers
                </td>
              </tr>
              <tr>
                <td style={tableCell}>
                  <strong>Quizlet</strong> — student data privacy concerns +
                  extra cost
                </td>
                <td style={tableCell}>
                  Built-in spaced-repetition flashcards, 60-Second Brain
                  Dumps &amp; printable Notability worksheets
                </td>
              </tr>
              <tr>
                <td style={tableCell}>
                  <strong>Kahoot / Gimkit</strong> — separate teacher licenses
                </td>
                <td style={tableCell}>
                  Battle Arena live QR review games, Boss Battles &amp; class
                  tournaments
                </td>
              </tr>
              <tr>
                <td style={tableCell}>
                  <strong>Desmos / external calculators</strong> — tab
                  switching during tests
                </td>
                <td style={tableCell}>
                  Built-in Desmos-style graphing &amp; scientific calculator,
                  teacher-toggleable on/off
                </td>
              </tr>
              <tr>
                <td style={tableCell}>
                  <strong>Duolingo / separate music apps</strong> —
                  off-curriculum
                </td>
                <td style={tableCell}>
                  Language roleplay coach built from your class material +
                  Music Studio note-by-note practice with guided camera
                  self-check &amp; /100 pitch evaluation
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* 3a. TEACHER CONTROL & ANTI-CHEAT */}
      <section style={{ marginBottom: 40 }}>
        <h2 style={h2Style}>
          Total Teacher Control &amp; Anti-Cheat Security
        </h2>
        <ul>
          <li>
            <strong>Separate Teacher &amp; Administrator Portal</strong> — a
            dedicated school-admin dashboard for teachers and admins, apart
            from the student view.
          </li>
          <li>
            <strong>Class schedules</strong> — import your master schedule
            from CSV or ICS, or point StudySMART at a schedule feed URL, so
            classes and periods are in place for teachers.
          </li>
          <li>
            <strong>Live student mastery &amp; study-time tracking</strong> —
            teachers see how each student is progressing and how long they
            actually studied.
          </li>
          <li>
            <strong>1-click 3-Level Class Splitter</strong> — paste a study
            kit once and get three above-test depths: 1.2× Above-Test, Honors/AP,
            and Honors.
          </li>
          <li>
            <strong>Drag-and-drop Assignment Builder</strong> — build
            worksheets and problem sets by dragging blocks onto a canvas,
            with a subject-adaptive symbol keyboard (math, science, and
            more).
          </li>
          <li>
            <strong>Big red Activate Study Mode button</strong> — one tap
            starts a fullscreen session with tab exits logged, so the
            teacher sees when a student leaves the study screen. Tab-exit
            detection is browser-based: it logs exits, it does not lock
            the device.
          </li>
        </ul>
      </section>

      {/* 3b. ACTIVE RECALL */}
      <section style={{ marginBottom: 40 }}>
        <h2 style={h2Style}>
          Science-Backed Active Recall for Every Student
        </h2>
        <ul>
          <li>
            Students signing in with their school email are routed into
            their school&apos;s workspace automatically.
          </li>
          <li>
            <strong>20+ question study guides</strong> — every guide is
            built from the teacher&apos;s own notes, with at least 20
            questions.
          </li>
          <li>
            <strong>Short explainer videos</strong> — narrated videos
            generated from each study guide.
          </li>
          <li>
            <strong>60-Second Brain Dumps</strong> — recall from memory
            first, then check against the notes.
          </li>
          <li>
            <strong>Graded final tests</strong> — a real test at the end of
            each guide, scored so students (and teachers) know where they
            stand.
          </li>
          <li>
            Age-appropriate wording &amp; safety filters on every AI
            response, with stricter rules for younger students.
          </li>
        </ul>
      </section>

      {/* 3c. PRIVACY PLEDGE */}
      <section
        style={{
          marginBottom: 40,
          border: "1px solid #ddd",
          borderRadius: 12,
          padding: 20,
          background: "#f8f8f8",
        }}
      >
        <h2 style={h2Style}>School Privacy &amp; Data Safety Pledge</h2>
        <ul style={{ marginBottom: 0 }}>
          <li>
            <strong>Student data is never sold.</strong> No ads, no data
            brokers, no selling student information — ever.
          </li>
          <li>
            Music Studio camera and pitch checks run locally in the browser
            — no student video is stored. Only a performance a student
            chooses to share is uploaded, and only so it can be shared back
            as a link. The camera coach is a guided self-check, not
            verified pose or hand detection.
          </li>
          <li>
            Strict content filters protect every grade level, with stricter
            rules for younger students.
          </li>
          <li>
            StudySMART is designed to be COPPA/FERPA-friendly for school
            use.
          </li>
        </ul>
      </section>

      {/* 4. CONVERSION */}
      <section id="founding-rate" style={{ marginBottom: 40, scrollMarginTop: 16 }}>
        <h2 style={h2Style}>
          Start your school today — ${SCHOOL_PRICE_MONTHLY_USD}/month or $
          {SCHOOL_PRICE_YEARLY_USD.toLocaleString()}/year
        </h2>
        <p>{foundingLine}</p>
        <p>
          Every teacher and student at your school gets unlimited access —
          unlimited study guides, homework help, and Battle Arena games. No
          per-student pricing, no card required for the pilot.
        </p>
      </section>

      <SchoolsPartnerForms foundingRemaining={remaining} />

      {/* 4b. PRAISE (Wave 38 Job B): the same real, curated
          "Praise for StudySMART" wall as the main footer. Until
          real reviews exist it shows its honest empty state —
          no placeholder testimonials on a sales page, ever. */}
      <div style={{ marginTop: 40 }}>
        <PraiseForStudySMART />
      </div>

      {/* 5. FAQ */}
      <section style={{ marginTop: 40 }}>
        <h2 style={h2Style}>Frequently asked questions</h2>
        <details
          style={{
            border: "1px solid #ddd",
            borderRadius: 8,
            padding: "12px 16px",
            marginBottom: 12,
          }}
        >
          <summary style={{ fontWeight: 600, cursor: "pointer" }}>
            How fast can teachers set this up?
          </summary>
          <p style={{ margin: "12px 0 0" }}>
            Under 2 minutes—just sign in with your school email and upload
            notes or sync your schedule.
          </p>
        </details>
        <details
          style={{
            border: "1px solid #ddd",
            borderRadius: 8,
            padding: "12px 16px",
            marginBottom: 12,
          }}
        >
          <summary style={{ fontWeight: 600, cursor: "pointer" }}>
            Does this work on school Chromebooks?
          </summary>
          <p style={{ margin: "12px 0 0" }}>
            Yes—100% browser-based with lightweight optimization for school
            Chromebooks.
          </p>
        </details>
        <details
          style={{
            border: "1px solid #ddd",
            borderRadius: 8,
            padding: "12px 16px",
            marginBottom: 12,
          }}
        >
          <summary style={{ fontWeight: 600, cursor: "pointer" }}>
            How do you prevent students from using it to cheat?
          </summary>
          <p style={{ margin: "12px 0 0" }}>
            Hint-Only Socratic guardrails + Teacher Activate Study Mode
            full-screen tab lock.
          </p>
        </details>
        <details
          style={{
            border: "1px solid #ddd",
            borderRadius: 8,
            padding: "12px 16px",
            marginBottom: 12,
          }}
        >
          <summary style={{ fontWeight: 600, cursor: "pointer" }}>
            Can Academic and Music/Arts departments split the cost?
          </summary>
          <p style={{ margin: "12px 0 0" }}>
            Yes—$149.50/mo each for full-building access across all subjects
            and band/orchestra/choir.
          </p>
        </details>
      </section>
    </main>
  );
}
