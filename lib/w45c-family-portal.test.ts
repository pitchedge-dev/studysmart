/** Wave 45 Part 5 (Worker C) — family portal pure helpers:
 *  permission defaults/normalisation, membership + parent-of-child,
 *  shareable-code picking, week stats, quests/leaderboard, call
 *  signaling state machine, code formats, missing-table detection. */
import assert from "node:assert";
import {
  DEFAULT_CHILD_PERMISSIONS,
  parseFamilyGroup,
  parseChildPermissions,
  normalizeChildPermissions,
  childPermissionsToRow,
  familyRoleOf,
  isParentOfChild,
  linkedChildren,
  pickShareableCode,
  seatForCode,
  isParentCodeFormat,
  isChildCodeFormat,
  connectLink,
  hiddenSectionsForPermissions,
  weekWindow,
  summarizeWeek,
  streakFromRows,
  computeFamilyQuests,
  questStarsForChild,
  sortLeaderboard,
  callTransition,
  familyCallChannel,
  isFamilyTableMissing,
  type ActivityDayRow,
} from "./familyPortal";

let n = 0;
const ok = (c: unknown, m: string) => { assert.ok(c, m); n++; };
const eq = (a: unknown, b: unknown, m: string) => { assert.deepEqual(a, b, m); n++; };

// --- Permission defaults -------------------------------------------------
eq(parseChildPermissions(null), DEFAULT_CHILD_PERMISSIONS, "no row = defaults (all on)");
eq(DEFAULT_CHILD_PERMISSIONS.strictHintOnly, false, "strict hint off by default");
eq(DEFAULT_CHILD_PERMISSIONS.lockedAgeTier, null, "no age lock by default");
const parsed = parseChildPermissions({
  allow_battle_arena: false,
  strict_hint_only: true,
  locked_age_tier: "middle",
  allow_music_studio: "yes", // wrong type -> default
});
eq(parsed.allowBattleArena, false, "arena off parsed");
eq(parsed.strictHintOnly, true, "strict parsed");
eq(parsed.lockedAgeTier, "middle", "age lock parsed");
eq(parsed.allowMusicStudio, true, "non-boolean falls back to on");
eq(parseChildPermissions({ locked_age_tier: "bogus" }).lockedAgeTier, null, "bogus tier -> no lock");
eq(normalizeChildPermissions({ allowVideoStudio: false }).allowVideoStudio, false, "normalize keeps false");
eq(normalizeChildPermissions(null), DEFAULT_CHILD_PERMISSIONS, "normalize null = defaults");
eq(
  childPermissionsToRow({ ...DEFAULT_CHILD_PERMISSIONS, allowBattleArena: false }).allow_battle_arena,
  false,
  "row mapping snake_case"
);
eq(hiddenSectionsForPermissions(null), [], "no permissions = hide nothing");
eq(
  hiddenSectionsForPermissions({ ...DEFAULT_CHILD_PERMISSIONS, allowBattleArena: false, allowMusicStudio: false }),
  ["arena", "music"],
  "arena+music hidden"
);
eq(
  hiddenSectionsForPermissions({ ...DEFAULT_CHILD_PERMISSIONS, allowFriendsAndPacts: false, allowVideoStudio: false }),
  ["friends", "video-studio", "video-hub"],
  "friends+video hidden"
);

// --- Membership ------------------------------------------------------------
const family = parseFamilyGroup({
  id: "fam-1",
  owner_user_id: "owner",
  parent_code_1: "FAM-PAR-AAAA",
  parent_user_id_1: "mom",
  parent_code_2: "FAM-PAR-BBBB",
  parent_user_id_2: null,
  child_code_1: "FAM-KID-CCCC",
  child_user_id_1: "kid1",
  child_code_2: "FAM-KID-DDDD",
  child_user_id_2: null,
  referral_code: "FRIEND10-XYZ",
});
eq(familyRoleOf(family, "mom"), "parent", "parent seat role");
eq(familyRoleOf(family, "kid1"), "child", "child seat role");
eq(familyRoleOf(family, "owner"), "parent", "owner counts as parent");
eq(familyRoleOf(family, "stranger"), null, "stranger has no role");
eq(familyRoleOf(family, null), null, "null user no role");
ok(isParentOfChild(family, "mom", "kid1"), "mom is parent of kid1");
ok(isParentOfChild(family, "owner", "kid1"), "owner is parent of kid1");
ok(!isParentOfChild(family, "kid1", "kid1"), "child is not their own parent");
ok(!isParentOfChild(family, "mom", "stranger"), "not parent of stranger");
ok(!isParentOfChild(family, "stranger", "kid1"), "stranger not parent");
eq(linkedChildren(family).map((s) => s.userId), ["kid1"], "one linked child");

// Alternate seat column spelling parses too.
const alt = parseFamilyGroup({
  id: "fam-2", parent_code_1: "FAM-PAR-1", parent_1_user_id: "dad",
  child_code_1: "FAM-KID-1", child_1_user_id: "kid9",
});
eq(familyRoleOf(alt, "dad"), "parent", "alt spelling parent");
eq(familyRoleOf(alt, "kid9"), "child", "alt spelling child");

// Shareable code: first unused, child seats first, never own seat.
eq(pickShareableCode(family, "kid1")?.code, "FAM-KID-DDDD", "spare child code first");
const full = parseFamilyGroup({
  id: "f", parent_code_1: "FAM-PAR-1", parent_user_id_1: "a",
  parent_code_2: "FAM-PAR-2", parent_user_id_2: "b",
  child_code_1: "FAM-KID-1", child_user_id_1: "c",
  child_code_2: "FAM-KID-2", child_user_id_2: "d",
});
eq(pickShareableCode(full, "c"), null, "full family has no spare code");
eq(seatForCode(family, " fam-kid-cccc ")?.id, "child1", "seat lookup normalises");
eq(seatForCode(family, "NOPE"), null, "unknown code no seat");

// --- Codes + links ---------------------------------------------------------
ok(isParentCodeFormat("FAM-PAR-AB12"), "parent code format");
ok(!isParentCodeFormat("FAM-KID-AB12"), "kid code is not parent code");
ok(isChildCodeFormat("FAM-KID-AB12"), "child code format");
ok(!isParentCodeFormat("FAM-PAR"), "bare prefix too short");
eq(connectLink("https://x.test/", "FAM-KID-1"), "https://x.test/connect?code=FAM-KID-1", "connect link");
eq(familyCallChannel("fam-1"), "family:fam-1", "call channel name");

// --- Week stats --------------------------------------------------------------
// 2026-12-12 is a Saturday; week Mon 2026-12-07 .. Sun 2026-12-13.
const sat = new Date(2026, 11, 12);
eq(weekWindow(sat), { startKey: "2026-12-07", endKey: "2026-12-13" }, "Mon-start week");
const rows: ActivityDayRow[] = [
  { activity_date: "2026-12-07", questions_answered: 10, questions_correct: 8, guides_generated: 1, sections_completed: 2, xp: 100 },
  { activity_date: "2026-12-12", questions_answered: 10, questions_correct: 6, guides_generated: 0, sections_completed: 1, arena_games: 2, xp: 50 },
  { activity_date: "2026-11-30", questions_answered: 99, questions_correct: 99, guides_generated: 9 },
];
const week = summarizeWeek(rows, sat);
eq(week.questionsAnswered, 20, "week questions only");
eq(week.avgScorePercent, 70, "avg score 14/20");
eq(week.guidesGenerated, 1, "week guides");
eq(week.activeDays, 2, "active days");
eq(summarizeWeek([], sat).avgScorePercent, null, "no answers = null score (—), never 0%");
eq(streakFromRows(rows, sat), 1, "streak ends today");
eq(
  streakFromRows(
    [
      { activity_date: "2026-12-10", questions_answered: 1 },
      { activity_date: "2026-12-11", questions_answered: 1 },
    ],
    sat
  ),
  2,
  "streak survives an unstarted today"
);
eq(streakFromRows([], sat), 0, "no activity no streak");

// --- Quests + leaderboard ----------------------------------------------------
const childA = { focusMinutes: 60, week: summarizeWeek(rows, sat) };
const childB = {
  focusMinutes: null,
  week: summarizeWeek(
    [{ activity_date: "2026-12-08", questions_answered: 40, questions_correct: 30, guides_generated: 3, sections_completed: 9, arena_games: 4 }],
    sat
  ),
};
const quests = computeFamilyQuests([childA, childB]);
const byId = Object.fromEntries(quests.map((q) => [q.id, q]));
eq(byId["questions-50"].current, 60, "family questions sum");
ok(byId["questions-50"].complete, "question quest complete at 60/50");
eq(byId["questions-50"].progress, 1, "progress capped at 1");
eq(byId["focus-100"].current, 60, "null focus counts 0, never invented");
ok(!byId["focus-100"].complete, "focus quest incomplete at 60/100");
eq(computeFamilyQuests([]).every((q) => q.current === 0 && !q.complete), true, "no children = zero progress");
ok(questStarsForChild(childB) >= 3, "child B earned quest stars");
eq(
  questStarsForChild({ focusMinutes: null, week: summarizeWeek([], sat) }),
  0,
  "no activity = no stars"
);
const board = sortLeaderboard([
  { userId: "1", name: "Zed", streak: 9, questionsAnswered: 5, questStars: 1 },
  { userId: "2", name: "Amy", streak: 1, questionsAnswered: 5, questStars: 2 },
  { userId: "3", name: "Bo", streak: 1, questionsAnswered: 9, questStars: 1 },
]);
eq(board.map((b) => b.name), ["Amy", "Bo", "Zed"], "stars, then questions, then streak");

// --- Call state machine --------------------------------------------------------
eq(callTransition("idle", "ring"), "ringing-out", "child rings");
eq(callTransition("idle", "incoming"), "ringing-in", "parent incoming");
eq(callTransition("ringing-out", "answer-ready"), "connecting", "answer connects");
eq(callTransition("ringing-in", "answer"), "connecting", "parent answers");
eq(callTransition("connecting", "connected"), "in-call", "connected");
eq(callTransition("in-call", "hangup"), "ended", "hangup ends");
eq(callTransition("ringing-out", "quick-reply"), "ended", "quick reply ends ring");
eq(callTransition("ringing-in", "decline"), "ended", "decline ends");
eq(callTransition("ended", "answer"), "ended", "late answer ignored");
eq(callTransition("idle", "answer"), "idle", "answer while idle ignored");
eq(callTransition("ended", "reset"), "idle", "reset to idle");
eq(callTransition("ringing-out", "timeout"), "ended", "timeout ends");

// --- Missing-table detection ---------------------------------------------------
ok(isFamilyTableMissing({ code: "PGRST205", message: "x" }), "PGRST205 missing");
ok(isFamilyTableMissing({ code: "42P01", message: "x" }), "42P01 missing");
ok(
  isFamilyTableMissing({ message: "Could not find the table 'public.family_groups' in the schema cache" }),
  "schema-cache message missing"
);
ok(!isFamilyTableMissing({ code: "23505", message: "duplicate key" }), "other errors not missing");
ok(!isFamilyTableMissing(null), "null error not missing");

console.log(`w45c-family-portal: ${n} checks passed`);
