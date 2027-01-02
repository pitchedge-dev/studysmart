"use client";
import { useEffect,useRef,useState } from "react";
import Link from "next/link";
import { ChevronLeft,ChevronRight,X,Newspaper } from "lucide-react";
import { cleanNewsText, type NewsStory } from "@/lib/news";
export default function NewsTicker({hidden=false}:{hidden?:boolean}){
 const [stories,setStories]=useState<NewsStory[]>([]);const [i,setI]=useState(0);const [paused,setPaused]=useState(false);const [min,setMin]=useState(false);const [anim,setAnim]=useState(0);
 useEffect(()=>{try{setMin(localStorage.getItem("news-ticker-min-v2")==="1")}catch{} fetch("/api/news").then(r=>r.json()).then(d=>setStories(d.stories||[])).catch(()=>{})},[]);
 useEffect(()=>{if(paused||min||stories.length<2)return;const id=setInterval(()=>{setAnim(a=>a+1);setI(v=>(v+1)%stories.length)},6500);return()=>clearInterval(id)},[paused,min,stories.length]);
 const zen=typeof document!=="undefined"&&document.body.classList.contains("zen-mode");
 if(hidden||zen||!stories.length)return null;
 if(min)return <div className="mx-auto max-w-5xl px-4 pt-2"><button onClick={()=>{setMin(false);try{localStorage.setItem("news-ticker-min-v2","0")}catch{}}} className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-3 py-1 text-xs font-bold text-white"><Newspaper className="h-3.5 w-3.5"/>News</button></div>;
 const s=stories[i%stories.length];
 const move=(d:number)=>{setAnim(a=>a+1);setI(v=>(v+d+stories.length)%stories.length)};
 return <div data-news-ticker onMouseEnter={()=>setPaused(true)} onMouseLeave={()=>setPaused(false)} onTouchStart={()=>setPaused(true)} onTouchEnd={()=>setPaused(false)} className="flex h-11 items-center gap-2 overflow-hidden bg-slate-900 px-3 text-slate-100 border-b border-slate-800 dark:bg-slate-950 sm:px-4" role="region" aria-label="Live daily news">
  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-indigo-500/40 bg-indigo-600/30 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-indigo-300"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400"/>Live Pulse</span>
  <button aria-label="Previous headline" onClick={()=>move(-1)} className="inline-flex min-h-10 min-w-9 shrink-0 items-center justify-center rounded hover:bg-white/10"><ChevronLeft className="h-4 w-4"/></button>
  <Link key={anim} href={`/news/${encodeURIComponent(s.slug)}`} className="news-slot block min-h-10 min-w-0 flex-1 truncate py-2 text-sm font-semibold hover:underline"><span className="mr-2 hidden shrink-0 text-[11px] font-extrabold text-sky-300 sm:inline">[{s.category}]</span>{cleanNewsText(s.title)}</Link>
  <span className="hidden shrink-0 rounded-full bg-amber-400/20 px-2 py-0.5 text-[11px] font-extrabold text-amber-300 sm:inline">+50 coins</span>
  <button aria-label="Next headline" onClick={()=>move(1)} className="inline-flex min-h-10 min-w-9 shrink-0 items-center justify-center rounded hover:bg-white/10"><ChevronRight className="h-4 w-4"/></button>
  <button aria-label="Minimize news ticker" onClick={()=>{setMin(true);try{localStorage.setItem("news-ticker-min-v2","1")}catch{}}} className="inline-flex min-h-10 min-w-9 shrink-0 items-center justify-center rounded hover:bg-white/10"><X className="h-4 w-4"/></button>
  <style jsx>{`.news-slot{animation:slot .6s ease-out}@keyframes slot{from{transform:translateY(100%);opacity:0}to{transform:translateY(0);opacity:1}}@media(prefers-reduced-motion:reduce){.news-slot{animation:none}}`}</style>
 </div>;
}
