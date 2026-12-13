"use client";
import { useEffect,useMemo,useRef,useState } from "react";
import Link from "next/link";
import { Volume2,Play,Pause,BookOpen,Video,Images,Gamepad2,HelpCircle,GraduationCap } from "lucide-react";
import { articleFor,quizFor,spotLieFor,vocabFor,type NewsStory } from "@/lib/news";
import { AGE_TIERS,type AgeTierId } from "@/lib/ageTier";
import { authedFetch } from "@/lib/authedFetch";
const TABS=[["read","Read",BookOpen],["watch","Watch",Video],["images","Images",Images],["play","Play",Gamepad2],["quiz","Quiz +50 XP",HelpCircle]] as const;
export default function NewsHub({story,others}:{story:NewsStory;others:NewsStory[]}){
 const [tab,setTab]=useState<string>("read");const [tier,setTier]=useState<AgeTierId>("middle");
 useEffect(()=>{try{const t=localStorage.getItem("studysmart-age-tier");if(t)setTier(t as AgeTierId)}catch{}},[]);
 const article=useMemo(()=>articleFor(story,tier),[story,tier]);const vocab=vocabFor(story);const quiz=useMemo(()=>quizFor(story,others),[story,others]);
 const speak=(text:string)=>{try{speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(text);u.rate=.95;speechSynthesis.speak(u)}catch{}};
 const [assignMsg,setAssignMsg]=useState("");
 async function assign(){setAssignMsg("Creating bell-ringer…");try{const r=await authedFetch("/api/bell-ringer",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({lessonSummary:`${story.title}. ${story.summary}`,className:"Current Events",ageTier:tier})});const d=await r.json();setAssignMsg(d.questions?`Bell-ringer ready: ${d.questions.map((q:any)=>q.question).join(" · ")}`:(d.error||"Could not create bell-ringer."))}catch{setAssignMsg("Could not reach server.")}}
 return <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
  <Link href="/" className="text-sm font-bold text-brand-700">← Back to StudySMART</Link>
  <p className="mt-4 text-xs font-extrabold uppercase tracking-wider text-brand-600">[{story.category}] · {story.source} · {new Date(story.publishedAt).toLocaleDateString()}</p>
  <h1 className="mt-2 text-3xl font-extrabold tracking-tight sm:text-4xl">{story.title}</h1>
  <p className="mt-3 text-ink-500">{story.summary}</p>
  <div className="mt-4 flex flex-wrap gap-2">
   <a className="btn-secondary" href={story.sourceUrl} target="_blank" rel="noreferrer">Original source ↗</a>
   <button className="btn-secondary" onClick={assign}><GraduationCap className="h-4 w-4"/>Assign as 5-Minute Bell-Ringer</button>
   <Link className="btn-secondary" href={`/?topic=${encodeURIComponent(story.title)}`}>Turn Into Full Study Guide / Practice Worksheet</Link>
  </div>
  {assignMsg&&<p className="mt-3 rounded-2xl border border-brand-200 bg-brand-50 p-3 text-sm font-semibold">{assignMsg}</p>}
  <div className="mt-6 flex flex-wrap gap-2" role="tablist">{TABS.map(([id,label,Icon])=><button key={id} role="tab" aria-selected={tab===id} onClick={()=>setTab(id)} className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-extrabold ${tab===id?"bg-brand-600 text-white":"bg-white border border-ink-200"}`}><Icon className="h-4 w-4"/>{label}</button>)}</div>
  <section className="card mt-4 p-6">
   {tab==="read"&&<ReadTab article={article} vocab={vocab} tier={tier} setTier={setTier} speak={speak}/>}
   {tab==="watch"&&<WatchTab story={story} speak={speak}/>}
   {tab==="images"&&<ImagesTab story={story}/>}
   {tab==="play"&&<PlayTab story={story}/>}
   {tab==="quiz"&&<QuizTab story={story} quiz={quiz}/>}
  </section>
 </main>;
}
function ReadTab({article,vocab,tier,setTier,speak}:any){
 const [open,setOpen]=useState<string|null>(null);
 let parts:(string|any)[]=[article];
 for(const v of vocab){const next:any[]=[];for(const p of parts){if(typeof p!=="string"){next.push(p);continue}const idx=p.toLowerCase().indexOf(v.term.toLowerCase());if(idx<0){next.push(p);continue}next.push(p.slice(0,idx),<button key={v.term} onClick={()=>setOpen(open===v.term?null:v.term)} className="rounded bg-amber-200/70 px-0.5 font-bold underline decoration-dotted" title={`${v.term}: ${v.definition}`}>{p.slice(idx,idx+v.term.length)}</button>,p.slice(idx+v.term.length));}parts=next;}
 return <div><div className="flex flex-wrap items-center gap-2"><label className="text-sm font-bold">Reading level <select className="input ml-1" value={tier} onChange={e=>setTier(e.target.value)}>{AGE_TIERS.map(t=><option key={t.id} value={t.id}>{t.label} ({t.grades})</option>)}</select></label>
 <button className="btn-secondary" onClick={()=>speak(article)}><Volume2 className="h-4 w-4"/>Read aloud</button><span className="text-xs text-ink-400 tabular-nums">{article.split(/\s+/).length} words</span></div>
 {open&&<div className="mt-3 rounded-2xl bg-amber-50 border border-amber-200 p-3 text-sm"><strong>{open}</strong> ({vocab.find((v:any)=>v.term===open)?.pronunciation}) — {vocab.find((v:any)=>v.term===open)?.definition}</div>}
 <div className="prose mt-4 max-w-none whitespace-pre-wrap leading-8 text-ink-800">{parts}</div>
 <h3 className="mt-6 font-extrabold">Key Vocabulary</h3><div className="mt-2 grid gap-2 sm:grid-cols-2">{vocab.map((v:any)=><button key={v.term} onClick={()=>setOpen(v.term)} className="rounded-2xl border border-ink-100 p-3 text-left"><strong>{v.term}</strong> <span className="text-ink-400">({v.pronunciation})</span><span className="block text-sm text-ink-500">{v.definition}</span></button>)}</div></div>;
}
function WatchTab({story,speak}:any){
 const scenes=[story.title,story.summary,"Why it matters: evidence, checking, and better questions.","What next? Follow-up work confirms, refines, or challenges the first report."];
 const [i,setI]=useState(0);const [playing,setPlaying]=useState(false);const timer=useRef<any>(null);
 useEffect(()=>()=>{clearInterval(timer.current);try{speechSynthesis.cancel()}catch{}},[]);
 function play(){if(playing){setPlaying(false);clearInterval(timer.current);try{speechSynthesis.cancel()}catch{}return}setPlaying(true);setI(0);speak(scenes.join(" "));timer.current=setInterval(()=>setI(v=>{if(v>=scenes.length-1){clearInterval(timer.current);setPlaying(false);return v}return v+1}),9000);}
 return <div><div className="relative aspect-video overflow-hidden rounded-3xl bg-slate-950 text-white">
  <div className="absolute inset-0 opacity-40" style={{background:"radial-gradient(circle at 25% 30%,#4f46e5,transparent 45%),radial-gradient(circle at 80% 70%,#0ea5e9,transparent 45%)"}}/>
  <div key={i} className="news-scene absolute inset-0 flex flex-col items-center justify-center p-8 text-center"><p className="text-xs font-extrabold uppercase tracking-widest text-sky-300">{story.category} · Scene {i+1}/4</p><p className="mt-3 max-w-2xl text-xl font-extrabold leading-snug sm:text-3xl">{scenes[i]}</p></div>
  <p className="absolute inset-x-0 bottom-0 bg-black/70 p-3 text-center text-sm font-bold">{scenes[i]}</p></div>
 <div className="mt-3 flex items-center gap-3"><button className="btn-primary" onClick={play}>{playing?<Pause className="h-4 w-4"/>:<Play className="h-4 w-4"/>}{playing?"Pause":"Play 36-second explainer"}</button><span className="text-sm text-ink-500">Animated explainer with browser voiceover + burned-in captions (not a pre-rendered video file).</span></div>
 <style jsx>{`.news-scene{animation:zoom 9s ease-out}@keyframes zoom{from{transform:scale(1.06);opacity:.4}to{transform:scale(1);opacity:1}}`}</style></div>;
}
function ImagesTab({story}:any){
 const imgs=story.images?.length?story.images:(story.imageUrl?[{url:story.imageUrl,caption:story.title}]:[]);
 if(!imgs.length)return <div><p className="font-bold">Source image</p><p className="mt-2 text-ink-500">This source feed did not provide a reusable image. View the original article for its verified photos and diagrams — we do not substitute stock or AI images.</p><a className="btn-primary mt-4 inline-flex" href={story.sourceUrl} target="_blank" rel="noreferrer">View images at {story.source} ↗</a>
 <div className="mt-6 grid gap-3 sm:grid-cols-3">{[story.category,story.source,new Date(story.publishedAt).toLocaleDateString()].map(x=><div key={x} className="rounded-3xl bg-slate-900 p-6 text-center font-extrabold text-white">{x}</div>)}</div></div>;
 return <div className="grid gap-4 sm:grid-cols-2">{imgs.map((im:any)=><figure key={im.url} className="overflow-hidden rounded-3xl border border-ink-100"><img src={im.url} alt={im.caption} className="aspect-video w-full object-cover"/><figcaption className="p-3 text-sm text-ink-500">{im.caption} — {story.source}</figcaption></figure>)}</div>;
}
function PlayTab({story}:any){
 const items=spotLieFor(story);const [i,setI]=useState(0);const [score,setScore]=useState(0);const [left,setLeft]=useState(60);const [done,setDone]=useState(false);
 useEffect(()=>{if(done)return;const id=setInterval(()=>setLeft(v=>{if(v<=1){setDone(true);return 0}return v-1}),1000);return()=>clearInterval(id)},[done]);
 function answer(t:boolean){if(done)return;if(t===items[i].truth)setScore(s=>s+1);if(i+1>=items.length)setDone(true);else setI(i+1);}
 return <div className="text-center"><p className="font-extrabold">Spot the Lie · <span className="tabular-nums">{left}s</span> · Score {score}/{items.length}</p>
 {done?<><p className="mt-4 text-2xl font-extrabold">{score>=4?"News detective!":"Good try — check the evidence."}</p><button className="btn-primary mt-4" onClick={()=>{setI(0);setScore(0);setLeft(60);setDone(false)}}>Play again</button></>
 :<><p className="mx-auto mt-6 max-w-xl text-xl font-bold">{items[i].text}</p><div className="mt-6 flex justify-center gap-3"><button className="btn-primary px-8" onClick={()=>answer(true)}>Fact</button><button className="btn-secondary px-8" onClick={()=>answer(false)}>Lie</button></div></>}
 <p className="mt-6 text-sm text-ink-500">Prefer Arena? <Link className="font-bold text-brand-700" href={`/?topic=${encodeURIComponent(story.title)}`}>Turn this story into a Battle Arena sprint →</Link></p></div>;
}
function QuizTab({story,quiz}:any){
 const [answers,setAnswers]=useState<Record<number,number>>({});const [hints,setHints]=useState<Record<number,number>>({});const [result,setResult]=useState("");
 const score=quiz.filter((q:any,i:number)=>answers[i]===q.answer).length;
 async function submit(){const msg=`You scored ${score}/5.`;try{const r=await authedFetch("/api/news/quiz",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({slug:story.slug,score})});const d=await r.json();setResult(`${msg} ${d.message||""}`);if(d.awarded)window.dispatchEvent(new Event("studysmart:celebrate"));}catch{setResult(msg)}}
 return <div className="space-y-5">{quiz.map((q:any,i:number)=><fieldset key={i} className="rounded-3xl border border-ink-100 p-4"><legend className="px-2 font-extrabold">{i+1}. {q.question}</legend>
 <div className="mt-2 grid gap-2">{q.options.map((o:string,j:number)=><label key={j} className={`flex cursor-pointer gap-2 rounded-xl border p-3 ${answers[i]===j?"border-brand-500 bg-brand-50":"border-ink-100"}`}><input type="radio" name={`q${i}`} checked={answers[i]===j} onChange={()=>setAnswers(a=>({...a,[i]:j}))}/>{o}</label>)}</div>
 {(hints[i]||0)>0&&<p className="mt-2 text-sm font-semibold text-amber-700">Hint {(hints[i]||0)}: {q.hints[(hints[i]||1)-1]}</p>}
 <button className="mt-2 text-sm font-extrabold text-brand-700" onClick={()=>setHints(h=>({...h,[i]:Math.min(3,(h[i]||0)+1)}))}>Hint ladder ({hints[i]||0}/3)</button>
 {result&&<p className="mt-2 text-sm text-ink-500">{answers[i]===q.answer?"✓":"✗"} {q.explain}</p>}</fieldset>)}
 <button className="btn-primary" disabled={Object.keys(answers).length<5} onClick={submit}>Submit quiz for +50 XP</button>
 {result&&<p className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3 font-extrabold">{result}</p>}</div>;
}
