import { NextRequest, NextResponse } from "next/server";
import { ingestStories } from "@/lib/newsServer";
export const maxDuration=60;
export async function GET(req:NextRequest){
 const secret=process.env.CRON_SECRET;
 if(secret && req.headers.get("authorization")!==`Bearer ${secret}`) return NextResponse.json({error:"unauthorized"},{status:401});
 const r=await ingestStories();return NextResponse.json({ok:true,count:r.count,stored:r.stored,live:r.live});
}
