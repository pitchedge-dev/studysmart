/**
 * Gradebook CSV export (Batch 3, item 15) — pure logic.
 *
 * Builds a CSV the teacher can import into Canvas, PowerSchool or
 * Google Classroom: one row per student with final-test scores,
 * Music Studio /100, and Battle Arena participation. The caller
 * supplies only scores that were actually measured — a missing score
 * stays blank in the CSV, never a 0 or a guess.
 */

export type GradebookRowInput = {
  studentName: string;
  finalTestScore: number | null; // percent, 0–100
  musicStudioScore: number | null; // /100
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
        r.arenaGamesPlayed === null ? "" : String(r.arenaGamesPlayed),
        r.arenaWinRate === null ? "" : String(Math.round(r.arenaWinRate * 100)),
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return lines.join("\n");
}
