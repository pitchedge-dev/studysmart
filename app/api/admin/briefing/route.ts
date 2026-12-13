import { NextRequest, NextResponse } from "next/server";
import { configuredPasscode, isOutreachAuthed } from "@/lib/outreachAuth";
import { getSupabaseServiceRole } from "@/lib/supabase";
export const dynamic = "force-dynamic";
async function count(sb:any, table:string, since:string, col="created_at"){
  try{ const {count,error}=await sb.from(table).select("*",{count:"exact",head:true}).gte(col,since); return error?null:(count??0);}catch{return null;}
}
export async function GET(req:NextRequest){
  if(!configuredPasscode()) return NextResponse.json({ok:false,error:"Founder dashboards not configured."},{status:503});
  if(!isOutreachAuthed(req)) return NextResponse.json({ok:false,error:"Sign in with founder passcode first."},{status:401});
  const sb=getSupabaseServiceRole();
  const since=new Date(Date.now()-86400000).toISOString();
  if(!sb) return NextResponse.json({ok:true,connected:false,note:"Database service role not connected — all metrics unavailable, none invented.",since,metrics:{}});
  const tables:Record<string,string>={signups:"profiles",guides:"study_guides",reviews:"study_reviews",marketingQueue:"marketing_queue",accessCodes:"access_codes",redemptions:"code_redemptions",outreach:"outreach_schools"};
  const metrics:Record<string,number|null>={};
  for(const [k,t] of Object.entries(tables)) metrics[k]=await count(sb,t,since);
  let topSubject:string|null=null;
  try{const {data}=await sb.from("study_guides").select("topic").gte("created_at",since).limit(500);
    const freq=new Map<string,number>(); for(const r of data??[]) freq.set(r.topic,(freq.get(r.topic)??0)+1);
    topSubject=[...freq.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]??null;}catch{}
  const stripeConnected=!!process.env.STRIPE_SECRET_KEY;
  const resendConnected=!!process.env.RESEND_API_KEY;
  const tldr=[
    `${metrics.signups??"unknown"} new signups and ${metrics.guides??"unknown"} guides in the last 24h.`,
    stripeConnected?"Stripe connected — check dashboard for revenue.":"Stripe NOT-CONNECTED — revenue unavailable, not zero-claimed.",
    "Outreach locked until Jan 12, 2027; marketing queue holds for approval.",
  ];
  return NextResponse.json({ok:true,connected:true,since,metrics,topSubject,stripeConnected,resendConnected,
    emailNote:resendConnected?"8pm EST briefing email to a.khanna@rivers.org can send via Resend.":"Email sender NOT-CONNECTED (Resend) — briefing not sent, never claimed sent.",
    outreach:"Armed, locked until Jan 12 2027 7:30am recipient-local, gates apply.",tldr});
}
