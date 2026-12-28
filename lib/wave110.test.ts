import assert from "node:assert";
import { readFileSync } from "node:fs";
import { conceptForTopic } from "./autoImage";
import { summarizeAiHealth } from "./helpCenter";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// Density cover maps to the Density article, not probability density.
assert.equal(conceptForTopic("Density"), "Buoyancy");
assert.equal(conceptForTopic("Density and buoyancy"), "Buoyancy");
const cover = read("app/api/cover-image/route.ts");
assert(cover.includes("Exact article first"), "cover exact-first");

// Help dot/label same source: all up -> up state (emerald dot in UI).
assert.equal(summarizeAiHealth({ services: [{ status: "up" }] }).state, "up");
assert(read("components/HelpCenter.tsx").includes("bg-emerald-500"));

// Duel answers report coins (Wave 115: MemorizeDuel removed from Arena).
assert(read("components/MemorizeTool.tsx").includes("onAnswer?.(correct)"));
assert(!read("app/page.tsx").includes("MemorizeDuel"));

// Music profile local key scoped per user.
const store = read("lib/musicProfileStore.ts");
assert(store.includes("musicProfileLocalKey"));
assert(read("components/MusicStudio.tsx").includes("loadMusicProfileLocal(userId)"));

// SiteHeader nav matches main 6 destinations (Me, not My Pet/My Plan).
const header = read("components/SiteHeader.tsx");
assert(header.includes('{ label: "Me"'));
assert(!header.includes('{ label: "My Pet", href'));
assert(!header.includes('{ label: "My Plan", href'));

// Pet egg icon only pre-hatch.
assert(read("components/PetSection.tsx").includes('stage === "pet" ? <PetMark'));
assert(read("components/MascotWidget.tsx").includes("egg?.hatched"));

// Sticky sub-nav scroll margin + heading word spacing.
const css = read("app/globals.css");
assert(css.includes("scroll-padding-top:15rem"));
assert(css.includes("word-spacing:.04em"));
assert(!css.includes("@import url('https://fonts.googleapis.com"));

// Praise explains featured subset; walkthrough poster; invite defer.
assert(read("components/PraiseForStudySMART.tsx").includes("with comments"));
assert(read("app/schools-partner/page.tsx").includes('poster="/walkthrough-poster.jpg"'));
assert(read("components/InviteFriendPopup.tsx").includes("ambushing them mid-nav"));

console.log("wave110 tests pass");
