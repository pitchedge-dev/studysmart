import assert from "node:assert";
import { readFileSync } from "node:fs";
import { INTENSITY_PROMPT } from "./intensity";
for (const s of ["1.2x","above-test","edge cases","Above-Test Hard Example","open-ended","True/False questions are banned","70%","scenario","Hint Ladder","first principles","no easy"]) assert.ok(INTENSITY_PROMPT.toLowerCase().includes(s.toLowerCase()), s);
const ws = readFileSync("components/PracticeWorksheet.tsx","utf8");
assert.ok(!/Foundational|Grade Level|aria-label="Difficulty"|aria-label="Format"/.test(ws), "no easy/difficulty/format options");
for (const f of ["app/api/generate/route.ts","app/api/enrich/route.ts","app/api/guide-extra/route.ts","lib/questionTopUp.ts","app/api/brain-dump-grade/route.ts"]) {
  assert.ok(readFileSync(f,"utf8").includes("INTENSITY"), f+" wired");
}
console.log("intensity ok");
