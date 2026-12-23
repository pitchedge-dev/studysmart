import {createHash} from "crypto";
export const runtime="nodejs";
const cache=new Map<string,Buffer>();
function wav(pcm:Buffer){const h=Buffer.alloc(44);h.write("RIFF",0);h.writeUInt32LE(36+pcm.length,4);h.write("WAVEfmt ",8);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(24000,24);h.writeUInt32LE(48000,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write("data",36);h.writeUInt32LE(pcm.length,40);return Buffer.concat([h,pcm]);}
export function GET(){return Response.json({configured:Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY||process.env.GEMINI_API_KEY),voice:"natural-neural"});}
export async function POST(req:Request){
 const {text}=await req.json().catch(()=>({}));const clean=String(text||"").replace(/[$#*_`]/g,"").trim().slice(0,1200);
 if(!clean)return Response.json({error:"No text to read."},{status:400});
 const key=createHash("sha256").update(clean).digest("hex");
 const hit=cache.get(key);if(hit)return new Response(new Uint8Array(hit),{headers:{"Content-Type":"audio/wav","Cache-Control":"public,max-age=86400","X-TTS-Cache":"hit"}});
 const apiKey=process.env.GOOGLE_GENERATIVE_AI_API_KEY;
 if(!apiKey)return Response.json({error:"Natural voice is not connected yet — captions are shown instead. No robotic voice will be used."},{status:503});
 try{
  let r:Response|null=null;let lastStatus=0;
  for(const model of ["gemini-2.5-flash-preview-tts","gemini-2.5-pro-preview-tts"]){
   r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":apiKey},body:JSON.stringify({contents:[{parts:[{text:`Say this like a real person talking to one student — warm, natural and conversational, with gentle emphasis on the key words, a natural rise on questions, and relaxed pacing. Never sound like an announcer or a robot, and do not read these instructions: ${clean}`}]}],generationConfig:{responseModalities:["AUDIO"],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:"Sulafat"}}}}})});
   lastStatus=r.status; if(r.ok)break;
  }
  if(!r||!r.ok)return Response.json({error:`Natural voice is busy right now (upstream ${lastStatus}) — captions are shown instead. Try again in a moment.`},{status:503,headers:{"X-TTS-Upstream":String(lastStatus)}});
  const d=await r.json();const b64=d?.candidates?.[0]?.content?.parts?.find((p:any)=>p.inlineData)?.inlineData?.data;
  if(!b64)return Response.json({error:"Natural voice returned no audio — captions are shown instead."},{status:503});
  const audio=wav(Buffer.from(b64,"base64"));cache.set(key,audio);if(cache.size>100)cache.delete(cache.keys().next().value as string);
  return new Response(new Uint8Array(audio),{headers:{"Content-Type":"audio/wav","Cache-Control":"public,max-age=86400"}});
 }catch{return Response.json({error:"Natural voice could not be reached — captions are shown instead."},{status:503});}
}
