import { NextRequest, NextResponse } from "next/server";
import { getSupabaseWithToken } from "@/lib/supabase";
export async function POST(req:NextRequest){
 const {slug,score}=await req.json().catch(()=>({}));
 if(typeof slug!=="string"||typeof score!=="number")return NextResponse.json({error:"bad request"},{status:400});
 if(score<4)return NextResponse.json({ok:true,awarded:0,message:"Score 4/5 or 5/5 to earn +50 coins."});
 const token=req.headers.get("authorization")?.replace("Bearer ","");
 const db=getSupabaseWithToken(token); if(!db||!token)return NextResponse.json({ok:true,awarded:0,message:"Sign in to save coins."});
 const {data:{user}}=await db.auth.getUser(token); if(!user)return NextResponse.json({ok:true,awarded:0,message:"Sign in to save coins."});
 const today=new Date().toISOString().slice(0,10);
 const {data:todayRows}=await db.from("news_xp_awards").select("slug").eq("user_id",user.id).eq("award_date",today);
 if((todayRows?.length||0)>=3)return NextResponse.json({ok:true,awarded:0,message:"Daily news coins cap reached (3 stories)."});
 const {error}=await db.from("news_xp_awards").insert({user_id:user.id,slug,award_date:today,xp:50});
 if(error)return NextResponse.json({ok:true,awarded:0,message:"coins already earned for this story."});
 const {data:act}=await db.from("study_activity").select("*").eq("user_id",user.id).eq("activity_date",today).maybeSingle();
 await db.from("study_activity").upsert({user_id:user.id,activity_date:today,xp:(act?.xp||0)+50,questions_answered:(act?.questions_answered||0)+5,questions_correct:(act?.questions_correct||0)+score,updated_at:new Date().toISOString()},{onConflict:"user_id,activity_date"});
 return NextResponse.json({ok:true,awarded:50,message:"+50 coins earned!"});
}
