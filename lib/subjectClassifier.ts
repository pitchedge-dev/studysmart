/** Auto-Subject Classifier: fast rules first, AI fallback via /api/classify-subject only when confidence low. */
export const SUBJECT_TAGS = ["Math","Science","History & Social Studies","English & Literature","Foreign Languages","Computer Science","Music & Arts","Test Prep / SSAT"] as const;
export type SubjectTag = typeof SUBJECT_TAGS[number];
export type ItemKind = "guide"|"worksheet"|"arena"|"graph"|"homework"|"music"|"flashcards"|"other";
export type Classification = { subject_tag: SubjectTag; subtopic: string; badge: string; confidence: number; source: "rules"|"ai"|"kind"|"override" };
const RULES: {subject:SubjectTag; sub:string; words:string[]}[] = [
 {subject:"Test Prep / SSAT",sub:"SSAT Prep",words:["ssat","sat prep","act prep","isee","test prep","vocabulary list"]},
 {subject:"Computer Science",sub:"Programming",words:["python","javascript","code","coding","algorithm","programming","html","java ","binary","computer science","loop","variable in code"]},
 {subject:"Music & Arts",sub:"Music Theory",words:["music","piano","violin","guitar","chord","scale","melody","rhythm","orchestra","art history","painting","drawing"]},
 {subject:"Foreign Languages",sub:"Language Practice",words:["spanish","french","latin","german","mandarin","chinese","conjugation","vocabulario","bonjour","hola"]},
 {subject:"Math",sub:"Algebra",words:["algebra","quadratic","equation","polynomial","factoring","slope","linear function"]},
 {subject:"Math",sub:"Geometry",words:["geometry","triangle","circle theorem","pythagorean","angle","polygon","trigonometry","sine","cosine"]},
 {subject:"Math",sub:"Calculus & Graphs",words:["calculus","derivative","integral","parabola","graph of","desmos","function f(x)","x^2","y ="]},
 {subject:"Math",sub:"Arithmetic & Fractions",words:["fraction","multiplication","division","percent","ratio","probability","statistics","mean median"]},
 {subject:"Science",sub:"Biology",words:["biology","cell","mitosis","meiosis","dna","photosynthesis","ecosystem","organism","genetics","evolution","plant","animal"]},
 {subject:"Science",sub:"Chemistry",words:["chemistry","atom","molecule","periodic","chemical reaction","acid","base","electron","compound"]},
 {subject:"Science",sub:"Physics & Space",words:["physics","force","velocity","gravity","energy","planet","solar system","astronomy","telescope","orbit","newton"]},
 {subject:"Science",sub:"Earth Science",words:["geology","volcano","earthquake","climate","weather","rock cycle","ocean","plate tectonics"]},
 {subject:"History & Social Studies",sub:"World History",words:["history","ancient","roman","greek","egypt","medieval","renaissance","empire","civilization"]},
 {subject:"History & Social Studies",sub:"Civics & US History",words:["constitution","civil war","revolution","government","civics","president","democracy","world war","colonial"]},
 {subject:"English & Literature",sub:"Literature",words:["shakespeare","novel","poem","poetry","literature","essay","thesis","grammar","reading comprehension","character analysis","metaphor"]},
];
export function autoClassifySubject(input:{title?:string;text?:string;kind?:ItemKind;realm?:string}): Classification {
  const hay = ` ${(input.title??"")} ${(input.text??"").slice(0,4000)} `.toLowerCase();
  let best:{r:typeof RULES[number];score:number}|null=null;
  for(const r of RULES){ let s=0; for(const w of r.words){ if(hay.includes(w)) s+= w.length>6?2:1; } if(!best||s>best.score) best={r,score:s}; }
  if(best && best.score>=2){
    const short = best.r.subject.split(" &")[0].replace("History","History");
    return {subject_tag:best.r.subject, subtopic:best.r.sub, badge:`${short} • ${best.r.sub}`, confidence:Math.min(0.98,0.55+best.score*0.08), source:"rules"};
  }
  if(input.kind==="music") return {subject_tag:"Music & Arts",subtopic:"Music Studio",badge:"Music & Arts • Music Studio",confidence:0.9,source:"kind"};
  if(input.kind==="graph") return {subject_tag:"Math",subtopic:"Graphing",badge:"Math • Graphing",confidence:0.9,source:"kind"};
  // low confidence: caller may call AI fallback; default Science only as provisional with low conf flagged
  return {subject_tag:"Science",subtopic:"General",badge:"Science • General",confidence:0.3,source:"rules"};
}
export async function classifyWithAiFallback(input:{title?:string;text?:string;kind?:ItemKind}): Promise<Classification> {
  const local = autoClassifySubject(input);
  if(local.confidence>=0.6 || typeof fetch==="undefined") return local;
  try{
    const res = await fetch("/api/classify-subject",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
    if(!res.ok) return local;
    const j = await res.json();
    if(SUBJECT_TAGS.includes(j.subject_tag)) return {subject_tag:j.subject_tag,subtopic:String(j.subtopic||"General").slice(0,60),badge:`${String(j.subject_tag).split(" &")[0]} • ${String(j.subtopic||"General").slice(0,60)}`,confidence:0.85,source:"ai"};
  }catch{}
  return local;
}
export const BINDER_TABS = ["All","Science","Math","History","English","Languages","Music & Arts","Test Prep"] as const;
export function binderTabFor(tag:SubjectTag): string {
  return tag.startsWith("History")?"History":tag.startsWith("English")?"English":tag.startsWith("Foreign")?"Languages":tag.startsWith("Test")?"Test Prep":tag==="Computer Science"?"Math":tag;
}
