import assert from "node:assert";import {readFileSync} from "fs";
for(const f of ["components/ExplainerPlayer.tsx","components/GuideSlots.tsx","components/NewsHub.tsx","components/Wave51Extras.tsx","components/Pronunciation.tsx","components/HomeworkSubTools.tsx","components/MotionPlayer.tsx"])assert.ok(!readFileSync(f,"utf8").includes("speechSynthesis"),f+" must not use robotic voice");
assert.ok(readFileSync("app/api/tts/route.ts","utf8").includes("gemini-2.5-flash-preview-tts"));
assert.ok(readFileSync("components/MotionPlayer.tsx","utf8").includes("requestAnimationFrame"));
console.log("natural voice/motion pass");
assert.ok(!readFileSync("components/ExplainerPlayer.tsx","utf8").includes("No voices"));
assert.ok(readFileSync("components/MotionPlayer.tsx","utf8").includes("eq-bars"));
for(const r of ["app/study-hub/page.tsx","app/parent-portal/page.tsx","app/teacher/page.tsx","app/school-admin/page.tsx","app/tech-portal/page.tsx"])readFileSync(r,"utf8");
assert.ok(readFileSync("components/FounderPreviewContext.tsx","utf8").includes("sessionStorage"));
