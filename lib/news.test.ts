import assert from "node:assert";
import { SEED_STORIES,isK12Safe,parseRss,articleFor,quizFor,spotLieFor,decodeHtmlEntities,cleanNewsText,slugify,findStoryBySlug,splitCaptionScenes,cleanSummary,dedupeStories } from "./news";
assert.ok(SEED_STORIES.length>=6);assert.ok(SEED_STORIES.every(s=>s.sourceUrl.startsWith("http")&&s.publishedAt));
assert.equal(isK12Safe({title:"Man killed in shooting downtown today",summary:"x".repeat(60)}),false);
assert.equal(isK12Safe({title:"Honeybee semen contains a secret weapon against a parasite",summary:"x".repeat(60)}),false);
assert.equal(isK12Safe(SEED_STORIES[0]),true);
const rss=parseRss(`<rss><channel><item><title>New telescope discovery announced by scientists</title><description>${"A detailed summary of a discovery. ".repeat(4)}</description><link>https://example.com/a</link><pubDate>Sun, 13 Dec 2026 12:00:00 GMT</pubDate><media:content url="https://example.com/i.jpg"/></item></channel></rss>`,"NASA","SPACE");
assert.equal(rss.length,1);assert.equal(rss[0].imageUrl,"https://example.com/i.jpg");
for(const s of SEED_STORIES){const w=articleFor(s,"middle").split(/\s+/).length;assert.ok(w>=350&&w<=500,`${s.slug} ${w}`);const q=quizFor(s,SEED_STORIES);assert.equal(q.length,5);assert.ok(q.every(x=>x.hints.length===3&&x.options[x.answer]));assert.equal(spotLieFor(s).length,5);}
// HTML entities must never be visible (preview bug: NASA&#8217;s)
assert.equal(decodeHtmlEntities("NASA&#8217;s Artemis &#x201C;crew&#x201D; &amp; more&hellip;"),"NASA’s Artemis “crew” & more…");
assert.equal(cleanNewsText("  NASA&amp;#8217;s   mission &nbsp;update "),"NASA’s mission update");
// Bracketed excerpt markers must vanish entirely (retest: [&#8230;] remained)
assert.equal(cleanNewsText("one more [&#8230;]"),"one more");
assert.equal(cleanNewsText("one more […]"),"one more");
assert.equal(cleanNewsText("one more [...]"),"one more");
assert.equal(cleanNewsText("one more [&hellip;]"),"one more");
assert.ok(!cleanNewsText("summary text [&#8230;]").includes("8230"));
assert.ok(splitCaptionScenes("A long summary sentence for captions [&#8230;]").every(s=>!s.includes("8230")&&!s.includes("[")));
const rssEnt=parseRss(`<rss><channel><item><title>NASA&#8217;s telescope finds a brand new exoplanet world</title><description>${"A detailed summary of a discovery. ".repeat(4)}</description><link>https://example.com/b</link><pubDate>Sun, 13 Dec 2026 12:00:00 GMT</pubDate></item></channel></rss>`,"NASA","SPACE");
assert.equal(rssEnt[0].title,"NASA’s telescope finds a brand new exoplanet world");
assert.ok(!rssEnt[0].slug.includes("8217"));
// Slug truncation: word boundary, <=80, no trailing hyphen (ticker 404)
const longSlug=slugify("NASA&#8217;s extraordinarily detailed announcement about the international space station crew rotation schedule and lunar gateway module delivery timeline");
assert.ok(longSlug.length<=80&&!longSlug.endsWith("-"),longSlug);
assert.ok(!longSlug.includes("8217"));
// Ticker slug resolution tolerates truncated cached slugs, rejects ambiguity
assert.equal(findStoryBySlug([{slug:"abc-def-ghi"}], "abc-def")?.slug,"abc-def-ghi");
assert.equal(findStoryBySlug([{slug:"abc-def-ghi"},{slug:"abc-def-jkl"}], "abc-def"),undefined);
assert.equal(findStoryBySlug([{slug:"abc-def"}], "nope"),undefined);
// Caption scenes: long summary splits into bounded scenes (overflow bug)
const capScenes=splitCaptionScenes("First sentence here is fairly long and detailed. ".repeat(12));
assert.ok(capScenes.length>1&&capScenes.every(s=>s.length<=200),capScenes.map(s=>s.length).join(","));
assert.ok(splitCaptionScenes("word ".repeat(120)).every(s=>s.length<=200));
assert.equal(cleanSummary("Explanation: A nebula glows brightly tonight. Image Credit: NASA"),"A nebula glows brightly tonight.");
assert.equal(cleanSummary("Stars dance over the valley. Tomorrow's picture: Comet"),"Stars dance over the valley.");
console.log("news tests passed");

// Dec 24 filter miss: poison-control / dangerous toy trend must never pass
assert.equal(isK12Safe({title:"Squishies Are at the Top of Kids' Christmas Lists, but Poison Control Logged 21,007 Potentially Dangerous Exposures to the Toys in 2026",summary:"A viral trend encourages children to microwave the gel-filled toys, which can cause them to explode. The U.S. Consumer Product Safety Commission has issued a warning against attempting or imitating the videos after an increase in gel-related burns"}),false);
assert.ok(SEED_STORIES.every(s=>isK12Safe(s)),"seed stories must stay K12-safe");
// Dec 23/24 duplicates: same story stored under old+new truncated slugs
const dupA={slug:"squishies-are-at-the-top-of-kids-christmas-lists-but-poison-control-logged-21",title:"Same Story Title Here",sourceUrl:"https://example.com/story"};
const dupB={slug:"squishies-are-at-the-top-of-kids-christmas-lists-but-poison-control-logged-21-00",title:"Same Story Title Here",sourceUrl:"https://example.com/story"};
const other={slug:"another-story",title:"Another Story Title",sourceUrl:"https://example.com/other"};
assert.deepEqual(dedupeStories([dupA,dupB,other]).map(s=>s.slug),[dupA.slug,other.slug]);

// Dec 27: adult medical screening story must never reach the K-12 ticker
assert.equal(isK12Safe({title:"No colonoscopy needed? New stool test detects 90% of colorectal cancer cases",summary:"Scientists have discovered that subtle differences in gut bacteria can reveal the presence of colorectal cancer with remarkable accuracy using simple stool samples."}),false);
assert.ok(SEED_STORIES.every(s=>isK12Safe(s)),"seeds still safe after medical blocklist");
assert.equal(isK12Safe({title:"Hardly anyone uses this surprisingly simple way to lower blood pressure",summary:"A simple swap for regular table salt could help millions of people better control their blood pressure, despite its potential cardiovascular benefits for U.S. adults."}),false);
// Jan 2: adult mental-health medical story is not uplifting K-12 news
assert.equal(isK12Safe({title:"For the first time, scientists pinpoint two types of brain cells linked to depression",summary:"Scientists have identified two types of brain cells with altered gene activity in people with depression, revealing disruptions in systems that regulate mood, stress, and inflammation."}),false);
assert.ok(SEED_STORIES.every(s=>isK12Safe(s)),"seeds still safe after depression blocklist");
