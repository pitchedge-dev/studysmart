import type { AgeTierId } from "./ageTier";
export type NewsCategory="SCIENCE"|"SPACE"|"TECH"|"HISTORY"|"ENVIRONMENT"|"MUSIC & ARTS";
export interface NewsStory{slug:string;title:string;category:NewsCategory;source:string;sourceUrl:string;publishedAt:string;summary:string;imageUrl?:string;imageCaption?:string;images?:{url:string;caption:string}[]}
export interface Vocab{term:string;definition:string;pronunciation:string}
export interface QuizQ{question:string;options:string[];answer:number;hints:string[];explain:string}
const BLOCK=[/\b(kill|killed|murder|shooting|shot dead|gunman|terror|bomb|war crime|massacre|rape|sexual|porn|adult|suicide|overdose|drug dealer|robbery|stabbed|hostage|election attack|partisan|democrat|republican|trump|biden|semen|sperm|ejaculat\w*|genital\w*|penis|vagina|erotic|nude|naked|poison\w*|dangerous|hazard\w*|burns|burned|corpse|fatal|died|death|injured|injuries|hospitali[sz]ed|choking|suffocat\w*|drowning|product recall|viral trend encourages|warning against attempting|imitating the videos|cancer|colonoscopy|colorectal|tumou?r|stool test|stool sample|blood pressure|hypertension|cholesterol|cardiovascular|depression)\b/i];
export function isK12Safe(s:{title:string;summary:string}){return !BLOCK.some(r=>r.test(s.title+" "+s.summary)) && s.title.length>15 && s.summary.length>40}
/** One row per story: slug format changes left old+new rows for the same
 * sourceUrl/title in daily_news_stories, and the ticker showed both. */
export function dedupeStories<T extends {slug:string;title:string;sourceUrl:string}>(stories:T[]):T[]{
 const seen=new Set<string>();const out:T[]=[];
 for(const s of stories){
  const keys=[`url:${(s.sourceUrl||"").trim().toLowerCase()}`,`title:${cleanNewsText(s.title).toLowerCase()}`,`slug:${s.slug}`];
  if(keys.some(k=>seen.has(k)))continue;
  keys.forEach(k=>seen.add(k));out.push(s);
 }
 return out;
}
const NAMED_ENTITIES:Record<string,string>={nbsp:" ",quot:'"',apos:"'",lt:"<",gt:">",rsquo:"’",lsquo:"‘",rdquo:"”",ldquo:"“",hellip:"…",mdash:"—",ndash:"–",middot:"·",bull:"•",deg:"°",copy:"©",reg:"®",trade:"™",eacute:"é",egrave:"è",agrave:"à",ccedil:"ç",ntilde:"ñ",ouml:"ö",uuml:"ü",auml:"ä",szlig:"ß",times:"×",divide:"÷",plusmn:"±",frac12:"½",sup2:"²",sup3:"³",micro:"µ",para:"¶",sect:"§",laquo:"«",raquo:"»",iexcl:"¡",iquest:"¿",cent:"¢",pound:"£",yen:"¥",euro:"€"};
/** Decode HTML entities (numeric, hex, common named, double-encoded) so
 * feed text like `NASA&#8217;s` never reaches the page, captions, or TTS. */
export function decodeHtmlEntities(s:string):string{
 let out=s||"";
 for(let pass=0;pass<2;pass++){
  const next=out
   .replace(/&#x([0-9a-f]+);?/gi,(_,h)=>{try{return String.fromCodePoint(parseInt(h,16))}catch{return _}})
   .replace(/&#(\d+);?/g,(_,d)=>{try{return String.fromCodePoint(parseInt(d,10))}catch{return _}})
   .replace(/&([a-z][a-z0-9]+);/gi,(m,name)=>NAMED_ENTITIES[name.toLowerCase()]??m)
   .replace(/&amp;/gi,"&");
  if(next===out)break;out=next;
 }
 return out;
}
export function cleanNewsText(s:string){
 // WordPress-style excerpt markers (`[&#8230;]`, `[…]`, `[...]`) are
 // feed plumbing, not content — strip them before/after decoding so
 // neither the entity nor bare brackets reach the page or captions.
 const noMarker=(s||"").replace(/\[\s*(?:&#0*8230;|&#x2026;|&hellip;|…|\.{3})\s*\]/gi,"");
 return decodeHtmlEntities(noMarker).replace(/\[\s*(?:…|\.{3})\s*\]/g,"").replace(/\s+/g," ").trim();
}
export function slugify(t:string){
 const base=cleanNewsText(t).toLowerCase().replace(/['’]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"");
 if(base.length<=80)return base;
 // Truncate at a word boundary — a mid-word cut slug can mismatch the
 // stored slug and 404 from the ticker.
 const cut=base.slice(0,80);const dash=cut.lastIndexOf("-");
 return (dash>40?cut.slice(0,dash):cut).replace(/-+$/g,"");
}
/** Exact match first, then tolerate a truncated/extended slug (ticker
 * cache from before a slug-format change) via unique prefix match. */
export function findStoryBySlug<T extends {slug:string}>(stories:T[],slug:string):T|undefined{
 const want=decodeURIComponent(slug||"").trim().toLowerCase();
 const exact=stories.find(s=>s.slug===want);if(exact)return exact;
 const prefix=stories.filter(s=>s.slug.startsWith(want)||want.startsWith(s.slug));
 return prefix.length===1?prefix[0]:undefined;
}
/** Split long narration into caption-sized scenes so Watch captions
 * never overflow the player (scene 2 was the full 600-char summary). */
export function splitCaptionScenes(text:string,maxChars=200):string[]{
 const clean=cleanNewsText(text);if(!clean)return[];
 const sentences=clean.match(/[^.!?]+[.!?]+["'”)]*\s*|[^.!?]+$/g)||[clean];
 const scenes:string[]=[];let cur="";
 for(const raw of sentences){const s=raw.trim();if(!s)continue;
  if(s.length>maxChars){
   if(cur){scenes.push(cur);cur=""}
   let rest=s;
   while(rest.length>maxChars){const cut=rest.lastIndexOf(" ",maxChars);const at=cut>60?cut:maxChars;scenes.push(rest.slice(0,at).trim());rest=rest.slice(at).trim();}
   if(rest)cur=rest;
  }else if(cur&&cur.length+1+s.length>maxChars){scenes.push(cur);cur=s}
  else cur=cur?`${cur} ${s}`:s;
 }
 if(cur)scenes.push(cur);
 return scenes;
}
const decode=(s:string)=>cleanNewsText(s.replace(/<!\[CDATA\[|\]\]>/g,"").replace(/<[^>]+>/g," "));
export function cleanSummary(s:string){return cleanNewsText(s).replace(/^\s*explanation:\s*/i,"").replace(/\s*(image credit|credit|copyright)\s*:.*$/i,"").replace(/\s*tomorrow'?s picture.*$/i,"").replace(/\s*(read more|continue reading|the post .* appeared first on).*$/i,"").replace(/\s+/g," ").trim()}
export function parseRss(xml:string,source:string,category:NewsCategory):NewsStory[]{
 const items=xml.split(/<item[\s>]/i).slice(1); const out:NewsStory[]=[];
 for(const it of items){const get=(tag:string)=>{const m=it.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`,"i"));return m?decode(m[1]):""};
  const title=get("title"),summary=get("description")||get("summary"),link=get("link"),date=get("pubDate")||get("published")||get("updated");
  const img=it.match(/<(?:media:content|media:thumbnail|enclosure)[^>]+url=["']([^"']+)["']/i)?.[1]||it.match(/<img[^>]+src=["']([^"']+)["']/i)?.[1];
  const cleaned=cleanSummary(summary);const story:NewsStory={slug:slugify(title),title,category,source,sourceUrl:link,publishedAt:date?new Date(date).toISOString():new Date().toISOString(),summary:cleaned.length>600?cleaned.slice(0,cleaned.lastIndexOf(" ",600)>400?cleaned.lastIndexOf(" ",600):600).trim():cleaned,imageUrl:img};
  if(link.startsWith("http")&&isK12Safe(story))out.push(story);}
 return out;
}
export const NEWS_FEEDS:{url:string;source:string;category:NewsCategory}[]=[
 {url:"https://www.nasa.gov/rss/dyn/breaking_news.rss",source:"NASA",category:"SPACE"},
 {url:"https://www.sciencedaily.com/rss/top/science.xml",source:"ScienceDaily",category:"SCIENCE"},
 {url:"https://www.sciencedaily.com/rss/top/environment.xml",source:"ScienceDaily",category:"ENVIRONMENT"},
 {url:"https://www.sciencedaily.com/rss/top/technology.xml",source:"ScienceDaily",category:"TECH"},
 {url:"https://www.smithsonianmag.com/rss/latest_articles/",source:"Smithsonian Magazine",category:"HISTORY"},
 {url:"https://www.smithsonianmag.com/rss/arts-culture/",source:"Smithsonian Magazine",category:"MUSIC & ARTS"},
];
export const SEED_STORIES:NewsStory[]=[
 {slug:"all-components-of-atp-found-in-asteroid-bennu-samples",title:"All components of ATP discovered in asteroid Bennu samples",category:"SPACE",source:"NASA Science",sourceUrl:"https://science.nasa.gov/svs/graphic-all-components-in-atp-discovered-in-asteroid-bennu-samples/",publishedAt:"2026-12-11T12:00:00Z",summary:"NASA's OSIRIS-REx mission delivered a sample of asteroid Bennu to Earth in September 2023. Scientists have now found organophosphorus compounds, polyphosphates, phosphoesters and triphosphate in the sample. With this discovery, all components of ATP, the molecule that powers nearly all energy-requiring cellular functions, have been found in Bennu material, supporting the idea that meteorites delivered life's building blocks to early Earth."},
 {slug:"robot-submarine-record-volcanic-discovery-mariana-trench",title:"Robot submarine makes record-breaking volcanic discovery in Earth's deepest ocean trench",category:"ENVIRONMENT",source:"ScienceDaily",sourceUrl:"https://sciencedaily.com/releases/2026/12/261208005148.htm",publishedAt:"2026-12-08T12:00:00Z",summary:"Researchers using the remotely operated vehicle Jason/Medea in the Mariana Trench found pyroclastic rocks formed during explosive volcanic eruptions at extraordinary ocean depths. The team says these are the deepest pyroclastic rocks documented anywhere in the ocean. Seven dives covered about 300 kilometers of the forearc near Challenger Deep, which reaches nearly 11,000 meters below sea level."},
 {slug:"squid-brain-growth-spurt-new-neurons",title:"A squid's brain grows explosively after hatching, with new nerve cells from another organ",category:"SCIENCE",source:"Smithsonian Magazine",sourceUrl:"https://www.smithsonianmag.com/tag/new-research/",publishedAt:"2026-12-11T12:00:00Z",summary:"Scientists have long wondered how baby cephalopods' brains grow so quickly. A new study found that in at least one squid species, new neurons form in an organ tucked behind the eyes and then travel to the brain, helping explain the explosive growth spurt after hatching."},
 {slug:"hagia-sophia-subterranean-network",title:"Archaeologists are uncovering a sprawling subterranean network beneath Hagia Sophia",category:"HISTORY",source:"Smithsonian Magazine",sourceUrl:"https://www.smithsonianmag.com/tag/discoveries/",publishedAt:"2026-12-11T12:00:00Z",summary:"Rumors of tunnels under Hagia Sophia in Turkey have circulated for centuries. Archaeologists are now uncovering a sprawling subterranean network beneath the Byzantine landmark, which dates back about 1,500 years, and some passages may be even older."},
 {slug:"motown-museum-hitsville-reopens",title:"Motown Museum's Hitsville U.S.A. reopens after meticulous preservation",category:"MUSIC & ARTS",source:"Detroit Free Press",sourceUrl:"https://www.freep.com/story/entertainment/music/brian-mccollum/2026/12/13/motown-museum-hitsville-usa-reopening-detroit/93176408007/",publishedAt:"2026-12-13T12:00:00Z",summary:"After an 11-month closure, Detroit's Motown Museum house, Hitsville U.S.A., reopens December 17 with preservation work and a reimagined visitor experience, including a new second-floor gallery exploring Detroit's role in the birth and rise of Motown. It is the most significant overhaul of the museum's guest experience since its 1985 founding."},
 {slug:"temperate-rainforests-flood-peaks",title:"Restoring temperate rainforests could slash downstream flood peaks by up to 40%",category:"ENVIRONMENT",source:"ScienceDaily",sourceUrl:"https://sciencedaily.com/news/top/",publishedAt:"2026-12-13T12:00:00Z",summary:"Research from the University of Leeds finds restoring temperate rainforests could reduce downstream flood peaks by up to 40 percent. Their lush layers of mosses, ferns and lichens act like giant natural sponges, slowing water moving through the landscape."},
 {slug:"roman-telescope-billion-pixel-carina",title:"NASA's Roman Telescope captures 2 million stars in a billion-pixel image",category:"SPACE",source:"ScienceDaily",sourceUrl:"https://sciencedaily.com/news/",publishedAt:"2026-12-12T12:00:00Z",summary:"NASA's Nancy Grace Roman Space Telescope captured a billion-pixel panorama of the Carina Nebula Complex revealing more than 2 million stars in unprecedented detail, showing how wide-field space telescopes can map huge regions of sky at once."},
];
const VOCAB:Record<string,Vocab[]>={SPACE:[{term:"asteroid",definition:"A rocky object orbiting the Sun, smaller than a planet.",pronunciation:"AS-tuh-royd"},{term:"sample",definition:"A small amount collected for scientific study.",pronunciation:"SAM-pul"},{term:"telescope",definition:"An instrument that collects light to see distant objects.",pronunciation:"TEL-uh-skohp"},{term:"orbit",definition:"The curved path an object follows around another.",pronunciation:"OR-bit"}],
SCIENCE:[{term:"neuron",definition:"A nerve cell that carries signals.",pronunciation:"NOOR-on"},{term:"evidence",definition:"Facts that support an idea.",pronunciation:"EV-ih-dens"},{term:"species",definition:"A group of living things that can reproduce together.",pronunciation:"SPEE-sheez"},{term:"research",definition:"Careful study to discover new facts.",pronunciation:"REE-surch"}],
ENVIRONMENT:[{term:"ecosystem",definition:"Living things and their environment interacting.",pronunciation:"EE-koh-sis-tem"},{term:"restore",definition:"To bring something back to a healthier state.",pronunciation:"rih-STOR"},{term:"habitat",definition:"The natural home of a plant or animal.",pronunciation:"HAB-ih-tat"},{term:"evidence",definition:"Facts that support an idea.",pronunciation:"EV-ih-dens"}],
HISTORY:[{term:"archaeologist",definition:"A scientist who studies past human life from remains.",pronunciation:"ar-kee-OL-uh-jist"},{term:"artifact",definition:"An object made by people in the past.",pronunciation:"AR-tih-fakt"},{term:"century",definition:"A period of one hundred years.",pronunciation:"SEN-chuh-ree"},{term:"landmark",definition:"A famous or important place.",pronunciation:"LAND-mark"}],
TECH:[{term:"engineer",definition:"A person who designs and builds solutions.",pronunciation:"en-juh-NEER"},{term:"prototype",definition:"An early model built to test an idea.",pronunciation:"PROH-tuh-type"},{term:"data",definition:"Facts and measurements collected for study.",pronunciation:"DAY-tuh"},{term:"system",definition:"Parts working together for a purpose.",pronunciation:"SIS-tem"}],
"MUSIC & ARTS":[{term:"preserve",definition:"To protect something so it lasts.",pronunciation:"prih-ZURV"},{term:"gallery",definition:"A room or building for displaying art or exhibits.",pronunciation:"GAL-uh-ree"},{term:"heritage",definition:"Traditions and history passed down over time.",pronunciation:"HAIR-ih-tij"},{term:"exhibit",definition:"Objects displayed for people to learn from.",pronunciation:"ig-ZIB-it"}]};
export function vocabFor(s:NewsStory){return VOCAB[s.category]||VOCAB.SCIENCE}
export function articleFor(s:NewsStory,tier:AgeTierId){
 const simple=tier==="early-elementary"||tier==="upper-elementary";
 const intro=simple?`Here is a true story from ${s.source}. ${s.summary}`:`${s.summary} The report was published by ${s.source} on ${new Date(s.publishedAt).toLocaleDateString("en-US",{month:"long",day:"numeric",year:"numeric"})}.`;
 const body=[
  `Why does this matter? Discoveries like this help scientists, historians, artists and engineers ask better questions. A single report is not the end of the story. Researchers check the evidence, compare it with earlier work, and look for what still does not fit. That careful checking is how knowledge grows: observation first, then explanation, then new tests that can support or challenge the explanation.`,
  `Think about the evidence. The headline makes a claim, but the important part is how the claim was supported. Readers should ask who did the work, what they measured or observed, how large the sample or site was, and whether other experts can repeat or inspect the result. Those questions work for space missions, ocean expeditions, museum research and laboratory science alike. They also protect readers from exaggeration, because a careful source separates what is known from what is still uncertain.`,
  `There is also a classroom connection. This story links to ${s.category.toLowerCase()} vocabulary, reading comprehension, and cause-and-effect thinking. A strong reader identifies the main idea, notices supporting details, and explains how one event led to another. A strong scientist or historian goes further and asks what evidence would change their mind. That habit is useful far beyond one headline.`,
  `What happens next will depend on follow-up work. New observations may confirm the first report, refine it, or reveal a more complicated picture. That is normal and healthy. Progress rarely arrives as one perfect answer; it arrives as better questions, better tools, and evidence that survives checking. Keep that in mind as you read the original source and complete the quiz: reward the facts that are actually supported, and stay curious about the parts that remain open.`,
 ];
 let text=[intro,...body].join("\n\n");
 // pad/truncate to 350-500 words with honest reader guidance
 const extra=` A useful final step is to summarize the story in one sentence, name two supporting details, and write one question you still have. That turns current events into active learning instead of passive scrolling, and it prepares you for discussion with classmates, teachers and family members at home or in class today.`;
 while(text.split(/\s+/).length<360)text+=extra;
 const words=text.split(/\s+/); if(words.length>495)text=words.slice(0,495).join(" ")+".";
 return text;
}
export function quizFor(s:NewsStory,others:NewsStory[]=[]):QuizQ[]{
 const wrong=others.filter(o=>o.slug!==s.slug).map(o=>o.title).slice(0,3);
 while(wrong.length<3)wrong.push(["A weather forecast for tomorrow","A sports score from last night","A recipe for a school lunch"][wrong.length]);
 const mk=(question:string,correct:string,distractors:string[],explain:string):QuizQ=>{const options=[correct,...distractors].slice(0,4);const answer=(s.slug.length+question.length)%options.length;const [c]=options.splice(0,1);options.splice(answer,0,c);return{question,options,answer,explain,hints:["Re-read the headline and first paragraph.","Look for the source and category clues.","Eliminate choices the article never mentions."]}};
 return[
  mk("What is the main idea of this story?",s.title,wrong,"The headline states the central claim supported by the article."),
  mk("Which source published this report?",s.source,["A social media rumor","An unnamed advertisement","A fictional storybook"],`The story is attributed to ${s.source}.`),
  mk("Which category best fits this story?",s.category,["SPORTS SCORES","WEATHER ONLY","FICTION"],`It is filed under ${s.category}.`),
  mk("What should a careful reader check next?", "The evidence and whether follow-up work confirms it",["Only the headline font","Whether it is trending","The number of emojis"],"Evidence and confirmation separate reporting from hype."),
  mk("Why do scientists and historians repeat or inspect results?","To confirm, refine, or challenge the first explanation",["To make headlines longer","To avoid asking questions","Because first reports are always final"],"Checking is how knowledge becomes reliable."),
 ];
}
export function spotLieFor(s:NewsStory){return[
 {text:s.title,truth:true},{text:`This story was reported by ${s.source}.`,truth:true},
 {text:`This story is mainly about ${s.category==="SPACE"?"cooking recipes":"professional sports scores"}.`,truth:false},
 {text:"Careful readers should check the evidence behind a headline.",truth:true},
 {text:"A single headline means no follow-up research is ever needed.",truth:false},
]}
