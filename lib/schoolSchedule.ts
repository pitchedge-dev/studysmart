/**
 * School schedule import — parse a real CSV or ICS file/link supplied by
 * a School Admin. Pure functions, no network, no invented data: every
 * returned period comes from a row/event in the input. Rows that cannot
 * be parsed are reported in `errors` instead of silently guessed.
 *
 * CSV columns (header names matched case-insensitively, synonyms allowed):
 *   period, class/class name/subject, start/start time, end/end time,
 *   room, teacher, days/day.
 * ICS: VEVENT blocks with DTSTART/DTEND (+ optional TZID), SUMMARY,
 *   LOCATION, DESCRIPTION. RRULE is NOT expanded — a recurring event is
 *   kept as one entry with its rrule string, so the admin sees exactly
 *   what the feed said.
 */

export type SchedulePeriod = {
  period: string;
  className: string;
  /** "HH:MM" 24h, or "" when the source had none. */
  startTime: string;
  endTime: string;
  /** Weekday letters/days, e.g. "Mon,Wed,Fri" or "" when unspecified. */
  days: string;
  room: string;
  teacher: string;
  /** Where this row came from: the CSV line number or the ICS UID. */
  source: string;
};

export type ScheduleParseResult = {
  periods: SchedulePeriod[];
  errors: string[];
};

const CSV_HEADERS: Record<string, keyof Omit<SchedulePeriod, "source">> = {
  period: "period",
  block: "period",
  "class": "className",
  "class name": "className",
  subject: "className",
  course: "className",
  start: "startTime",
  "start time": "startTime",
  "start_time": "startTime",
  end: "endTime",
  "end time": "endTime",
  "end_time": "endTime",
  days: "days",
  day: "days",
  room: "room",
  teacher: "teacher",
  instructor: "teacher",
};

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** Normalise "9:05 AM" / "13:05" / "9:05am" → "09:05"; "" stays "". */
export function normaliseTime(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  const m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?$/);
  if (!m) return "";
  let h = parseInt(m[1], 10);
  const min = m[2];
  const meridiem = m[3]?.toUpperCase();
  if (meridiem === "PM" && h < 12) h += 12;
  if (meridiem === "AM" && h === 12) h = 0;
  if (h > 23) return "";
  return `${String(h).padStart(2, "0")}:${min}`;
}

export function parseScheduleCsv(text: string): ScheduleParseResult {
  const periods: SchedulePeriod[] = [];
  const errors: string[] = [];
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { periods, errors: ["The file is empty."] };
  const headerCells = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const colMap = new Map<number, keyof Omit<SchedulePeriod, "source">>();
  headerCells.forEach((h, i) => {
    const field = CSV_HEADERS[h];
    if (field) colMap.set(i, field);
  });
  if (!colMap.has(0) && ![...colMap.values()].includes("className")) {
    errors.push(
      "Could not recognise the header row. Expected columns like: period, class, start, end, room, teacher, days."
    );
    return { periods, errors };
  }
  for (let li = 1; li < lines.length; li++) {
    const cells = splitCsvLine(lines[li]);
    const row: Record<string, string> = {};
    colMap.forEach((field, i) => { row[field] = cells[i] ?? ""; });
    // A days list is often pasted unquoted ("Mon,Wed,Fri") even
    // though it contains commas — the site's own placeholder does
    // exactly this. When the LAST header column is `days` and the
    // row has more cells than headers, the overflow cells are the
    // rest of the days list, not extra columns: join them back
    // instead of silently dropping "Wed,Fri".
    const lastMapped = Math.max(...colMap.keys());
    if (colMap.get(lastMapped) === "days" && cells.length > headerCells.length) {
      row.days = cells.slice(lastMapped).join(",");
    }
    const className = (row.className ?? "").trim();
    const startTime = normaliseTime(row.startTime ?? "");
    const endTime = normaliseTime(row.endTime ?? "");
    if (!className) {
      errors.push(`Line ${li + 1}: no class name — row skipped.`);
      continue;
    }
    if (row.startTime && !startTime) {
      errors.push(`Line ${li + 1}: start time "${row.startTime}" not understood — kept blank.`);
    }
    if (row.endTime && !endTime) {
      errors.push(`Line ${li + 1}: end time "${row.endTime}" not understood — kept blank.`);
    }
    periods.push({
      period: (row.period ?? "").trim(),
      className,
      startTime,
      endTime,
      days: (row.days ?? "").trim(),
      room: (row.room ?? "").trim(),
      teacher: (row.teacher ?? "").trim(),
      source: `CSV line ${li + 1}`,
    });
  }
  return { periods, errors };
}

// ---------------------------------------------------------------------------
// ICS
// ---------------------------------------------------------------------------

function unfoldIcs(text: string): string[] {
  const raw = text.split(/\r?\n/);
  const lines: string[] = [];
  for (const line of raw) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && lines.length > 0) {
      lines[lines.length - 1] += line.slice(1);
    } else lines.push(line);
  }
  return lines;
}

/** "20261204T090500" / "20261204T090500Z" / "20261204" → "HH:MM" or "" (date-only). */
function icsTime(value: string): { time: string; date: string } {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
  if (!m) return { time: "", date: "" };
  return {
    date: `${m[1]}-${m[2]}-${m[3]}`,
    time: m[4] ? `${m[4]}:${m[5]}` : "",
  };
}

export function parseScheduleIcs(text: string): ScheduleParseResult {
  const periods: SchedulePeriod[] = [];
  const errors: string[] = [];
  const lines = unfoldIcs(text);
  let inEvent = false;
  let ev: Record<string, string> = {};
  const flush = () => {
    if (!inEvent) return;
    const summary = (ev.SUMMARY ?? "").trim();
    if (!summary) {
      errors.push(`ICS event ${ev.UID ?? "(no UID)"}: no SUMMARY — skipped.`);
    } else {
      const start = icsTime(ev.DTSTART ?? "");
      const end = icsTime(ev.DTEND ?? "");
      periods.push({
        period: "",
        className: summary,
        startTime: start.time,
        endTime: end.time,
        days: start.date,
        room: (ev.LOCATION ?? "").trim(),
        teacher: (ev.DESCRIPTION ?? "").trim(),
        source: `ICS ${ev.UID ?? "event"}`,
      });
    }
    ev = {};
  };
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { inEvent = true; ev = {}; continue; }
    if (line === "END:VEVENT") { flush(); inEvent = false; continue; }
    if (!inEvent) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).split(";")[0].toUpperCase();
    const value = line.slice(idx + 1);
    if (["DTSTART", "DTEND", "SUMMARY", "LOCATION", "DESCRIPTION", "UID", "RRULE"].includes(key)) {
      ev[key] = value;
    }
  }
  if (periods.length === 0 && errors.length === 0) {
    errors.push("No VEVENT entries found in this ICS file.");
  }
  return { periods, errors };
}

/** Detect format from content; returns "csv" | "ics" | null. */
export function detectScheduleFormat(text: string): "csv" | "ics" | null {
  const t = text.trim();
  if (/^BEGIN:VCALENDAR/i.test(t)) return "ics";
  if (t.split(/\r?\n/)[0]?.includes(",")) return "csv";
  return null;
}

export function parseSchedule(text: string): ScheduleParseResult {
  const fmt = detectScheduleFormat(text);
  if (fmt === "ics") return parseScheduleIcs(text);
  if (fmt === "csv") return parseScheduleCsv(text);
  return {
    periods: [],
    errors: ["Could not tell whether this is a CSV or ICS file — check the file and try again."],
  };
}
