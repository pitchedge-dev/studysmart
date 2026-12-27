import { NEWS_FEEDS, SEED_STORIES, parseRss, isK12Safe, cleanNewsText, findStoryBySlug, dedupeStories, type NewsStory, articleFor, quizFor, vocabFor } from "./news";
import { getSupabaseServiceRole, getSupabase } from "./supabase";
export async function fetchLiveStories(fresh=false):Promise<NewsStory[]>{
 const all:NewsStory[]=[];
 // Ingest must bypass the Next data cache: with revalidate, the first run
 // after a gap serves the stale cached feed (stale-while-revalidate) and
 // re-stores yesterday's stories (Dec 27: ticker stuck on Dec 23-24).
 for(const f of NEWS_FEEDS){try{const r=await fetch(f.url,{headers:{"user-agent":"StudySMART educational news"},signal:AbortSignal.timeout(8000),...(fresh?{cache:"no-store" as const}:{next:{revalidate:3600}})});if(!r.ok)continue;all.push(...parseRss(await r.text(),f.source,f.category));}catch{}}
 const dedup=dedupeStories(all);
 // one per category first, then fill to 8, newest first
 dedup.sort((a,b)=>+new Date(b.publishedAt)-+new Date(a.publishedAt));
 const picked:NewsStory[]=[];for(const s of dedup)if(!picked.some(p=>p.category===s.category))picked.push(s);
 for(const s of dedup)if(picked.length<8&&!picked.includes(s))picked.push(s);
 return picked.slice(0,8);
}
// Decode entities on read too: rows stored before the decoder handled
// numeric entities (e.g. NASA&#8217;s) must display clean everywhere.
function rowToStory(r:any):NewsStory{
 return {slug:r.slug,title:cleanNewsText(r.title),category:r.category,source:r.source,sourceUrl:r.source_url,publishedAt:r.published_at,summary:cleanNewsText(r.summary),imageUrl:r.image_url||undefined,
  images:Array.isArray(r.images)?r.images.map((im:any)=>({...im,caption:im?.caption?cleanNewsText(im.caption):im?.caption})):undefined};
}
export async function getStories():Promise<NewsStory[]>{
 const db=getSupabaseServiceRole()||getSupabase();
 if(db){try{const {data}=await db.from("daily_news_stories").select("*").order("published_at",{ascending:false}).limit(30);
  // Re-apply the safety filter on read so a story stored before a blocklist
  // update can never reach the ticker.
  const safe=(data||[]).filter((r:any)=>isK12Safe({title:cleanNewsText(r.title),summary:cleanNewsText(r.summary)}));
  const unique=dedupeStories(safe.map(rowToStory)).slice(0,8);
  if(unique.length>=6)return unique;}catch{}}
 const live=await fetchLiveStories();
 return live.length>=6?live:SEED_STORIES;
}
/** Resolve one story by slug beyond today's top 8: a ticker headline
 * clicked after rotation (or with a truncated cached slug) must not 404. */
export async function getStoryBySlug(slug:string):Promise<{story?:NewsStory;stories:NewsStory[]}>{
 const stories=await getStories();
 const inList=findStoryBySlug(stories,slug);
 if(inList)return{story:inList,stories};
 const db=getSupabaseServiceRole()||getSupabase();
 if(db){try{
  const {data}=await db.from("daily_news_stories").select("*").eq("slug",slug).maybeSingle();
  if(data&&isK12Safe({title:cleanNewsText(data.title),summary:cleanNewsText(data.summary)}))return{story:rowToStory(data),stories};
  // Truncated-slug fallback: unique stored slug sharing the prefix.
  const {data:rows}=await db.from("daily_news_stories").select("*").like("slug",`${slug.replace(/[%_]/g,"")}%`).limit(2);
  const safe=(rows||[]).filter((r:any)=>isK12Safe({title:cleanNewsText(r.title),summary:cleanNewsText(r.summary)}));
  if(safe.length===1)return{story:rowToStory(safe[0]),stories};
 }catch{}}
 return{stories};
}
export async function ingestStories(){
 const stories=await fetchLiveStories(true);const use=stories.length>=6?stories:SEED_STORIES;
 const db=getSupabaseServiceRole();let stored=0;
 if(db){for(const s of use){const kit={article:articleFor(s,"middle"),quiz:quizFor(s,use),vocab:vocabFor(s),images:s.imageUrl?[{url:s.imageUrl,caption:s.title}]:[]};
  const {error}=await db.from("daily_news_stories").upsert({slug:s.slug,title:s.title,category:s.category,source:s.source,source_url:s.sourceUrl,published_at:s.publishedAt,summary:s.summary,image_url:s.imageUrl||null,images:kit.images,kit,ingested_at:new Date().toISOString()},{onConflict:"slug"});
  if(!error)stored++;}}
 return{count:use.length,stored,live:stories.length>=6,stories:use};
}
