import type { SubjectTag, ItemKind } from "./subjectClassifier";
const PALETTES: Record<string,[string,string,string]> = {
 "Science":["#022c22","#059669","#6ee7b7"], "Math":["#1e1b4b","#4f46e5","#a5b4fc"],
 "History & Social Studies":["#451a03","#b45309","#fcd34d"], "English & Literature":["#2a0a12","#881337","#fda4af"],
 "Foreign Languages":["#082f49","#0284c7","#7dd3fc"], "Computer Science":["#111827","#0f766e","#5eead4"],
 "Music & Arts":["#3b0764","#9333ea","#e9d5ff"], "Test Prep / SSAT":["#172554","#2563eb","#93c5fd"],
};
const esc=(s:string)=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
function hash(s:string){let h=0;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;return h;}
/** Programmatic 16:9 SVG cover (1280x720 viewBox), deterministic per topic. Returns data URL for cover_image_url caching. */
export function generateItemCover(opts:{title:string;subject:SubjectTag;subtopic?:string;kind?:ItemKind;realm?:string}): string {
  const [dark,mid,light]=PALETTES[opts.subject]??PALETTES.Science;
  const h=hash(opts.title+opts.subject); const title=esc(opts.title.slice(0,64));
  const words=title.split(" "); const lines:string[]=[]; let cur="";
  for(const w of words){ if((cur+" "+w).trim().length>26){lines.push(cur.trim());cur=w;}else cur+=" "+w; } if(cur.trim())lines.push(cur.trim());
  let art="";
  if(opts.kind==="arena"||opts.realm){
    const realm=esc(opts.realm||"Battle Arena");
    art=`<polygon points="0,720 320,300 520,720" fill="${mid}" opacity=".55"/><polygon points="380,720 760,220 1040,720" fill="${light}" opacity=".35"/><polygon points="820,720 1080,360 1280,720" fill="${mid}" opacity=".7"/><circle cx="${980+(h%120)}" cy="150" r="70" fill="${light}" opacity=".8"/><text x="64" y="120" font-family="Arial" font-size="34" font-weight="bold" fill="${light}">⚔ ${realm.toUpperCase()}</text>`;
  } else if(opts.subject==="Math"||opts.kind==="graph"){
    art=`<g stroke="${light}" opacity=".25">${Array.from({length:13},(_,i)=>`<line x1="${i*110}" y1="0" x2="${i*110}" y2="720"/>`).join("")}${Array.from({length:8},(_,i)=>`<line x1="0" y1="${i*110}" x2="1280" y2="${i*110}"/>`).join("")}</g><path d="M80 620 Q 640 ${60+(h%160)} 1200 620" fill="none" stroke="${light}" stroke-width="14" stroke-linecap="round"/><circle cx="640" cy="${300+(h%80)}" r="16" fill="#fff"/>`;
  } else if(opts.subject==="Science"){
    art=Array.from({length:7},(_,i)=>{const x=760+((h>>i)%420),y=90+((h>>(i+3))%480),r=26+((h>>i)%54);return `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${light}" stroke-width="6" opacity=".65"/><circle cx="${x}" cy="${y}" r="8" fill="${light}"/>`;}).join("")+`<path d="M700 620 C900 420 980 520 1240 220" stroke="${light}" stroke-width="8" fill="none" opacity=".6"/>`;
  } else if(opts.subject.startsWith("History")){
    art=`<g fill="${light}" opacity=".5"><rect x="760" y="330" width="70" height="300"/><rect x="860" y="250" width="70" height="380"/><rect x="960" y="380" width="70" height="250"/><polygon points="730,330 795,250 860,330"/><polygon points="830,250 895,160 960,250"/></g><line x1="80" y1="640" x2="1200" y2="640" stroke="${light}" stroke-width="6" opacity=".7"/>${[0,1,2,3].map(i=>`<circle cx="${220+i*280}" cy="640" r="14" fill="${light}"/>`).join("")}`;
  } else if(opts.subject.startsWith("English")){
    art=`<path d="M820 180 C940 120 1060 140 1160 200 L1160 560 C1060 500 940 480 820 540 Z" fill="${light}" opacity=".35"/><path d="M820 180 L820 540" stroke="${light}" stroke-width="8"/>${[0,1,2,3,4].map(i=>`<line x1="870" y1="${260+i*52}" x2="1110" y2="${240+i*52}" stroke="#fff" stroke-width="7" opacity=".55"/>`).join("")}`;
  } else if(opts.subject==="Music & Arts"){
    art=[0,1,2,3,4].map(i=>`<line x1="680" y1="${220+i*44}" x2="1220" y2="${220+i*44}" stroke="${light}" stroke-width="5" opacity=".6"/>`).join("")+[0,1,2,3].map(i=>`<circle cx="${780+i*120}" cy="${360-((h>>i)%120)}" r="26" fill="${light}"/><rect x="${800+i*120}" y="${240-((h>>i)%120)}" width="8" height="120" fill="${light}"/>`).join("");
  } else {
    art=`<circle cx="1020" cy="300" r="190" fill="${light}" opacity=".25"/><circle cx="1020" cy="300" r="120" fill="${light}" opacity=".3"/>`;
  }
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${dark}"/><stop offset="1" stop-color="${mid}"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/>${art}<text x="64" y="560" font-family="Arial" font-size="30" font-weight="bold" fill="${light}">${esc((opts.subtopic||opts.subject).toUpperCase())}</text>${lines.slice(0,2).map((l,i)=>`<text x="64" y="${618+i*52}" font-family="Arial" font-size="46" font-weight="bold" fill="#ffffff">${l}</text>`).join("")}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
