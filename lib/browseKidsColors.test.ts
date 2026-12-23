import assert from "node:assert";
import { applyBrowseCriteria, browseMetaOf, DEFAULT_BROWSE_CRITERIA } from "./browseSearch";
import { STYLES, isStyleId } from "./style";
const row = (id: string, topic: string) => ({ id, user_id: "u", topic, guide: { guideTitle: topic, topicType: "math" }, kind: "guide" as const, author_name: "A", created_at: "2026-12-01" });
const items = [row("1", "Zebra math"), row("2", "Algebra basics")].map((r) => ({ row: r, meta: browseMetaOf(r as any) }));
const sorted = applyBrowseCriteria(items, { ...DEFAULT_BROWSE_CRITERIA, sort: "title" });
assert.equal(sorted[0].meta.title, "Algebra basics");
assert.ok(isStyleId("kids"));
assert.ok(STYLES.some((s) => s.id === "kids" && /Kids/.test(s.name)));
// subject_tag (0081) drives subject chips even when course/topicType absent
const tagged = browseMetaOf({ ...row("3", "Cells"), guide: {}, subject_tag: "Science" } as any);
assert.equal(tagged.subject, "science");
const taggedMath = browseMetaOf({ ...row("4", "Graphs"), guide: {}, subject_tag: "Math" } as any);
assert.equal(taggedMath.subject, "math");
console.log("browseKidsColors PASS");
