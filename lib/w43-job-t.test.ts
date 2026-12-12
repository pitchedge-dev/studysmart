/**
 * Wave 43 Job T — stability hardening tests.
 * Run: npx tsx lib/w43-job-t.test.ts   (plain node:assert, no network/DB)
 *
 * Covers the pure cores: arena FPS guard + preload cache/progress, EXIF
 * orientation + blur + duplicate-paragraph stripping, Study Mode autosave
 * + Wi-Fi grace, Browse URL state, notification priority/bundling.
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  ARENA_MAX_QUALITY_LEVEL,
  arenaQualitySettings,
  createFpsGuard,
  effectivePixelRatio,
} from "./arenaFpsGuard";
import {
  arenaPreloadKey,
  arenaPreloadSteps,
  createArenaPreloadCache,
  createPreloadProgress,
} from "./arenaPreload";
import {
  assessSharpness,
  blurWarningsForBatch,
  dedupeDuplicateParagraphs,
  grayscaleFromRgba,
  laplacianVariance,
  orientedDimensions,
  orientationTransform,
  parseExifOrientation,
  planOrientationCorrection,
} from "./imageHardening";
import {
  autosaveKey,
  classifyStudyModeExit,
  createAutosaveStore,
  createConnectivityGrace,
  resolveRestore,
  WIFI_GRACE_MS,
  type AutosaveStorage,
} from "./studyModeAutosave";
import {
  browseUrlFor,
  parseBrowseCriteria,
  serializeBrowseCriteria,
} from "./browseUrlState";
import {
  groupNotifications,
  notificationPriority,
  sortNotifications,
  type BundlableNotification,
} from "./notificationBundling";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok ${name}`);
}

/* ---------- 1. FPS guard ---------- */
console.log("arenaFpsGuard");

/** Feed frames at a steady fps for `seconds`, returns level changes seen. */
function feed(
  guard: ReturnType<typeof createFpsGuard>,
  fps: number,
  seconds: number,
  startAt: number,
): { changes: { at: number; direction: string | null; level: number }[]; endAt: number } {
  const frameMs = 1000 / fps;
  const changes: { at: number; direction: string | null; level: number }[] = [];
  let now = startAt;
  const end = startAt + seconds * 1000;
  while (now < end) {
    now += frameMs;
    const s = guard.sample(frameMs, now);
    if (s.changed) changes.push({ at: now, direction: s.direction, level: s.level });
  }
  return { changes, endAt: now };
}

check("ladder steps down shadows -> particles -> pixelRatio -> effects", () => {
  const l = Array.from({ length: ARENA_MAX_QUALITY_LEVEL + 1 }, (_, i) =>
    arenaQualitySettings(i),
  );
  assert.equal(l[0].shadowsEnabled, true);
  assert.ok(l[1].shadowMapSize < l[0].shadowMapSize, "shadow map shrinks first");
  assert.equal(l[2].shadowsEnabled, false, "then shadows off");
  assert.ok(l[3].particleScale < 1 && l[3].pixelRatioCap === 2, "particles before pixel ratio");
  assert.ok(l[5].pixelRatioCap < 2 && l[5].effectsEnabled, "pixel ratio before effects");
  assert.equal(l[ARENA_MAX_QUALITY_LEVEL].effectsEnabled, false, "effects last");
  // Monotonic: no rung is prettier than the one above it in any dimension.
  for (let i = 1; i < l.length; i++) {
    assert.ok(l[i].particleScale <= l[i - 1].particleScale);
    assert.ok(l[i].pixelRatioCap <= l[i - 1].pixelRatioCap);
    assert.ok(l[i].shadowMapSize <= l[i - 1].shadowMapSize);
  }
  assert.equal(effectivePixelRatio(0, 3), 2);
  assert.equal(effectivePixelRatio(6, 3), 1);
  assert.equal(effectivePixelRatio(0, 1), 1);
});

check("sustained <30fps steps down one rung at a time, not instantly", () => {
  const guard = createFpsGuard();
  const first = feed(guard, 20, 1, 0);
  assert.equal(first.changes.length, 0, "1s of slow frames must not step down yet");
  const rest = feed(guard, 20, 11, first.endAt);
  assert.ok(rest.changes.length >= 3, `expected >=3 step-downs, got ${rest.changes.length}`);
  assert.ok(rest.changes.every((c) => c.direction === "down"));
  for (let i = 1; i < rest.changes.length; i++) {
    assert.equal(rest.changes[i].level, rest.changes[i - 1].level + 1, "one rung at a time");
    assert.ok(rest.changes[i].at - rest.changes[i - 1].at >= 2500, "cooldown respected");
  }
});

check("hysteresis band: 40fps holds level in both directions", () => {
  const full = createFpsGuard();
  assert.equal(feed(full, 40, 15, 0).changes.length, 0);
  assert.equal(full.level(), 0);
  const reduced = createFpsGuard({ startLevel: 4 });
  assert.equal(feed(reduced, 40, 15, 0).changes.length, 0);
  assert.equal(reduced.level(), 4, "40fps must not flap quality back up");
});

check("sustained >50fps steps back up slowly", () => {
  const guard = createFpsGuard({ startLevel: 5 });
  const { changes } = feed(guard, 60, 14, 0);
  assert.ok(changes.length >= 2, `expected >=2 step-ups, got ${changes.length}`);
  assert.ok(changes.every((c) => c.direction === "up"));
  assert.ok(guard.level() >= 1, "does not jump straight back to full");
});

check("tab-switch gap is not read as a slow device", () => {
  const guard = createFpsGuard();
  feed(guard, 60, 2, 0);
  const gap = guard.sample(5000, 7000); // hidden tab returns
  assert.equal(gap.changed, false);
  assert.equal(gap.fps, null);
  const after = feed(guard, 60, 3, 7000);
  assert.equal(after.changes.length, 0);
  assert.equal(guard.level(), 0);
});

check("floor and ceiling hold", () => {
  const bottom = createFpsGuard({ startLevel: ARENA_MAX_QUALITY_LEVEL });
  feed(bottom, 10, 10, 0);
  assert.equal(bottom.level(), ARENA_MAX_QUALITY_LEVEL);
  const top = createFpsGuard();
  feed(top, 120, 10, 0);
  assert.equal(top.level(), 0);
});

/* ---------- 1b. Preload cache + progress ---------- */
console.log("arenaPreload");

check("cache keyed by theme+mechanic, LRU eviction returns entries to dispose", () => {
  const cache = createArenaPreloadCache<string>(2);
  assert.equal(arenaPreloadKey(" Gold ", "HEIST"), "gold::heist");
  assert.deepEqual(cache.put("gold", "heist", "A"), []);
  cache.put("lava", "race", "B");
  assert.equal(cache.get("gold", "heist"), "A"); // A now most-recent
  const evicted = cache.put("space", "raid", "C");
  assert.deepEqual(evicted, ["B"], "least-recently-used evicted for disposal");
  assert.equal(cache.get("lava", "race"), undefined);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 1, evictions: 1 });
  assert.equal(cache.evict("gold", "heist"), "A");
  assert.deepEqual(cache.clear(), ["C"]);
  assert.equal(cache.size(), 0);
});

check("progress percent is real steps only; failure blocks ready", () => {
  const steps = arenaPreloadSteps("gold", "heist");
  const progress = createPreloadProgress(steps);
  assert.equal(progress.state().percent, 0);
  progress.advance("not-a-step");
  assert.equal(progress.state().done, 0, "unknown steps never count");
  progress.advance(steps[0].id);
  progress.advance(steps[0].id); // duplicate
  assert.equal(progress.state().done, 1);
  assert.equal(progress.state().percent, Math.floor(100 / steps.length));
  assert.equal(progress.state().complete, false);
  progress.fail(steps[1].id);
  for (const s of steps.slice(2)) progress.advance(s.id);
  const state = progress.state();
  assert.equal(state.complete, false, "a failed step is never 'ready'");
  assert.deepEqual(state.failed, [steps[1].id]);
  const ok = createPreloadProgress(steps);
  for (const s of steps) ok.advance(s.id);
  assert.equal(ok.state().percent, 100);
  assert.equal(ok.state().complete, true);
});

/* ---------- 2. Image hardening ---------- */
console.log("imageHardening");

/** Minimal JPEG with an EXIF APP1 segment carrying `orientation`. */
function jpegWithExif(orientation: number, littleEndian: boolean): Uint8Array {
  const tiff: number[] = [];
  const u16 = (v: number) =>
    littleEndian ? [v & 0xff, (v >> 8) & 0xff] : [(v >> 8) & 0xff, v & 0xff];
  const u32 = (v: number) =>
    littleEndian
      ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]
      : [(v >> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
  tiff.push(...(littleEndian ? [0x49, 0x49] : [0x4d, 0x4d]));
  tiff.push(...u16(42), ...u32(8)); // magic, IFD0 offset
  tiff.push(...u16(1)); // one entry
  tiff.push(...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0);
  tiff.push(...u32(0)); // next IFD
  const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]; // "Exif\0\0"
  const segLen = app1.length + 2;
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe1, (segLen >> 8) & 0xff, segLen & 0xff,
    ...app1,
    0xff, 0xd9,
  ]);
}

check("EXIF orientation parses in both byte orders; junk reads as null", () => {
  assert.equal(parseExifOrientation(jpegWithExif(6, true)), 6);
  assert.equal(parseExifOrientation(jpegWithExif(8, false)), 8);
  assert.equal(parseExifOrientation(jpegWithExif(1, true)), 1);
  assert.equal(parseExifOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null, "PNG");
  assert.equal(parseExifOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), null, "no EXIF");
  assert.equal(parseExifOrientation(jpegWithExif(6, true).slice(0, 10)), null, "truncated");
  assert.equal(parseExifOrientation(new Uint8Array()), null);
});

check("orientation transforms + no-double-rotate plan", () => {
  assert.deepEqual(orientationTransform(6), {
    orientation: 6, rotateDeg: 90, flipX: false, flipY: false, swapsDimensions: true,
  });
  assert.equal(orientationTransform(3).rotateDeg, 180);
  assert.equal(orientationTransform(2).flipX, true);
  assert.equal(orientationTransform(null).orientation, 1);
  assert.deepEqual(orientedDimensions(4000, 3000, 6), { width: 3000, height: 4000 });
  assert.deepEqual(orientedDimensions(4000, 3000, 1), { width: 4000, height: 3000 });

  const manual = planOrientationCorrection({
    orientation: 6, storedWidth: 4000, storedHeight: 3000,
    decodedWidth: 4000, decodedHeight: 3000, decoderAppliedExif: false,
  });
  assert.equal(manual.apply, true);
  assert.equal(manual.outputWidth, 3000);

  const browserDidIt = planOrientationCorrection({
    orientation: 6, storedWidth: 4000, storedHeight: 3000, decoderAppliedExif: true,
  });
  assert.equal(browserDidIt.apply, false, "never rotate an already-oriented photo");
  assert.equal(browserDidIt.reason, "decoder-already-oriented");

  const dimsProveIt = planOrientationCorrection({
    orientation: 6, storedWidth: 4000, storedHeight: 3000,
    decodedWidth: 3000, decodedHeight: 4000,
  });
  assert.equal(dimsProveIt.apply, false);
  assert.equal(dimsProveIt.reason, "dimensions-already-oriented");

  assert.equal(
    planOrientationCorrection({ orientation: null, storedWidth: 10, storedHeight: 10 }).apply,
    false,
  );
});

function checkerboard(size: number, cell: number): Uint8ClampedArray {
  const gray = new Uint8ClampedArray(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      gray[y * size + x] = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? 255 : 0;
  return gray;
}

function boxBlur(gray: Uint8ClampedArray, size: number, passes: number): Uint8ClampedArray {
  let current = gray;
  for (let p = 0; p < passes; p++) {
    const next = new Uint8ClampedArray(current.length);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        let sum = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx >= 0 && xx < size && yy >= 0 && yy < size) {
              sum += current[yy * size + xx]; n++;
            }
          }
        next[y * size + x] = sum / n;
      }
    current = next;
  }
  return current;
}

check("blur: sharp checkerboard passes, blurred/uniform warn by name", () => {
  const size = 64;
  const sharp = checkerboard(size, 2);
  const sharpVar = laplacianVariance(sharp, size, size);
  assert.ok(sharpVar > 1000, `checkerboard variance ${sharpVar}`);
  assert.equal(assessSharpness({ name: "notes.jpg", gray: sharp, width: size, height: size }).warn, false);

  const blurred = boxBlur(checkerboard(size, 2), size, 6);
  const blurredVar = laplacianVariance(blurred, size, size);
  assert.ok(blurredVar < sharpVar / 20, `blur must crush variance (${blurredVar} vs ${sharpVar})`);
  const verdict = assessSharpness({ name: "page2.jpg", gray: blurred, width: size, height: size });
  assert.equal(verdict.warn, true);
  assert.ok(verdict.message?.includes('"page2.jpg"'), "warning names the file");
  assert.ok(/retake/i.test(verdict.message ?? "") && /use it anyway/i.test(verdict.message ?? ""));

  const uniform = new Uint8ClampedArray(size * size).fill(200);
  assert.equal(laplacianVariance(uniform, size, size), 0);
  assert.equal(assessSharpness({ name: "blank.jpg", gray: uniform, width: size, height: size }).warn, true);

  const tiny = assessSharpness({ name: "tiny.jpg", gray: new Uint8ClampedArray(16), width: 4, height: 4 });
  assert.equal(tiny.warn, false, "too small to judge never warns");

  const warnings = blurWarningsForBatch([
    { name: "good.jpg", gray: sharp, width: size, height: size },
    { name: "bad.jpg", gray: blurred, width: size, height: size },
  ]);
  assert.deepEqual(warnings.map((w) => w.name), ["bad.jpg"]);

  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]);
  const gray = grayscaleFromRgba(rgba, 2, 1);
  assert.ok(gray[0] > gray[1], "red luma > blue luma");
});

check("duplicate paragraphs stripped, first + citation kept, shorts kept", () => {
  const para =
    "Photosynthesis converts light energy into chemical energy stored in glucose molecules inside chloroplasts.";
  const text = [
    `[Page 1] ${para}`,
    "Mitochondria generate most of the chemical energy needed to power the cell through respiration.",
    `[Uploaded Note #2] ${para.toUpperCase()}`, // same page, photographed twice
    "Key terms",
    "Key terms",
  ].join("\n\n");
  const result = dedupeDuplicateParagraphs(text);
  assert.equal(result.removedCount, 1);
  assert.ok(result.text.includes("[Page 1]"), "first citation kept");
  assert.ok(!result.text.includes("[Uploaded Note #2]"));
  assert.equal(result.text.match(/Key terms/g)?.length, 2, "short headings repeat legitimately");
  assert.deepEqual(result.keptCitations, ["[Page 1]"]);
  assert.equal(dedupeDuplicateParagraphs("").removedCount, 0);
});

/* ---------- 3. Autosave + Wi-Fi grace ---------- */
console.log("studyModeAutosave");

function mapStorage(): AutosaveStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

check("debounced save coalesces keystrokes; restore round-trips; clear on submit", () => {
  const storage = mapStorage();
  let clock = 1000;
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  const store = createAutosaveStore(storage, {
    debounceMs: 400,
    now: () => clock,
    setTimer: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => void ((h as { cleared: boolean }).cleared = true),
  });
  store.scheduleSave({ assignmentId: "a1", studentId: "s1", answers: { q1: "H" } });
  store.scheduleSave({ assignmentId: "a1", studentId: "s1", answers: { q1: "He" } });
  store.scheduleSave({ assignmentId: "a1", studentId: "s1", answers: { q1: "Hel" } });
  assert.equal(store.pending(), true);
  assert.equal(storage.map.size, 0, "nothing written before debounce fires");
  clock = 1500;
  timers.filter((t) => !t.cleared).forEach((t) => t.fn());
  assert.equal(store.pending(), false);
  const restored = store.restore("a1", "s1");
  assert.deepEqual(restored?.answers, { q1: "Hel" }, "only the latest keystrokes saved");
  assert.equal(restored?.savedAt, 1500);
  assert.equal(store.restore("a1", "someone-else"), null, "per-student isolation");
  assert.equal(store.restore("other", "s1"), null, "per-assignment isolation");

  // Crash-restore: a brand-new store over the same storage sees the draft.
  const afterCrash = createAutosaveStore(storage);
  assert.deepEqual(afterCrash.restore("a1", "s1")?.answers, { q1: "Hel" });

  // Corrupt record reads as no draft, never throws.
  storage.map.set(autosaveKey("a2", "s1"), "{not json");
  assert.equal(store.restore("a2", "s1"), null);

  store.scheduleSave({ assignmentId: "a1", studentId: "s1", answers: { q1: "Hello" } });
  store.clearOnSubmit("a1", "s1");
  assert.equal(store.restore("a1", "s1"), null, "submitted draft cannot resurrect");
  assert.equal(store.pending(), false);
  store.flush(); // must not rewrite the cleared draft
  assert.equal(store.restore("a1", "s1"), null);
});

check("restore conflict rule: submitted > newer > server-on-tie", () => {
  const local = { v: 1 as const, assignmentId: "a", studentId: "s", answers: { q: "local" }, savedAt: 2000 };
  assert.equal(
    resolveRestore({ local, server: { answers: { q: "server" }, updatedAt: 1000, submitted: true } }).reason,
    "server-submitted",
  );
  assert.equal(
    resolveRestore({ local, server: { answers: { q: "server" }, updatedAt: 1000, submitted: true } }).discardLocal,
    true,
  );
  assert.equal(resolveRestore({ local, server: null }).source, "local");
  assert.equal(resolveRestore({ local: null, server: null }).source, "none");
  assert.equal(
    resolveRestore({ local, server: { answers: { q: "s" }, updatedAt: 1000 } }).source,
    "local",
    "local draft newer than server copy wins (crash case)",
  );
  const tie = resolveRestore({ local, server: { answers: { q: "s" }, updatedAt: 2000 } });
  assert.equal(tie.source, "server");
  assert.equal(tie.discardLocal, true);
});

check("Wi-Fi grace: 5s buffer, never a tab-exit; tab-exit is instant", () => {
  assert.equal(classifyStudyModeExit("visibility-hidden").kind, "tab-exit");
  assert.equal(classifyStudyModeExit("visibility-hidden").immediate, true);
  assert.equal(classifyStudyModeExit("offline").kind, "connectivity");
  assert.equal(classifyStudyModeExit("offline").immediate, false);

  const grace = createConnectivityGrace();
  assert.equal(grace.onOffline(0), "grace-started");
  assert.equal(grace.tick(3000), "none");
  assert.equal(grace.graceRemainingMs(3000), WIFI_GRACE_MS - 3000);
  assert.equal(grace.onOnline(3000), "reconnected-within-grace");
  assert.equal(grace.state(), "online");

  const dropped = createConnectivityGrace();
  dropped.onOffline(0);
  assert.equal(dropped.tick(WIFI_GRACE_MS - 1), "none");
  assert.equal(dropped.tick(WIFI_GRACE_MS), "disconnect-confirmed");
  assert.equal(dropped.tick(WIFI_GRACE_MS + 5000), "none", "confirmed once only");
  assert.equal(dropped.onOnline(20000), "reconnected-after-disconnect");
});

/* ---------- 4. Browse URL state ---------- */
console.log("browseUrlState");

check("round-trip, defaults omitted, bare URL for no criteria", () => {
  const criteria = {
    q: "cell biology & plants",
    subject: "Science",
    grade: "8",
    type: "guide",
    duration: "10-20",
    minQuestions: 20,
    verifiedOnly: true,
    sort: "rated",
  };
  const qs = serializeBrowseCriteria(criteria);
  assert.deepEqual(parseBrowseCriteria(qs), criteria);
  assert.deepEqual(parseBrowseCriteria(`?${qs}`), criteria);
  assert.deepEqual(parseBrowseCriteria(`https://example.test/browse?${qs}`), criteria);

  assert.equal(serializeBrowseCriteria({}), "");
  assert.equal(
    serializeBrowseCriteria({ sort: "popular", verifiedOnly: false, minQuestions: 0, vault: "public" }),
    "",
    "defaults stay out of the URL",
  );
  assert.equal(browseUrlFor({}), "/browse");
  assert.equal(browseUrlFor({ q: "fractions" }), "/browse?q=fractions");
});

check("bad params ignored, never thrown on", () => {
  const parsed = parseBrowseCriteria(
    "?q=ok&minQuestions=banana&type=hologram&verifiedOnly=maybe&sort=sideways&evil=1&grade=",
  );
  assert.deepEqual(parsed, { q: "ok" });
  assert.deepEqual(parseBrowseCriteria("?minQuestions=-50"), { minQuestions: 0 }, "clamped");
  assert.deepEqual(parseBrowseCriteria("?minQuestions=99999"), { minQuestions: 500 }, "clamped");
  assert.deepEqual(parseBrowseCriteria("?q=first&q=second"), { q: "first" });
  assert.deepEqual(parseBrowseCriteria(""), {});
  assert.deepEqual(parseBrowseCriteria("?%%%"), {});
  const withList = parseBrowseCriteria("?tags=a,b,a,c", {
    schema: { tags: { type: "list", values: ["a", "b"] } },
  });
  assert.deepEqual(withList, { tags: ["a", "b"] }, "list deduped + allowlisted");
});

/* ---------- 5. Notification bundling ---------- */
console.log("notificationBundling");

const NOW = 1_700_000_000_000;
const n = (partial: Partial<BundlableNotification> & { id: string }): BundlableNotification => ({
  kind: "info",
  title: partial.id,
  createdAt: NOW,
  ...partial,
});

check("priority: Pact first, then urgent/due-soon, then due, then rest", () => {
  assert.equal(notificationPriority(n({ id: "1", kind: "study-pact-request" }), NOW), 0);
  assert.equal(notificationPriority(n({ id: "2", kind: "info", urgent: true }), NOW), 1);
  assert.equal(
    notificationPriority(n({ id: "3", kind: "assignment-due", dueAt: NOW + 3600_000 }), NOW),
    1,
    "due within a day is urgent",
  );
  assert.equal(
    notificationPriority(n({ id: "4", kind: "assignment-due", dueAt: NOW + 5 * 86400_000 }), NOW),
    2,
  );
  assert.equal(notificationPriority(n({ id: "5", kind: "friend-request" }), NOW), 3);

  const sorted = sortNotifications(
    [
      n({ id: "friend", kind: "friend-request", createdAt: NOW }),
      n({ id: "pact", kind: "study-pact-request", createdAt: NOW - 86400_000 }),
      n({ id: "due", kind: "assignment-due", dueAt: NOW + 3600_000 }),
    ],
    NOW,
  );
  assert.deepEqual(sorted.map((s) => s.id), ["pact", "due", "friend"], "old Pact still beats new noise");
});

check("same-kind bundles expand; urgency inside a bundle surfaces; dup ids dropped", () => {
  const list = [
    n({ id: "f1", kind: "friend-request", createdAt: NOW - 3000 }),
    n({ id: "f2", kind: "friend-request", createdAt: NOW - 2000 }),
    n({ id: "f3", kind: "friend-request", createdAt: NOW - 1000 }),
    n({ id: "f3", kind: "friend-request", createdAt: NOW - 1000 }), // double delivery
    n({ id: "p1", kind: "study-pact-goal", createdAt: NOW - 9000 }),
    n({ id: "d1", kind: "assignment-due", dueAt: NOW + 7200_000, createdAt: NOW - 5000 }),
    n({ id: "d2", kind: "assignment-due", dueAt: NOW + 6 * 86400_000, createdAt: NOW - 4000 }),
  ];
  const { groups, overflowCount, totalCount } = groupNotifications(list, { nowMs: NOW });
  assert.equal(totalCount, 6, "duplicate id counted once");
  assert.equal(overflowCount, 0);
  assert.equal(groups[0].kind, "study-pact-goal", "Pact group first");
  assert.equal(groups[0].expandable, false, "singleton stays single");
  const dueGroup = groups.find((g) => g.kind === "assignment-due");
  assert.equal(dueGroup?.count, 2);
  assert.equal(dueGroup?.expandable, true);
  assert.equal(dueGroup?.priority, 1, "urgent member lifts the whole bundle");
  const friendGroup = groups.find((g) => g.kind === "friend-request");
  assert.equal(friendGroup?.count, 3);
  assert.equal(friendGroup?.latest.id, "f3", "collapsed summary is the newest");
  assert.ok(
    groups.indexOf(dueGroup!) < groups.indexOf(friendGroup!),
    "urgent bundle above social bundle",
  );

  const capped = groupNotifications(list, { nowMs: NOW, limit: 1 });
  assert.equal(capped.groups.length, 1);
  assert.equal(capped.overflowCount, 5, "overflow reported, not silently dropped");
});

/* ---------- 6. Error boundary + online hook (source contract) ---------- */
console.log("sectionErrorBoundary/useOnlineStatus");

check("boundary isolates crashes with retry; hook cleans up listeners", () => {
  const boundary = readFileSync("components/SectionErrorBoundary.tsx", "utf8");
  assert.ok(boundary.includes("getDerivedStateFromError"));
  assert.ok(boundary.includes("componentDidCatch"));
  assert.ok(/retry/i.test(boundary));
  assert.ok(boundary.includes("Battle Arena") && boundary.includes("Music Studio"),
    "wiring contract documented for Arena/Browse/Music");
  const hook = readFileSync("components/useOnlineStatus.ts", "utf8");
  assert.ok(hook.includes('addEventListener("online"'));
  assert.ok(hook.includes('removeEventListener("offline"'), "listeners cleaned up");
});

console.log(`\nw43-job-t: ${passed} checks passed`);
