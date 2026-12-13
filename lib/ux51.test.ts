import assert from "node:assert";
import { tabTitle, friendlyError } from "./ux51";
assert.match(tabTitle({ pomodoro: "24:59" }), /24:59/);
assert.match(tabTitle({ studyMode: true }), /Study Mode/);
assert.match(tabTitle({ callParent: true, studyMode: true }), /Call Parent/);
assert.match(tabTitle({}), /StudySMART/);
assert.doesNotMatch(friendlyError(new Error("fetch failed 500 stack")), /500|stack/);
console.log("ux51 ok");
