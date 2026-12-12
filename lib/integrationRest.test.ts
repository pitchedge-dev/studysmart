/**
 * Integration-rest pins (Wave 43): Browse URL adapter round-trip,
 * bonus-XP day mutation, JPEG stored-dimension parse (EXIF
 * no-double-rotate input), missing-0070 detection, and source
 * pins that the remaining contracts are actually mounted
 * (VirtualEnsemble, MascotStudyRoomHost, SchoolVault tab,
 * SectionErrorBoundary wraps, autosave + Wi-Fi grace, blur UI).
 * Run: tsx lib/integrationRest.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  browseCriteriaUrl,
  parseBrowseCriteriaUrl,
} from "./browseCriteriaUrl";
import { DEFAULT_BROWSE_CRITERIA } from "./browseSearch";
import { applyBonusXp, type ActivityDay } from "./activity";
import { parseJpegDimensions } from "./homeworkUploads";
import { isMissingRoomTable } from "../components/MascotStudyRoomHost";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

// ---- Browse URL adapter ----
check("default criteria + public tab = bare path", () => {
  assert.strictEqual(
    browseCriteriaUrl(DEFAULT_BROWSE_CRITERIA, false, "/"),
    "/"
  );
});
check("criteria round-trip through URL", () => {
  const criteria = {
    query: "cell respiration",
    subject: "science" as const,
    level: "middle" as const,
    contentType: "guide" as const,
    duration: "medium" as const,
    minQuestions: 20 as const,
    verifiedOnly: true,
    sort: "questions" as const,
  };
  const url = browseCriteriaUrl(criteria, true, "/");
  const parsed = parseBrowseCriteriaUrl(url.slice(url.indexOf("?")));
  assert.deepStrictEqual(parsed.criteria, criteria);
  assert.strictEqual(parsed.vault, true);
});
check("non-Browse params preserved, Browse keys replaced", () => {
  const url = browseCriteriaUrl(
    DEFAULT_BROWSE_CRITERIA,
    false,
    "/",
    "?join=ABC123&q=old&vault=school"
  );
  assert.strictEqual(url, "/?join=ABC123");
});
check("bad params drop to defaults, minQuestions steps only", () => {
  const parsed = parseBrowseCriteriaUrl(
    "?subject=nope&minQuestions=17&sort=rated&type=video&vault=school"
  );
  assert.strictEqual(parsed.criteria.subject, "all");
  assert.strictEqual(parsed.criteria.minQuestions, 0);
  assert.strictEqual(parsed.criteria.sort, "recent");
  assert.strictEqual(parsed.criteria.contentType, "all");
  assert.strictEqual(parsed.vault, true);
});

// ---- Bonus XP mutation ----
const day: ActivityDay = {
  date: "2026-12-12",
  xp: 50,
  questionsAnswered: 0,
  questionsCorrect: 0,
  guidesGenerated: 0,
  sectionsCompleted: 0,
  conceptsMastered: 0,
  arenaGames: 0,
  arenaWins: 0,
  focusSessions: 1,
  tabLockedSessions: 1,
};
check("applyBonusXp adds XP only, floors, never negative", () => {
  const next = applyBonusXp(day, 13);
  assert.strictEqual(next.xp, 63);
  assert.strictEqual(next.focusSessions, 1);
  assert.strictEqual(applyBonusXp(day, 0), day);
  assert.strictEqual(applyBonusXp(day, -5), day);
  assert.strictEqual(applyBonusXp(day, 12.9).xp, 62);
});

// ---- JPEG stored dimensions ----
check("parseJpegDimensions reads SOF0, rejects junk", () => {
  // SOI + SOF0 segment: len 17, precision 8, h=3000, w=4000.
  const bytes = new Uint8Array([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x0b, 0xb8, 0x0f, 0xa0,
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  ]);
  assert.deepStrictEqual(parseJpegDimensions(bytes), {
    width: 4000,
    height: 3000,
  });
  assert.strictEqual(parseJpegDimensions(new Uint8Array([1, 2, 3])), null);
});

// ---- Missing 0070 detection ----
check("isMissingRoomTable only for the room tables", () => {
  assert.strictEqual(
    isMissingRoomTable(
      'relation "public.mascot_study_room_completions" does not exist'
    ),
    true
  );
  assert.strictEqual(
    isMissingRoomTable(
      "Could not find the table 'public.mascot_study_room_bonus_awards' in the schema cache"
    ),
    true
  );
  assert.strictEqual(
    isMissingRoomTable('relation "public.study_pacts" does not exist'),
    false
  );
  assert.strictEqual(isMissingRoomTable("duplicate key value"), false);
});

// ---- Mount pins ----
const page = read("app/page.tsx");
check("VirtualEnsemble mounted in Music section with measuredScore", () => {
  assert.ok(page.includes("<VirtualEnsemble"));
  assert.ok(page.includes("measuredScore={measuredScore}"));
  assert.ok(page.includes("onMeasuredScore={setMeasuredScore}"));
});
check("SectionErrorBoundary wraps Arena/Browse/Music", () => {
  for (const section of ["Battle Arena", "Browse", "Music Studio"]) {
    assert.ok(
      page.includes(`<SectionErrorBoundary section="${section}">`),
      section
    );
  }
});
check("MascotStudyRoomHost wraps FocusTimer with transition prop", () => {
  assert.ok(page.includes("<MascotStudyRoomHost"));
  assert.ok(page.includes("onTimerStateChange={onTimerStateChange}"));
  assert.ok(page.includes("activity.recordBonusXp(bonusXp)"));
});
check("Study Pact top banner still mounted (Job B)", () => {
  assert.ok(page.includes("<StudyPactTopBanner"));
});
check("blur warning Retake/Use anyway UI in guide upload", () => {
  assert.ok(page.includes("blurWarnings.map"));
  assert.ok(page.includes("Use anyway"));
  assert.ok(page.includes("Retake"));
});

const browse = read("components/Browse.tsx");
check("Browse Vault tab + URL state wired", () => {
  assert.ok(browse.includes("My School&apos;s Vault"));
  assert.ok(browse.includes("<SchoolVault"));
  assert.ok(browse.includes("parseBrowseCriteriaUrl(window.location.search)"));
  assert.ok(browse.includes("history.replaceState"));
  assert.ok(browse.includes('"popstate"'));
  assert.ok(browse.includes("onCloneItem"));
});

const host = read("components/MascotStudyRoomHost.tsx");
check("host: presence channel, parse, heartbeat, award-first XP", () => {
  assert.ok(host.includes("mascotStudyRoomChannel(pact.id)"));
  assert.ok(host.includes("parsePresencePayload(raw)"));
  assert.ok(host.includes("HEARTBEAT_MS"));
  assert.ok(host.includes("mascot_study_room_bonus_awards"));
  assert.ok(host.includes("mascot_study_room_completions"));
  // XP credited after the award insert, in that order in source.
  assert.ok(
    host.indexOf("const awardInsert") <
      host.indexOf("onBonusXpRef.current(verdict.bonusXp)")
  );
  assert.ok(host.includes("fetchStudyPacts()"));
});

const assignment = read("components/AssignmentStudentView.tsx");
check("autosave restore/save/clear wired in answer surface", () => {
  assert.ok(assignment.includes("createAutosaveStore"));
  assert.ok(assignment.includes("scheduleSave"));
  assert.ok(assignment.includes("resolveRestore"));
  assert.ok(assignment.includes("clearOnSubmit"));
});
const studyMode = read("components/StudyModeStudent.tsx");
check("Wi-Fi grace wired, offline never logged as exit", () => {
  assert.ok(studyMode.includes("createConnectivityGrace"));
  assert.ok(studyMode.includes('classifyStudyModeExit("offline")'));
  assert.ok(studyMode.includes("not counted as leaving the tab"));
});
const uploads = read("lib/homeworkUploads.ts");
check("EXIF plan + blur assess in resize path", () => {
  assert.ok(uploads.includes("planOrientationCorrection"));
  assert.ok(uploads.includes("parseExifOrientation"));
  assert.ok(uploads.includes("assessSharpness"));
});
const ensemble = read("components/VirtualEnsemble.tsx");
check("score re-upload wired for teacher", () => {
  assert.ok(ensemble.includes("replaceScore"));
  assert.ok(ensemble.includes("Replace score"));
});
const outreach = read("app/admin/outreach/page.tsx");
check("outreach preflight banner still mounted (Job U)", () => {
  assert.ok(outreach.includes("/api/outreach/preflight"));
  assert.ok(outreach.includes("preflight.launch.label"));
});

console.log(`\n${passed} checks passed`);
