/**
 * Wave 43 Job G — calibration logic tests.
 * Run: tsx lib/musicCalibration.test.ts
 */
import assert from "node:assert";
import {
  calibrationCaveat,
  calibrationIsFresh,
  classifyFramePicture,
  classifyNoise,
  frameLumaStats,
  frameRms,
  rmsToDbfs,
  scoringGate,
  summarizeNoiseFloor,
  type CalibrationResult,
} from "./musicCalibration";

// --- dBFS conversion grounded in existing detector thresholds ---
assert.ok(Math.abs(rmsToDbfs(1) - 0) < 1e-9);
assert.ok(Math.abs(rmsToDbfs(0.01) - -40) < 0.01, "pitch silence gate 0.01 = -40 dBFS");
assert.ok(Math.abs(rmsToDbfs(0.02) - -33.98) < 0.01, "onset threshold 0.02 ≈ -34 dBFS");
assert.strictEqual(rmsToDbfs(0), -100);
assert.strictEqual(rmsToDbfs(Number.NaN), -100);

// --- frame RMS ---
assert.strictEqual(frameRms([]), 0);
assert.ok(Math.abs(frameRms([0.5, -0.5, 0.5, -0.5]) - 0.5) < 1e-9);

// --- noise floor summary: median is the floor, cough doesn't move it ---
const quiet = summarizeNoiseFloor(Array(60).fill(0.002));
assert.ok(quiet);
assert.ok(Math.abs(quiet.noiseFloorDbfs - rmsToDbfs(0.002)) < 1e-9);
assert.strictEqual(quiet.transientDetected, false);
const withCough = summarizeNoiseFloor([...Array(59).fill(0.002), 0.5]);
assert.ok(withCough);
assert.strictEqual(withCough.medianRms, 0.002, "one loud sample must not raise the floor");
assert.strictEqual(withCough.peakRms, 0.5);
assert.strictEqual(summarizeNoiseFloor([]), null);
assert.strictEqual(summarizeNoiseFloor([Number.NaN]), null);
// Sustained loud bursts in the top decile = transient flagged.
const bursty = summarizeNoiseFloor([...Array(50).fill(0.002), ...Array(10).fill(0.2)]);
assert.ok(bursty?.transientDetected);

// --- band classification: quiet / classroom / too-loud ---
assert.strictEqual(classifyNoise(-60), "quiet");
assert.strictEqual(classifyNoise(-48), "quiet");
assert.strictEqual(classifyNoise(-47.9), "classroom");
assert.strictEqual(classifyNoise(-40), "classroom");
assert.strictEqual(classifyNoise(-34), "classroom");
assert.strictEqual(classifyNoise(-33.9), "too-loud");
assert.strictEqual(classifyNoise(-20), "too-loud");

// --- hysteresis: hovering on a boundary doesn't flap ---
assert.strictEqual(classifyNoise(-46, "quiet"), "quiet", "quiet holds until -45");
assert.strictEqual(classifyNoise(-44.9, "quiet"), "classroom");
assert.strictEqual(classifyNoise(-50, "classroom"), "classroom", "classroom holds until -51");
assert.strictEqual(classifyNoise(-51.1, "classroom"), "quiet");
assert.strictEqual(classifyNoise(-32, "classroom"), "classroom", "classroom holds until -31");
assert.strictEqual(classifyNoise(-30.9, "classroom"), "too-loud");
assert.strictEqual(classifyNoise(-36, "too-loud"), "too-loud", "too-loud holds until -37");
assert.strictEqual(classifyNoise(-37.1, "too-loud"), "classroom");
assert.strictEqual(classifyNoise(-52, "too-loud"), "quiet", "big drop can skip a band");

// --- frame picture: only dark/blank detection, never instrument ID ---
assert.strictEqual(classifyFramePicture(10, 40), "too-dark");
assert.strictEqual(classifyFramePicture(120, 2), "blank-or-covered");
assert.strictEqual(classifyFramePicture(120, 40), "usable-image");
assert.strictEqual(classifyFramePicture(Number.NaN, 40), "blank-or-covered");
const stats = frameLumaStats(new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]));
assert.ok(Math.abs(stats.meanLuma - 127.5) < 1);
assert.ok(stats.lumaStdDev > 100);
assert.deepStrictEqual(frameLumaStats([]), { meanLuma: 0, lumaStdDev: 0 });

// --- scoring gate: fair, never silent ---
function result(band: CalibrationResult["band"], ack = false, atMs = 1000): CalibrationResult {
  const rms = band === "quiet" ? 0.002 : band === "classroom" ? 0.01 : 0.05;
  const noise = summarizeNoiseFloor(Array(60).fill(rms));
  assert.ok(noise);
  return {
    noise,
    band,
    framing: "cant-verify",
    framePicture: null,
    acknowledgedWarning: ack,
    completedAtMs: atMs,
  };
}
assert.strictEqual(scoringGate(null, 1000), "needs-calibration");
assert.strictEqual(scoringGate(result("quiet"), 1000), "proceed");
assert.strictEqual(scoringGate(result("classroom"), 1000), "proceed-with-warning");
assert.strictEqual(scoringGate(result("too-loud"), 1000), "warn-first");
assert.strictEqual(scoringGate(result("too-loud", true), 1000), "proceed-with-warning");
// Stale calibration must be redone.
assert.strictEqual(scoringGate(result("quiet", false, 0), 11 * 60 * 1000), "needs-calibration");
assert.strictEqual(calibrationIsFresh(result("quiet", false, 0), 10 * 60 * 1000), true);

// --- caveat attached to scores is plain about a loud room ---
assert.match(calibrationCaveat(result("too-loud", true)), /too loud for reliable pitch detection/);
assert.match(calibrationCaveat(result("quiet")), /quiet room/);
assert.match(calibrationCaveat(result("classroom")), /masked very soft notes/);

console.log("musicCalibration.test.ts: all assertions passed");
