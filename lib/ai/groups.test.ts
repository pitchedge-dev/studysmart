/**
 * Tests for the 24-services → 8-section-groups mapping and the
 * per-group aggregation (lib/ai/groups.ts, Wave 24 Job B).
 * Run: npx tsx lib/ai/groups.test.ts
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import { AI_SERVICES } from "./services";
import {
  SECTION_GROUPS,
  groupForService,
  serviceGroupId,
  summarizeGroups,
  validateGroupMapping,
} from "./groups";
import type { ServiceCheckResult } from "./healthCheck";
import type { GateResult } from "./gates";

function fakeResult(
  serviceId: string,
  serviceName: string,
  gates: GateResult[]
): ServiceCheckResult {
  return {
    serviceId,
    serviceName,
    groupId: serviceGroupId(serviceId) ?? "safety-filter",
    gates,
    readyToPublish: gates
      .filter((g) => g.status !== "not_applicable")
      .every((g) => g.status === "pass"),
    alerts: [],
    checkedAt: "2026-12-09T00:00:00.000Z",
  };
}

function gate(
  id: GateResult["gate"],
  status: GateResult["status"]
): GateResult {
  return {
    gate: id,
    status,
    score: status,
    measured: null,
    detail: `${id} ${status}`,
  };
}

function main() {
  // --- Exactly 8 groups. ---
  assert.equal(SECTION_GROUPS.length, 8);
  assert.deepEqual(
    SECTION_GROUPS.map((g) => g.id),
    [
      "study-guide",
      "homework-hints",
      "essay-grader",
      "arena",
      "music-studio",
      "video-explainer",
      "teacher-assignment",
      "safety-filter",
    ]
  );

  // --- The mapping is valid: every registry service in exactly
  // one group, no unknown ids. ---
  assert.deepEqual(validateGroupMapping(), []);

  // --- All 24 services are covered, each exactly once. ---
  const mapped = SECTION_GROUPS.flatMap((g) => g.serviceIds);
  assert.equal(mapped.length, AI_SERVICES.length);
  assert.equal(mapped.length, 24);
  assert.equal(new Set(mapped).size, 24);
  for (const service of AI_SERVICES) {
    assert.ok(mapped.includes(service.id), `${service.id} is unmapped`);
    assert.ok(groupForService(service.id) !== null);
  }

  // --- Group sizes match the documented mapping. ---
  const sizes = new Map(SECTION_GROUPS.map((g) => [g.id, g.serviceIds.length]));
  assert.equal(sizes.get("study-guide"), 6);
  assert.equal(sizes.get("homework-hints"), 5);
  assert.equal(sizes.get("essay-grader"), 3);
  assert.equal(sizes.get("arena"), 4);
  assert.equal(sizes.get("music-studio"), 2);
  assert.equal(sizes.get("video-explainer"), 2);
  assert.equal(sizes.get("teacher-assignment"), 1);
  assert.equal(sizes.get("safety-filter"), 1);

  // --- Spot checks on the mapping. ---
  assert.equal(serviceGroupId("guide-generation"), "study-guide");
  assert.equal(serviceGroupId("tutor-chat"), "homework-hints");
  assert.equal(serviceGroupId("check-lines"), "homework-hints");
  assert.equal(serviceGroupId("feedback"), "essay-grader");
  assert.equal(serviceGroupId("arena-generation"), "arena");
  assert.equal(serviceGroupId("music"), "music-studio");
  assert.equal(serviceGroupId("video-explainer"), "video-explainer");
  assert.equal(serviceGroupId("teacher-material"), "teacher-assignment");
  assert.equal(serviceGroupId("default"), "safety-filter");
  assert.equal(serviceGroupId("no-such-service"), null);
  assert.equal(groupForService("no-such-service"), null);

  // --- Aggregation: a group is green on a gate only when EVERY
  // member service is green on it. ---
  const allPass: GateResult[] = [
    gate("speed", "pass"),
    gate("accuracy", "pass"),
    gate("anti-cheat", "not_applicable"),
    gate("question-count", "pass"),
    gate("load-5000", "pass"),
  ];
  const oneFail: GateResult[] = [
    gate("speed", "fail"),
    gate("accuracy", "pass"),
    gate("anti-cheat", "not_applicable"),
    gate("question-count", "pass"),
    gate("load-5000", "pending"),
  ];
  const summaries = summarizeGroups([
    fakeResult("guide-generation", "Guide AI", allPass),
    fakeResult("builder-bot", "Builder Bot AI", oneFail),
  ]);
  assert.equal(summaries.length, 8);
  const studyGuide = summaries.find((s) => s.groupId === "study-guide")!;
  assert.equal(studyGuide.totalServices, 6);
  assert.equal(studyGuide.readyCount, 1);
  const speed = studyGuide.gates.find((g) => g.gate === "speed")!;
  assert.equal(speed.status, "fail");
  assert.equal(speed.measured?.passed, 1);
  assert.equal(speed.measured?.failed, 1);
  assert.ok(speed.detail.includes("Builder Bot AI"));
  const accuracy = studyGuide.gates.find((g) => g.gate === "accuracy")!;
  assert.equal(accuracy.status, "pass");
  const antiCheat = studyGuide.gates.find((g) => g.gate === "anti-cheat")!;
  assert.equal(antiCheat.status, "not_applicable");
  const load = studyGuide.gates.find((g) => g.gate === "load-5000")!;
  assert.equal(load.status, "pending");

  // --- A group with no results yet reports pending, never a pass. ---
  const empty = summarizeGroups([]);
  for (const group of empty) {
    assert.equal(group.readyCount, 0);
    for (const g of group.gates) {
      assert.equal(g.status, "pending");
      assert.equal(g.score, "not run");
    }
  }

  // --- A fully green group aggregates to pass on every applicable gate. ---
  const green = summarizeGroups([
    fakeResult("music", "Music AI", [
      gate("speed", "pass"),
      gate("accuracy", "pass"),
      gate("anti-cheat", "not_applicable"),
      gate("question-count", "not_applicable"),
      gate("load-5000", "pending"),
    ]),
    fakeResult("transcribe", "Transcribe AI", [
      gate("speed", "pass"),
      gate("accuracy", "pass"),
      gate("anti-cheat", "not_applicable"),
      gate("question-count", "not_applicable"),
      gate("load-5000", "pending"),
    ]),
  ]);
  const musicStudio = green.find((s) => s.groupId === "music-studio")!;
  assert.equal(musicStudio.readyCount, 0); // load gate pending keeps the lock shut
  assert.equal(
    musicStudio.gates.find((g) => g.gate === "speed")!.status,
    "pass"
  );
  assert.equal(
    musicStudio.gates.find((g) => g.gate === "accuracy")!.status,
    "pass"
  );

  console.log("groups.test.ts: all assertions passed");
}

main();
