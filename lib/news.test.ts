import assert from "node:assert";
import { SEED_STORIES,isK12Safe,parseRss,articleFor,quizFor,spotLieFor } from "./news";
assert.ok(SEED_STORIES.length>=6);assert.ok(SEED_STORIES.every(s=>s.sourceUrl.startsWith("http")&&s.publishedAt));
assert.equal(isK12Safe({title:"Man killed in shooting downtown today",summary:"x".repeat(60)}),false);
assert.equal(isK12Safe({title:"Honeybee semen contains a secret weapon against a parasite",summary:"x".repeat(60)}),false);
assert.equal(isK12Safe(SEED_STORIES[0]),true);
const rss=parseRss(`<rss><channel><item><title>New telescope discovery announced by scientists</title><description>${"A detailed summary of a discovery. ".repeat(4)}</description><link>https://example.com/a</link><pubDate>Sun, 13 Dec 2026 12:00:00 GMT</pubDate><media:content url="https://example.com/i.jpg"/></item></channel></rss>`,"NASA","SPACE");
assert.equal(rss.length,1);assert.equal(rss[0].imageUrl,"https://example.com/i.jpg");
for(const s of SEED_STORIES){const w=articleFor(s,"middle").split(/\s+/).length;assert.ok(w>=350&&w<=500,`${s.slug} ${w}`);const q=quizFor(s,SEED_STORIES);assert.equal(q.length,5);assert.ok(q.every(x=>x.hints.length===3&&x.options[x.answer]));assert.equal(spotLieFor(s).length,5);}
import { cleanSummary } from "./news";
assert.equal(cleanSummary("Explanation: A nebula glows brightly tonight. Image Credit: NASA"),"A nebula glows brightly tonight.");
assert.equal(cleanSummary("Stars dance over the valley. Tomorrow's picture: Comet"),"Stars dance over the valley.");
console.log("news tests passed");
