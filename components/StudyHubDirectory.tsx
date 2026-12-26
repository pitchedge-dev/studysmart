"use client";
import {useMemo,useState} from "react";
import {Search,ArrowRight} from "lucide-react";
import {filterHub,type HubItem} from "@/lib/hubDirectory";
import type {SectionId} from "@/lib/navGroups";
export default function StudyHubDirectory({onSection,onAnchor,hasClassroom=false,hideHeader=false}:{onSection:(s:SectionId)=>void;onAnchor:(s:SectionId,a:string)=>void;hasClassroom?:boolean;hideHeader?:boolean}){
 const [q,setQ]=useState("");const groups=useMemo(()=>filterHub(q).map(g=>({...g,items:g.items.filter(i=>hasClassroom||i.label!=="My Classroom")})).filter(g=>g.items.length),[q,hasClassroom]);
 const open=(i:HubItem)=>{if(i.href){window.location.href=i.href;return} if(i.section&&i.anchor)onAnchor(i.section,i.anchor);else if(i.section)onSection(i.section)};
 return <section aria-label="All StudySMART features" className="mt-14">
  {!hideHeader&&<div className="text-center"><h2 className="text-2xl font-extrabold tracking-tight text-ink-900 sm:text-3xl">Everything, in one place</h2>
  <p className="mx-auto mt-2 max-w-xl text-sm text-ink-500">Grouped by what you're trying to do. Search if you know the name.</p></div>}
  <label className="mx-auto mt-6 flex max-w-lg items-center gap-2 rounded-full border border-ink-200 bg-white px-4 py-3 shadow-sm focus-within:ring-2 focus-within:ring-brand-400">
   <Search className="h-4 w-4 shrink-0 text-ink-400"/><span className="sr-only">Search features</span>
   <input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search features — try “flashcards” or “timer”" className="w-full bg-transparent text-sm outline-none"/></label>
  {groups.length===0&&<p className="mt-8 text-center text-sm text-ink-500">No feature matches “{q}”. Try a shorter word.</p>}
  <div className="mt-10 space-y-12">{groups.map(g=><div key={g.id}>
   <div className="flex items-baseline gap-3"><h3 className="text-lg font-extrabold text-ink-900">{g.label}</h3><p className="text-sm text-ink-400">{g.blurb}</p></div>
   <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{g.items.map(i=>
    <button key={i.label} type="button" onClick={()=>open(i)} className="group rounded-2xl border border-ink-100 bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md">
     <span className="flex items-center justify-between font-bold text-ink-900">{i.label}<ArrowRight className="h-4 w-4 text-ink-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600"/></span>
     <span className="mt-1 block text-sm leading-relaxed text-ink-500">{i.desc}</span></button>)}
   </div></div>)}</div>
 </section>}
