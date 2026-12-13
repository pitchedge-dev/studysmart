import assert from "node:assert";import {readFileSync} from "fs";
for(const f of ["components/ExplainerPlayer.tsx","components/GuideSlots.tsx","components/NewsHub.tsx","components/Wave51Extras.tsx"])assert.ok(!readFileSync(f,"utf8").includes("speechSynthesis"),f+" must not use robotic voice");
assert.ok(readFileSync("app/api/tts/route.ts","utf8").includes("gemini-2.5-flash-preview-tts"));
assert.ok(readFileSync("components/MotionPlayer.tsx","utf8").includes("requestAnimationFrame"));
console.log("natural voice/motion pass");
