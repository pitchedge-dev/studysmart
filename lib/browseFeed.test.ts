/** Wave 78 browse feed logic. Run: npx tsx lib/browseFeed.test.ts */
import assert from "node:assert";
import {
  authorFirstName,
  feedPage,
  formatBrowseCount,
  forYouScore,
  isUuid,
  isValidViewerKey,
  localDayIso,
  toggleLikeState,
  viewDedupeKey,
} from "./browseFeed";
import { applyBrowseCriteria, DEFAULT_BROWSE_CRITERIA, type BrowseItemMeta } from "./browseSearch";

// Counts formatting
assert.equal(formatBrowseCount(0), "0");
assert.equal(formatBrowseCount(7), "7");
assert.equal(formatBrowseCount(999), "999");
assert.equal(formatBrowseCount(1200), "1.2k");
assert.equal(formatBrowseCount(1000), "1k");
assert.equal(formatBrowseCount(34_500), "34k");
assert.equal(formatBrowseCount(1_100_000), "1.1M");
assert.equal(formatBrowseCount(-5), "0");

// Author first name only
assert.equal(authorFirstName("Maya Chen"), "Maya");
assert.equal(authorFirstName("  Sam  "), "Sam");
assert.equal(authorFirstName("kid@example.com"), null);
assert.equal(authorFirstName(""), null);
assert.equal(authorFirstName(null), null);

// Like toggle
assert.deepEqual(toggleLikeState(false, 3), { liked: true, count: 4 });
assert.deepEqual(toggleLikeState(true, 3), { liked: false, count: 2 });
assert.deepEqual(toggleLikeState(true, 0), { liked: false, count: 0 });

// View dedupe
assert.equal(viewDedupeKey("g1", "2026-12-26"), "studysmart-browse-viewed:g1:2026-12-26");
assert.equal(localDayIso(new Date(2026, 11, 5)), "2026-12-05");
assert.equal(isValidViewerKey("anon-abc12345"), true);
assert.equal(isValidViewerKey("x"), false);
assert.equal(isValidViewerKey("has space in it ok?"), false);
assert.equal(isUuid("123e4567-e89b-12d3-a456-426614174000"), true);
assert.equal(isUuid("not-a-uuid"), false);

// For You: likes > views, subject boost, recency decay, null counts = 0
const now = Date.UTC(2026, 11, 26);
const base = { likes: 0, views: 0, publishedMs: now, subjectMatch: false, nowMs: now };
assert.ok(forYouScore({ ...base, likes: 2 }) > forYouScore({ ...base, views: 50 }));
assert.ok(forYouScore({ ...base, subjectMatch: true }) > forYouScore(base));
assert.ok(forYouScore(base) > forYouScore({ ...base, publishedMs: now - 90 * 86_400_000 }));
assert.equal(forYouScore({ ...base, likes: null, views: null }), forYouScore(base));

// Pagination
const items = Array.from({ length: 30 }, (_, i) => i);
assert.equal(feedPage(items, 1).shown.length, 12);
assert.equal(feedPage(items, 1).hasMore, true);
assert.equal(feedPage(items, 3).shown.length, 30);
assert.equal(feedPage(items, 3).hasMore, false);
assert.equal(feedPage([], 1).hasMore, false);

// Sorts: most liked / most viewed via applyBrowseCriteria
function meta(id: string, likes: number | null, views: number | null, ms: number): { meta: BrowseItemMeta } {
  return {
    meta: {
      id, title: id, subject: null, subjectLabel: null, level: null, levelLabel: null,
      contentType: "guide", questionCount: 10, cardCount: 0, durationMinutes: null,
      durationLabel: null, favoriteCount: null, likeCount: likes, viewCount: views,
      creator: null, searchText: id, publishedMs: ms,
    },
  };
}
const pool = [meta("a", 1, 100, 300), meta("b", 9, 2, 200), meta("c", null, null, 400)];
assert.deepEqual(
  applyBrowseCriteria(pool, { ...DEFAULT_BROWSE_CRITERIA, sort: "liked" }).map((i) => i.meta.id),
  ["b", "a", "c"]
);
assert.deepEqual(
  applyBrowseCriteria(pool, { ...DEFAULT_BROWSE_CRITERIA, sort: "viewed" }).map((i) => i.meta.id),
  ["a", "b", "c"]
);
// Tab filter: games only
const game = meta("g", 0, 0, 100); game.meta.contentType = "game";
assert.deepEqual(
  applyBrowseCriteria([...pool, game], { ...DEFAULT_BROWSE_CRITERIA, contentType: "game" }).map((i) => i.meta.id),
  ["g"]
);

console.log("browseFeed.test.ts PASS");
