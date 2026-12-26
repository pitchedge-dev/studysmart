import type { SubjectTag, ItemKind } from "./subjectClassifier";
const PALETTES: Record<string,[string,string,string]> = {
 "Science":["#022c22","#059669","#6ee7b7"], "Math":["#1e1b4b","#4f46e5","#a5b4fc"],
 "History & Social Studies":["#451a03","#b45309","#fcd34d"], "English & Literature":["#2a0a12","#881337","#fda4af"],
 "Foreign Languages":["#082f49","#0284c7","#7dd3fc"], "Computer Science":["#111827","#0f766e","#5eead4"],
 "Music & Arts":["#3b0764","#9333ea","#e9d5ff"], "Test Prep / SSAT":["#172554","#2563eb","#93c5fd"],
};
const esc=(s:string)=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
function hash(s:string){let h=0;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;return h;}

/** Centered, recognizable scene for well-known topics — the instant
 *  fallback while the AI image queues (free tier: 1 gen/45s/network),
 *  so a thumbnail is always relevant, never a generic blob. */
function topicScene(title:string,mid:string,light:string):string|null{
  const t=title.toLowerCase();
  if(/photosynthesis|plant|leaf|leaves/.test(t))return `<circle cx="880" cy="170" r="80" fill="#fde68a"/><g fill="${light}"><path d="M520 620 C420 420 480 260 700 180 C720 420 660 580 520 620Z"/><path d="M700 620 C640 460 700 320 880 260 C880 470 820 600 700 620Z" opacity=".75"/></g><path d="M540 600 C580 460 620 330 690 200" stroke="${mid}" stroke-width="10" fill="none"/>`;
  if(/water cycle|evaporation|rain|river|ocean/.test(t))return `<g fill="#e0f2fe"><ellipse cx="560" cy="240" rx="190" ry="95"/><ellipse cx="720" cy="210" rx="150" ry="85"/></g><g stroke="${light}" stroke-width="12" stroke-linecap="round">${[460,560,660,760].map(x=>`<line x1="${x}" y1="370" x2="${x-35}" y2="470"/>`).join("")}</g><path d="M240 620 Q440 540 640 620 T1040 620 L1040 720 L240 720Z" fill="${mid}" opacity=".8"/>`;
  if(/volcano|earthquake/.test(t))return `<polygon points="340,660 640,240 940,660" fill="${mid}"/><polygon points="560,360 640,240 720,360 670,400 640,350 610,400" fill="#f97316"/><path d="M640 400 C600 500 700 560 660 660" stroke="#ef4444" stroke-width="26" fill="none" stroke-linecap="round"/><circle cx="640" cy="180" r="55" fill="#e5e7eb" opacity=".85"/>`;
  if(/cell|dna|gene|mitosis/.test(t))return `<circle cx="640" cy="360" r="230" fill="${light}" opacity=".35"/><circle cx="640" cy="360" r="225" fill="none" stroke="${light}" stroke-width="10"/><circle cx="640" cy="360" r="95" fill="${mid}"/><g fill="#fff">${[[500,250],[780,260],[520,480],[770,470]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="26" opacity=".8"/>`).join("")}</g>`;
  if(/solar|planet|space|moon|astronomy|star/.test(t))return `<circle cx="640" cy="360" r="95" fill="#fde68a"/><ellipse cx="640" cy="360" rx="330" ry="120" fill="none" stroke="${light}" stroke-width="8" opacity=".7"/><circle cx="950" cy="300" r="52" fill="${light}"/><circle cx="360" cy="440" r="36" fill="${mid}"/><g fill="#fff">${[[300,150],[980,140],[1080,520],[220,560]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="8"/>`).join("")}</g>`;
  if(/fraction|decimal|percent|pie/.test(t))return `<circle cx="640" cy="360" r="220" fill="${light}" opacity=".45"/><path d="M640 360 L640 140 A220 220 0 0 1 830 470Z" fill="${mid}"/><path d="M640 360 L830 470 A220 220 0 0 1 450 470Z" fill="#fff" opacity=".75"/><path d="M640 360 L450 470 A220 220 0 0 1 640 140Z" fill="${light}"/>`;
  if(/quadratic|parabola|algebra|equation|geometry|triangle|angle|graph/.test(t))return `<g stroke="${light}" opacity=".3">${Array.from({length:9},(_,i)=>`<line x1="${240+i*100}" y1="80" x2="${240+i*100}" y2="640"/>`).join("")}${Array.from({length:6},(_,i)=>`<line x1="240" y1="${80+i*112}" x2="1040" y2="${80+i*112}"/>`).join("")}</g><path d="M300 600 Q640 40 980 600" fill="none" stroke="#fff" stroke-width="16" stroke-linecap="round"/><polygon points="820,600 980,600 980,440" fill="none" stroke="${light}" stroke-width="10"/>`;
  if(/heart|brain|human body|anatomy/.test(t))return `<path d="M640 620 C420 470 380 300 500 210 C590 145 640 220 640 260 C640 220 690 145 780 210 C900 300 860 470 640 620Z" fill="#f43f5e"/><path d="M470 380 L580 380 L620 300 L680 460 L720 380 L820 380" stroke="#fff" stroke-width="12" fill="none" stroke-linejoin="round"/>`;
  if(/chemistry|atom|molecule|periodic|acid/.test(t))return `<circle cx="640" cy="360" r="60" fill="${light}"/><g fill="none" stroke="#fff" stroke-width="8" opacity=".8"><ellipse cx="640" cy="360" rx="260" ry="105"/><ellipse cx="640" cy="360" rx="260" ry="105" transform="rotate(60 640 360)"/><ellipse cx="640" cy="360" rx="260" ry="105" transform="rotate(120 640 360)"/></g>`;
  if(/music|piano|guitar|instrument/.test(t))return `<g fill="#fff"><circle cx="520" cy="540" r="55"/><circle cx="800" cy="480" r="55"/><rect x="565" y="220" width="18" height="320"/><rect x="845" y="160" width="18" height="320"/><polygon points="565,220 863,160 863,260 565,320" fill="${light}"/></g>`;
  if(/map|geography|continent|globe|world/.test(t))return `<circle cx="640" cy="360" r="235" fill="${mid}"/><g fill="${light}"><path d="M470 260 Q580 180 660 260 Q600 360 500 340 Q440 320 470 260Z"/><path d="M700 420 Q800 380 840 470 Q780 560 700 520 Q660 470 700 420Z"/></g><ellipse cx="640" cy="360" rx="235" ry="90" fill="none" stroke="#fff" stroke-width="6" opacity=".6"/>`;
  if(/code|coding|computer|programming|circuit/.test(t))return `<rect x="380" y="170" width="520" height="340" rx="24" fill="#0f172a" stroke="${light}" stroke-width="8"/><g stroke-width="16" stroke-linecap="round"><line x1="450" y1="260" x2="640" y2="260" stroke="${light}"/><line x1="490" y1="340" x2="760" y2="340" stroke="#fff"/><line x1="450" y1="420" x2="580" y2="420" stroke="${mid}"/></g><rect x="560" y="540" width="160" height="26" fill="${light}"/>`;
  return null;
}
/** Programmatic 16:9 SVG cover (1280x720 viewBox), deterministic per topic. Returns data URL for cover_image_url caching. */
export function generateItemCover(opts:{title:string;subject:SubjectTag;subtopic?:string;kind?:ItemKind;realm?:string}): string {
  const [dark,mid,light]=PALETTES[opts.subject]??PALETTES.Science;
  const h=hash(opts.title+opts.subject); const title=esc(opts.title.slice(0,64));
  const words=title.split(" "); const lines:string[]=[]; let cur="";
  for(const w of words){ if((cur+" "+w).trim().length>26){lines.push(cur.trim());cur=w;}else cur+=" "+w; } if(cur.trim())lines.push(cur.trim());
  let art=(opts.kind==="arena"||opts.realm)?"":(topicScene(opts.title,mid,light)??"");
  if(art){/* topic scene wins */} else 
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
  // Wave 58: designed-cover fallback. At 96x64 the old 30px label +
  // 46px title were unreadable mush; now the motif dominates, the
  // subject is a bold chip, and the title is large editorial type
  // over a bottom scrim — legible as a thumbnail, professional full-size.
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${dark}"/><stop offset="1" stop-color="${mid}"/></linearGradient><radialGradient id="r" cx="0.78" cy="0.22" r="0.85"><stop offset="0" stop-color="${light}" stop-opacity="0.38"/><stop offset="1" stop-color="${light}" stop-opacity="0"/></radialGradient><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0.45" stop-color="#000000" stop-opacity="0"/><stop offset="1" stop-color="#000000" stop-opacity="0.55"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/><rect width="1280" height="720" fill="url(#r)"/>${art}<rect width="1280" height="720" fill="url(#s)"/><rect x="56" y="48" rx="26" width="${Math.min(620,90+(opts.subtopic||opts.subject).length*24)}" height="54" fill="#000000" fill-opacity="0.38"/><text x="84" y="86" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="bold" letter-spacing="3" fill="${light}">${esc((opts.subtopic||opts.subject).toUpperCase())}</text>${lines.slice(0,2).map((l,i)=>`<text x="60" y="${612+i*72}" font-family="Arial,Helvetica,sans-serif" font-size="66" font-weight="bold" fill="#ffffff">${l}</text>`).join("")}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
