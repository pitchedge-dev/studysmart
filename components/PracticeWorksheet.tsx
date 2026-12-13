"use client";
import { useState } from "react";
import { FileText, Printer, Eye, EyeOff } from "lucide-react";
import { friendlyError, celebrate } from "@/lib/ux51";
import { recordBinderItem } from "@/lib/binderItems";
import { prettyLabel } from "@/lib/prettyLabel";
type Q={type:string;question:string;options?:string[];answer:string;steps:string[]};
export default function PracticeWorksheet({ageTier,onUseGuideAllowance}:{ageTier?:string;onUseGuideAllowance?:()=>boolean}){
 const [topic,setTopic]=useState("");const [count,setCount]=useState(15);const [format,setFormat]=useState("mixed");const [difficulty,setDifficulty]=useState("grade-level");
 const [qs,setQs]=useState<Q[]>([]);const [title,setTitle]=useState("");const [tab,setTab]=useState<"student"|"key">("student");const [reveal,setReveal]=useState(false);const [busy,setBusy]=useState(false);const [err,setErr]=useState("");
 async function gen(){
   if(!topic.trim())return;
   if(onUseGuideAllowance && !onUseGuideAllowance()){setErr("You've used this week's free guide allowance — upgrade for unlimited worksheets.");return;}
   setBusy(true);setErr("");
   try{
     const r=await fetch("/api/guide-extra",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind:"worksheet",text:topic,count,format,difficulty,ageTier})});
     const d=await r.json(); if(!r.ok) throw new Error(d.error||"busy");
     recordBinderItem("worksheet", d.title||topic, topic); setQs(d.questions||[]);setTitle(d.title||"Practice Worksheet");setTab("student");celebrate("worksheet");
   }catch(e){setErr(friendlyError(e));}finally{setBusy(false);}
 }
 function printKey(){setTab("key");setReveal(true);setTimeout(()=>window.print(),150);}
 return <section id="practice-worksheet" className="card flat-container enter-up p-6" aria-label="Practice Worksheet Generator">
  <h3 className="flex items-center gap-2 text-lg font-extrabold"><FileText className="h-5 w-5 text-brand-600"/> Practice Worksheet Generator</h3>
  <p className="mt-1 text-sm text-ink-500">Generated on demand from your notes or topic — counts toward the free weekly guide allowance, unlimited on paid plans.</p>
  <textarea value={topic} onChange={e=>setTopic(e.target.value)} placeholder="Paste notes or type a topic (photos: paste the text from your photos, or generate a guide from photos first)" className="input mt-3 min-h-24"/>
  <div className="mt-3 flex flex-wrap gap-2">
   {[10,15,20,25,30].map(n=><button key={n} onClick={()=>setCount(n)} className={`filter-chip rounded-full px-3 py-1.5 text-sm font-bold ${count===n?"bg-brand-600 text-white":"bg-ink-100"}`}>{n} Qs</button>)}
   <select aria-label="Format" value={format} onChange={e=>setFormat(e.target.value)} className="input w-auto"><option value="mixed">Mixed</option><option value="mc">Multiple choice</option><option value="short">Short answer</option><option value="fill">Fill in blank</option></select>
   <select aria-label="Difficulty" value={difficulty} onChange={e=>setDifficulty(e.target.value)} className="input w-auto"><option value="foundational">Foundational</option><option value="grade-level">Grade Level</option><option value="honors">Honors</option></select>
   <button onClick={gen} disabled={busy||!topic.trim()} className="btn-primary">{busy?"Generating…":"Generate worksheet + 2 application"}</button>
  </div>
  {err&&<div className="feedback-neutral mt-3" role="alert">{err} <button className="font-bold underline" onClick={gen}>Retry</button></div>}
  {busy&&<div className="skeleton mt-4 h-24 rounded-2xl" aria-label="Generating worksheet"/>}
  {qs.length>0&&<div className="mt-5">
   <div className="no-print flex flex-wrap gap-2">
    <button onClick={()=>setTab("student")} className={tab==="student"?"btn-primary":"btn-secondary"}>Student</button>
    <button onClick={()=>setTab("key")} className={tab==="key"?"btn-primary":"btn-secondary"}>Answer Key</button>
    {tab==="key"&&<button onClick={()=>setReveal(v=>!v)} className="btn-secondary">{reveal?<EyeOff className="h-4 w-4"/>:<Eye className="h-4 w-4"/>} {reveal?"Hide":"Reveal"} answers</button>}
    <button onClick={()=>window.print()} className="btn-secondary"><Printer className="h-4 w-4"/> Print / Notability PDF</button>
    <button onClick={printKey} className="btn-secondary">Print answer key (own page)</button>
   </div>
   <div className="worksheet-print flat-container enter-up mt-6">
    <h4 className="text-xl font-extrabold">{title} {tab==="key"?"— Answer Key":""}</h4>
    <ol className="mt-3 space-y-4">{qs.map((q,i)=><li key={i} className="rounded-2xl border border-ink-100 p-4">
      <p className="font-semibold"><span className="tabular-nums">{i+1}.</span> {q.question} <span className="chip ml-1">{prettyLabel(q.type)}</span></p>
      {q.options&&<ul className="mt-2 space-y-1">{q.options.map((o,j)=><li key={j}>{"ABCD"[j]}. {o}</li>)}</ul>}
      {tab==="student"?<div className="mt-3 min-h-20 rounded-xl border border-dashed border-ink-200 p-3 text-sm text-ink-400">Show your work…</div>
      :reveal&&<div className="mt-2 text-sm"><p className="font-bold text-emerald-700">Answer: {q.answer}</p><ol className="list-decimal pl-5">{q.steps.map((s,j)=><li key={j}>{s}</li>)}</ol></div>}
    </li>)}</ol>
   </div>
  </div>}
 </section>;
}
