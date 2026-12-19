import { NEWS_FEEDS, SEED_STORIES, parseRss, isK12Safe, type NewsStory, articleFor, quizFor, vocabFor } from "./news";
import { getSupabaseServiceRole, getSupabase } from "./supabase";
export async function fetchLiveStories():Promise<NewsStory[]>{
 const all:NewsStory[]=[];
 for(const f of NEWS_FEEDS){try{const r=await fetch(f.url,{headers:{"user-agent":"StudySMART educational news"},signal:AbortSignal.timeout(8000),next:{revalidate:3600}});if(!r.ok)continue;all.push(...parseRss(await r.text(),f.source,f.category));}catch{}}
 const seen=new Set<string>();const dedup=all.filter(s=>!seen.has(s.slug)&&seen.add(s.slug));
 // one per category first, then fill to 8, newest first
 dedup.sort((a,b)=>+new Date(b.publishedAt)-+new Date(a.publishedAt));
 const picked:NewsStory[]=[];for(const s of dedup)if(!picked.some(p=>p.category===s.category))picked.push(s);
 for(const s of dedup)if(picked.length<8&&!picked.includes(s))picked.push(s);
 return picked.slice(0,8);
}
export async function getStories():Promise<NewsStory[]>{
 const db=getSupabaseServiceRole()||getSupabase();
 if(db){try{const {data}=await db.from("daily_news_stories").select("*").order("published_at",{ascending:false}).limit(30);
  // Re-apply the safety filter on read so a story stored before a blocklist
  // update can never reach the ticker.
  const safe=(data||[]).filter((r:any)=>isK12Safe({title:r.title,summary:r.summary})).slice(0,8);
  if(safe.length>=6)return safe.map((r:any)=>({slug:r.slug,title:r.title,category:r.category,source:r.source,sourceUrl:r.source_url,publishedAt:r.published_at,summary:r.summary,imageUrl:r.image_url||undefined,images:r.images||undefined}));}catch{}}
 const live=await fetchLiveStories();
 return live.length>=6?live:SEED_STORIES;
}
export async function ingestStories(){
 const stories=await fetchLiveStories();const use=stories.length>=6?stories:SEED_STORIES;
 const db=getSupabaseServiceRole();let stored=0;
 if(db){for(const s of use){const kit={article:articleFor(s,"middle"),quiz:quizFor(s,use),vocab:vocabFor(s),images:s.imageUrl?[{url:s.imageUrl,caption:s.title}]:[]};
  const {error}=await db.from("daily_news_stories").upsert({slug:s.slug,title:s.title,category:s.category,source:s.source,source_url:s.sourceUrl,published_at:s.publishedAt,summary:s.summary,image_url:s.imageUrl||null,images:kit.images,kit,ingested_at:new Date().toISOString()},{onConflict:"slug"});
  if(!error)stored++;}}
 return{count:use.length,stored,live:stories.length>=6,stories:use};
}
