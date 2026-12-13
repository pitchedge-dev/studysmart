import assert from "node:assert";import {ogImageUrl,socialMetadata,trophyEligible,TOUR_STEPS} from "./og";
assert.ok(ogImageUrl("Cells & DNA").startsWith("/api/og?"));const m=socialMetadata({title:"T",description:"D",url:"/x"});assert.equal((m.twitter as any).card,"summary_large_image");assert.ok((m.openGraph as any).images[0].url.includes("/api/og"));
assert.ok(trophyEligible.finalTest(85)&&!trophyEligible.finalTest(84));assert.ok(trophyEligible.music(90)&&!trophyEligible.music(null));assert.ok(trophyEligible.infinite(100,100));
for(const r of ["student","teacher","parent"] as const)assert.equal(TOUR_STEPS[r].length,3);console.log("og/trophy/tour pass");
