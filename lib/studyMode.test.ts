/**
 * Wave 43 Job H — Study Mode Esc recovery state machine.
 * Run: npx tsx lib/studyMode.test.ts
 */
import assert from "node:assert";
import {
  INITIAL_STUDY_MODE_PRESENCE,
  STUDY_MODE_ESC_GRACE_MS,
  escGraceSecondsLeft,
  transitionStudyModePresence,
  type StudyModePresenceEvent,
  type StudyModePresenceState,
} from "./studyMode";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}
function run(
  events: StudyModePresenceEvent[],
  from: StudyModePresenceState = INITIAL_STUDY_MODE_PRESENCE,
) {
  let state = from;
  const effects: string[] = [];
  for (const e of events) {
    const t = transitionStudyModePresence(state, e);
    state = t.state;
    for (const fx of t.effects) {
      effects.push(fx.type === "log" ? `log:${fx.kind}@${fx.at}` : fx.type);
    }
  }
  return { state, effects };
}
const ENTER: StudyModePresenceEvent = { type: "fullscreen-enter", at: 0 };
const ESC: StudyModePresenceEvent = {
  type: "fullscreen-exit",
  at: 10_000,
  visible: true,
  focused: true,
};

check("Esc -> grace -> re-enter in time logs NO alert", () => {
  const { state, effects } = run([
    ENTER,
    ESC,
    { type: "fullscreen-enter", at: 10_000 + STUDY_MODE_ESC_GRACE_MS - 1 },
  ]);
  assert.deepEqual(effects, ["start-grace", "cancel-grace"]);
  assert.equal(state.phase, "locked-in");
  assert.equal(state.exitLogged, false);
});

check("Esc -> grace expires -> fullscreen-exit alert at expiry", () => {
  const early = run([ENTER, ESC, { type: "grace-tick", at: 12_999 }]);
  assert.deepEqual(early.effects, ["start-grace"]);
  assert.equal(early.state.phase, "esc-grace");
  const late = run([ENTER, ESC, { type: "grace-tick", at: 13_000 }]);
  assert.deepEqual(late.effects, ["start-grace", "log:fullscreen-exit@13000"]);
  assert.equal(late.state.phase, "away");
});

check("re-enter after grace expiry logs a return (dashboard unlocks)", () => {
  const { state, effects } = run([
    ENTER,
    ESC,
    { type: "grace-tick", at: 13_000 },
    { type: "fullscreen-enter", at: 20_000 },
  ]);
  assert.deepEqual(effects, [
    "start-grace",
    "log:fullscreen-exit@13000",
    "log:tab-return@20000",
  ]);
  assert.equal(state.phase, "locked-in");
});

check("visibility hidden flags IMMEDIATELY, no grace", () => {
  const { effects } = run([ENTER, { type: "visibility-hidden", at: 5_000 }]);
  assert.deepEqual(effects, ["log:tab-exit@5000"]);
});

check("visibility hidden inside Esc grace cancels grace, flags at once", () => {
  const { state, effects } = run([
    ENTER,
    ESC,
    { type: "visibility-hidden", at: 10_500 },
    { type: "grace-tick", at: 13_000 },
  ]);
  assert.deepEqual(effects, ["start-grace", "cancel-grace", "log:tab-exit@10500"]);
  assert.equal(state.phase, "away");
});

check("window blur (other app) flags immediately; return logs once", () => {
  const { state, effects } = run([
    ENTER,
    { type: "window-blur", at: 5_000 },
    { type: "window-blur", at: 5_100 },
    { type: "visibility-hidden", at: 5_200 },
    { type: "window-focus", at: 9_000 },
    { type: "visibility-visible", at: 9_100 },
  ]);
  assert.deepEqual(effects, ["log:tab-exit@5000", "log:tab-return@9000"]);
  assert.equal(state.phase, "locked-in");
});

check("blur churn during fullscreen transition is not an exit", () => {
  const { state, effects } = run([
    ENTER,
    { type: "window-blur", at: 100, duringFullscreenTransition: true },
    { type: "window-focus", at: 200 },
  ]);
  assert.deepEqual(effects, []);
  assert.equal(state.phase, "locked-in");
});

check("fullscreen drop while hidden is a true exit, not grace", () => {
  const { effects } = run([
    ENTER,
    { type: "fullscreen-exit", at: 5_000, visible: false, focused: false },
  ]);
  assert.deepEqual(effects, ["log:tab-exit@5000"]);
});

check("fullscreen-exit when never fullscreen logs nothing", () => {
  const { effects } = run([
    { type: "fullscreen-exit", at: 5_000, visible: true, focused: true },
  ]);
  assert.deepEqual(effects, []);
});

check("tab switch without fullscreen still flags; visible returns", () => {
  const { effects } = run([
    { type: "visibility-hidden", at: 1_000 },
    { type: "visibility-visible", at: 2_000 },
  ]);
  assert.deepEqual(effects, ["log:tab-exit@1000", "log:tab-return@2000"]);
});

check("countdown reads 3 -> 2 -> 1, null outside grace", () => {
  const { state } = run([ENTER, ESC]);
  assert.equal(escGraceSecondsLeft(state, 10_000), 3);
  assert.equal(escGraceSecondsLeft(state, 11_001), 2);
  assert.equal(escGraceSecondsLeft(state, 12_999), 1);
  assert.equal(escGraceSecondsLeft(INITIAL_STUDY_MODE_PRESENCE, 0), null);
});

console.log(`\n${checks} checks passed.`);
