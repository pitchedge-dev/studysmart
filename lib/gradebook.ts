/**
 * Gradebook CSV export (Batch 3, item 15) — pure logic.
 *
 * Builds a CSV the teacher can import into Canvas, PowerSchool or
 * Google Classroom: one row per student with final-test scores,
 * Music Studio /100, Brain Dump /100, Tab-Lock streak (days), and
 * Battle Arena participation. The caller supplies only scores that
 * were actually measured — a missing score stays blank in the CSV,
 * never a 0 or a guess.
 */
export type GradebookRowInput = {
  studentName: string;
  finalTestScore: number | null; // percent, 0–100
  musicStudioScore: number | null; // /100
  brainDumpScore: number | null; // /100, AI-graded Brain Dump (opt-in check)
  tabLockStreak: number | null; // days, consecutive Tab-Lock focus days
  arenaGamesPlayed: number | null;
  arenaWinRate: number | null; // 0–1
};

function csvCell(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function buildGradebookCsv(rows: GradebookRowInput[]): string {
  const header = [
    "Student",
    "Final Test Score (%)",
    "Music Studio Score (/100)",
    "Brain Dump Grade (/100)",
    "Tab-Lock Streak (days)",
    "Battle Arena Games Played",
    "Battle Arena Win Rate (%)",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.studentName,
        r.finalTestScore === null ? "" : String(Math.round(r.finalTestScore)),
        r.musicStudioScore === null ? "" : String(Math.round(r.musicStudioScore)),
        r.brainDumpScore == null ? "" : String(Math.round(r.brainDumpScore)),
        r.tabLockStreak == null ? "" : String(r.tabLockStreak),
        r.arenaGamesPlayed === null ? "" : String(r.arenaGamesPlayed),
        r.arenaWinRate === null ? "" : String(Math.round(r.arenaWinRate * 100)),
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Tracker-based export (Dec 5, gap-closure job 3): build the same CSV
// from the teacher tracker's measured rows instead of manual paste.
// Only scores the tracker actually measured are filled in — the
// tracker carries no final-test score and no arena numbers, so those
// stay blank here (the manual-paste export remains the fallback for
// them). Music Studio /100, Brain Dump /100 and Tab-Lock streak all
// come from the synced student_metrics rows the caller passes in; a
// student with no synced value gets a blank, never a 0.
// ---------------------------------------------------------------------------

export function trackerRowsToGradebookRows(
  rows: Array<{ user_id: string }>,
  displayNames: Map<string, string> | Record<string, string>,
  musicScores?: Map<string, number | null> | Record<string, number | null>,
  brainDumpScores?: Map<string, number | null> | Record<string, number | null>,
  tabLockStreaks?: Map<string, number | null> | Record<string, number | null>
): GradebookRowInput[] {
  const nameOf = (userId: string): string => {
    const n =
      displayNames instanceof Map ? displayNames.get(userId) : displayNames[userId];
    return (n ?? "").trim() || `${userId.slice(0, 8)}…`;
  };
  const musicOf = (userId: string): number | null => {
    if (!musicScores) return null;
    const v =
      musicScores instanceof Map ? musicScores.get(userId) : musicScores[userId];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  const brainDumpOf = (userId: string): number | null => {
    if (!brainDumpScores) return null;
    const v =
      brainDumpScores instanceof Map ? brainDumpScores.get(userId) : brainDumpScores[userId];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  const tabLockOf = (userId: string): number | null => {
    if (!tabLockStreaks) return null;
    const v =
      tabLockStreaks instanceof Map ? tabLockStreaks.get(userId) : tabLockStreaks[userId];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  return rows.map((r) => ({
    studentName: nameOf(r.user_id),
    finalTestScore: null,
    musicStudioScore: musicOf(r.user_id),
    brainDumpScore: brainDumpOf(r.user_id),
    tabLockStreak: tabLockOf(r.user_id),
    arenaGamesPlayed: null,
    arenaWinRate: null,
  }));
}
