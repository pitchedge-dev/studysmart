/**
 * Founder outreach — pure logic (Dec 5, gap-closure job 1 of 6).
 *
 * School pipeline stages, the 3-step email drip templates, and the
 * CSV parse/serialize for the tracker. No network, no database, no
 * secrets: the dashboard page and the /api/outreach routes import
 * these helpers, and lib/outreach.test.ts covers them with plain
 * node:assert (no test runner in package.json).
 *
 * Nothing here invents schools, contacts, or results: every row the
 * tracker shows comes from the outreach_schools table (migration
 * 0021), and every email the drip route returns is built from a real
 * row + a template the founder edited — never from a made-up list.
 */

export const OUTREACH_STAGES = [
  "contacted",
  "replied",
  "pilot",
  "live",
  "declined",
] as const;

export type OutreachStage = (typeof OUTREACH_STAGES)[number];

export function isOutreachStage(value: unknown): value is OutreachStage {
  return (
    typeof value === "string" &&
    (OUTREACH_STAGES as readonly string[]).includes(value)
  );
}

/** One row of public.outreach_schools as the API returns it. */
export type OutreachSchool = {
  id: string;
  name: string;
  contact_email: string;
  domain: string;
  status: OutreachStage;
  notes: string;
  drip_step: number;
  next_send_at: string | null;
  created_at: string;
};

/** Fields the founder can set when adding / editing a tracker row. */
export type OutreachSchoolInput = {
  name: string;
  contact_email: string;
  domain: string;
  status: OutreachStage;
  notes: string;
};

// ---------------------------------------------------------------------------
// Drip — 3 steps. Templates are editable in the dashboard; these are the
// starting defaults, written for a real school contact, with {{school}}
// and {{name}} placeholders filled from the tracker row at send time.
// Step order matters: step 1 is the intro, step 2 the follow-up, step 3
// the last touch. A school moves one step per send; drip_step in the
// table is the NEXT step to send (0 = nothing sent yet).
// ---------------------------------------------------------------------------

export type DripTemplate = {
  step: 1 | 2 | 3;
  subject: string;
  body: string;
};

export const DRIP_TEMPLATES: DripTemplate[] = [
  {
    step: 1,
    subject: "StudySMART for {{school}} — free pilot for your students",
    body: [
      "Hi {{name}},",
      "",
      "I'm Aarav, the student founder of StudySMART — a free study tool that turns class notes into study guides, flashcards, and practice questions.",
      "",
      "We're opening a free 30-day pilot for a small number of schools. Your students would get the full School plan (guides, Battle Arena, teacher tracker) at no cost, and we'd love your feedback on what actually helps in a real classroom.",
      "",
      "Would you be open to a 15-minute call next week to see if it's a fit for {{school}}?",
      "",
      "Thanks,",
      "Aarav",
    ].join("\n"),
  },
  {
    step: 2,
    subject: "Re: StudySMART pilot for {{school}}",
    body: [
      "Hi {{name}},",
      "",
      "Just following up on my note about a free StudySMART pilot for {{school}}.",
      "",
      "In short: your students paste in their notes and get a study guide, flashcards, and practice questions back — and teachers get a tracker that shows who's actually studying. No cost for the 30-day pilot, no card required.",
      "",
      "Happy to send a one-page overview if that's easier than a call.",
      "",
      "Thanks,",
      "Aarav",
    ].join("\n"),
  },
  {
    step: 3,
    subject: "Closing the loop — StudySMART pilot",
    body: [
      "Hi {{name}},",
      "",
      "Last note from me on this — I don't want to clutter your inbox.",
      "",
      "The free pilot offer for {{school}} stays open if you ever want to try it. Just reply to this email and I'll set your school up the same day.",
      "",
      "Thanks for your time,",
      "Aarav",
    ].join("\n"),
  },
];

/** Fill {{school}} / {{name}} placeholders from a tracker row. */
export function renderDripTemplate(
  template: DripTemplate,
  school: { name: string; contact_email: string }
): { subject: string; body: string } {
  const contactName = school.contact_email.split("@")[0] ?? "";
  const replace = (text: string): string =>
    text
      .split("{{school}}")
      .join(school.name)
      .split("{{name}}")
      .join(contactName);
  return { subject: replace(template.subject), body: replace(template.body) };
}

/** The next drip step for a row, or null when the drip is finished. */
export function nextDripStep(dripStep: number): 1 | 2 | 3 | null {
  if (dripStep === 0) return 1;
  if (dripStep === 1) return 2;
  if (dripStep === 2) return 3;
  return null;
}

/**
 * Is a row due a drip email right now? Due = the drip is not finished
 * and next_send_at is unset (never scheduled — send step 1 now) or in
 * the past. Rows with a future next_send_at are not due yet.
 */
export function isDripDue(
  row: { drip_step: number; next_send_at: string | null },
  now: Date = new Date()
): boolean {
  if (nextDripStep(row.drip_step) === null) return false;
  if (!row.next_send_at) return true;
  const at = new Date(row.next_send_at).getTime();
  if (Number.isNaN(at)) return true;
  return at <= now.getTime();
}

// ---------------------------------------------------------------------------
// CSV — the tracker export/import format. Columns are fixed and in this
// order: name, contact_email, domain, status, notes, drip_step,
// next_send_at. Quoting follows RFC 4180: fields containing a comma,
// quote, or newline are double-quoted, and a quote inside a field is
// doubled. The parser handles the same quoting back, so an export
// round-trips through an import.
// ---------------------------------------------------------------------------

export const OUTREACH_CSV_COLUMNS = [
  "name",
  "contact_email",
  "domain",
  "status",
  "notes",
  "drip_step",
  "next_send_at",
] as const;

function csvEscape(field: string): string {
  if (/[",\n\r]/.test(field)) return `"${field.split('"').join('""')}"`;
  return field;
}

/** Serialise tracker rows to CSV text (with header row). */
export function outreachToCsv(rows: OutreachSchool[]): string {
  const lines = [OUTREACH_CSV_COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.name,
        row.contact_email,
        row.domain,
        row.status,
        row.notes,
        String(row.drip_step),
        row.next_send_at ?? "",
      ]
        .map(csvEscape)
        .join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}

export type CsvParseResult = {
  rows: OutreachSchoolInput[];
  errors: string[];
};

/**
 * Parse tracker CSV text. The header must match OUTREACH_CSV_COLUMNS
 * (extra columns are rejected; missing optional columns default:
 * status "contacted", notes "", drip_step 0, next_send_at null).
 * Rows with a missing name or contact_email, or an unknown status,
 * are skipped and reported in `errors` — never silently invented.
 * drip_step / next_send_at are import-only (export carries them);
 * imported rows start their drip from the given step.
 */
export function parseOutreachCsv(text: string): CsvParseResult {
  const rows: OutreachSchoolInput[] = [];
  const errors: string[] = [];

  // Split into records respecting quoted newlines (RFC 4180).
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ",") {
      record.push(field);
      field = "";
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      record.push(field);
      field = "";
      records.push(record);
      record = [];
      continue;
    }
    field += ch;
  }
  if (field.length > 0 || record.length > 0) {
    record.push(field);
    records.push(record);
  }

  const nonEmpty = records.filter((r) => r.some((c) => c.trim() !== ""));
  if (nonEmpty.length === 0) return { rows, errors };

  const header = nonEmpty[0].map((h) => h.trim().toLowerCase());
  const required = ["name", "contact_email"];
  for (const col of required) {
    if (!header.includes(col)) {
      errors.push(`CSV is missing the required "${col}" column.`);
    }
  }
  if (errors.length > 0) return { rows, errors };
  for (const col of header) {
    if (!(OUTREACH_CSV_COLUMNS as readonly string[]).includes(col)) {
      errors.push(`Unknown column "${col}" — expected: ${OUTREACH_CSV_COLUMNS.join(", ")}.`);
    }
  }
  if (errors.length > 0) return { rows, errors };

  const idx = (col: string): number => header.indexOf(col);
  for (let r = 1; r < nonEmpty.length; r++) {
    const rec = nonEmpty[r];
    const lineNo = r + 1;
    const get = (col: string): string => {
      const i = idx(col);
      return i >= 0 ? (rec[i] ?? "").trim() : "";
    };
    const name = get("name");
    const contactEmail = get("contact_email");
    if (!name || !contactEmail) {
      errors.push(`Line ${lineNo}: skipped — name and contact_email are both required.`);
      continue;
    }
    const statusRaw = get("status") || "contacted";
    if (!isOutreachStage(statusRaw)) {
      errors.push(
        `Line ${lineNo}: skipped — unknown status "${statusRaw}" (expected one of: ${OUTREACH_STAGES.join(", ")}).`
      );
      continue;
    }
    rows.push({
      name,
      contact_email: contactEmail,
      domain: get("domain"),
      status: statusRaw,
      notes: get("notes"),
    });
  }
  return { rows, errors };
}

/** Validate a new/edited tracker row before it is sent to the API. */
export function validateOutreachSchoolInput(
  input: Partial<OutreachSchoolInput>
): string | null {
  if (!input.name || !input.name.trim()) return "School name is required.";
  if (!input.contact_email || !input.contact_email.trim()) {
    return "Contact email is required.";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.contact_email.trim())) {
    return "That contact email doesn't look like an email address.";
  }
  if (input.status !== undefined && !isOutreachStage(input.status)) {
    return `Unknown status — expected one of: ${OUTREACH_STAGES.join(", ")}.`;
  }
  return null;
}
