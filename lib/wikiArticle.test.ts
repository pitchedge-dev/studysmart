/**
 * Logic tests for the Wikipedia article resolver (lib/wikiArticle.ts):
 * article-URL building, search-API URL, and response parsing —
 * including the no-result and malformed cases that must yield null,
 * never an invented link.
 *
 * Run: npx tsc lib/wikiArticle.test.ts --outDir /tmp/wikiarticle-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/wikiarticle-test/wikiArticle.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.
 *  The live Wikipedia fetch itself is NOT tested here — the route
 *  only ever links what the API returned, and parseWikiSearchResponse
 *  pins that rule.)
 */
import assert from "node:assert";
import {
  parseWikiSearchResponse,
  wikipediaArticleUrl,
  wikipediaSearchApiUrl,
} from "./wikiArticle";

// --- article URL --------------------------------------------------------
assert.equal(
  wikipediaArticleUrl("Photosynthesis"),
  "https://en.wikipedia.org/wiki/Photosynthesis"
);
assert.equal(
  wikipediaArticleUrl("French Revolution"),
  "https://en.wikipedia.org/wiki/French_Revolution",
  "spaces become underscores, like Wikipedia's own URLs"
);
assert.equal(
  wikipediaArticleUrl("  Mitosis  "),
  "https://en.wikipedia.org/wiki/Mitosis",
  "surrounding whitespace is trimmed"
);
assert.equal(
  wikipediaArticleUrl("C++"),
  "https://en.wikipedia.org/wiki/C%2B%2B",
  "special characters are encoded, never raw in the URL"
);

// --- search API URL ------------------------------------------------------
const apiUrl = new URL(wikipediaSearchApiUrl("Photosynthesis"));
assert.equal(apiUrl.origin + apiUrl.pathname, "https://en.wikipedia.org/w/api.php");
assert.equal(apiUrl.searchParams.get("action"), "query");
assert.equal(apiUrl.searchParams.get("list"), "search");
assert.equal(apiUrl.searchParams.get("srsearch"), "Photosynthesis");
assert.equal(apiUrl.searchParams.get("srlimit"), "1");
assert.equal(apiUrl.searchParams.get("format"), "json");

// --- parse: happy path ---------------------------------------------------
const hit = parseWikiSearchResponse({
  query: {
    search: [
      { title: "Photosynthesis", snippet: "Photosynthesis is…" },
    ],
  },
});
assert.deepEqual(hit, {
  title: "Photosynthesis",
  url: "https://en.wikipedia.org/wiki/Photosynthesis",
});

// The returned title — not the query — decides the URL.
const renamed = parseWikiSearchResponse({
  query: { search: [{ title: "Cellular respiration" }] },
});
assert.equal(
  renamed?.url,
  "https://en.wikipedia.org/wiki/Cellular_respiration"
);

// --- parse: no article → null, never an invented link -------------------
assert.equal(parseWikiSearchResponse({ query: { search: [] } }), null);
assert.equal(
  parseWikiSearchResponse({ query: { search: [{ title: "   " }] } }),
  null,
  "blank title is no article"
);
assert.equal(
  parseWikiSearchResponse({ query: { search: [{ snippet: "no title" }] } }),
  null
);
assert.equal(parseWikiSearchResponse({ query: {} }), null);
assert.equal(parseWikiSearchResponse({}), null);
assert.equal(parseWikiSearchResponse(null), null);
assert.equal(parseWikiSearchResponse("garbage"), null);
assert.equal(parseWikiSearchResponse(undefined), null);

console.log("wikiArticle.test.ts: all assertions passed");
