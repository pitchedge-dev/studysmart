"use client";
import { useEffect, useState } from "react";
export default function Briefing(){
 const [d,setD]=useState<any>(null);const [err,setErr]=useState("");
 useEffect(()=>{fetch("/api/admin/briefing").then(async r=>{const j=await r.json();if(!r.ok)throw new Error(j.error);setD(j);}).catch(e=>setErr(e.message));},[]);
 if(err)return <main className="mx-auto max-w-3xl p-6"><h1 className="text-2xl font-extrabold">Daily Founder Briefing</h1><p className="feedback-neutral mt-3">{err} Unlock via /admin/outreach passcode first.</p></main>;
 if(!d)return <main className="mx-auto max-w-3xl p-6"><div className="skeleton h-40 rounded-2xl"/></main>;
 return <main className="mx-auto max-w-4xl p-6">
  <h1 className="text-3xl font-extrabold">Daily Founder Briefing</h1>
  <p className="text-sm text-ink-500">Last 24 hours · real database aggregates · zeros labelled, nothing invented</p>
  <section className="card bento flat-container mt-4 p-6"><h2 className="font-extrabold">TL;DR</h2><ul className="mt-2 list-disc pl-5">{(d.tldr||[]).map((x:string)=><li key={x}>{x}</li>)}</ul></section>
  <section className="mt-4 grid gap-4 sm:grid-cols-3">{Object.entries(d.metrics||{}).map(([k,v]:any)=><div key={k} className="card bento flat-container p-6"><p className="eyebrow">{k}</p><p className="odometer text-3xl font-extrabold tabular-nums"><span>{v===null?"n/a":v}</span></p>{v===0&&<p className="text-xs">zero in last 24h</p>}</div>)}</section>
  <section className="card bento flat-container mt-4 space-y-1 p-6 text-sm">
   <p>Top subject: {d.topSubject??"none yet"}</p><p>Stripe: {d.stripeConnected?"connected":"NOT-CONNECTED"}</p>
   <p>{d.emailNote}</p><p>Outreach: {d.outreach}</p><p>Health: see /admin/health for latency/errors.</p>
  </section></main>;
}
