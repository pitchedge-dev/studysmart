import assert from "node:assert";
import { browseSlug, idFromBrowseSlug, jsonLdGraph, SAME_AS, SITE_TITLE, PUBLIC_PATHS, PRIVATE_PATHS, DIRECTORY_KIT } from "./seo";
assert.equal(SITE_TITLE, "StudySMART — All-in-One AI Study Platform, 3D Battle Arena & Music Studio");
const g = JSON.parse(JSON.stringify(jsonLdGraph()));
assert.deepEqual(g["@graph"].map((n: any) => n["@type"]), ["Organization", "WebSite", "SoftwareApplication", "FAQPage"]);
assert.equal(g["@graph"][0].founder.name, "Aarav Khanna");
assert.ok(g["@graph"][1].potentialAction.target.urlTemplate.includes("{search_term_string}"));
assert.ok(SAME_AS.every((u) => /youtube|instagram/.test(u)), "sameAs only real channels");
const id = "123e4567-e89b-12d3-a456-426614174000";
assert.equal(browseSlug("AP Biology: Cellular Respiration Study Guide", id),
  `ap-biology-cellular-respiration-study-guide--${id}`);
assert.equal(idFromBrowseSlug(browseSlug("Cells", id)), id);
assert.equal(idFromBrowseSlug("no-id-here"), null);
assert.ok(PUBLIC_PATHS.includes("/about") && PRIVATE_PATHS.includes("/admin/"));
assert.equal(DIRECTORY_KIT.length, 6);
console.log("seo.test ok");
