let current:HTMLAudioElement|null=null;const urls=new Map<string,string>();
export function stopNaturalVoice(){if(current){current.pause();current=null;}}
export async function playNaturalVoice(text:string,rate=1):Promise<{ok:boolean;error?:string;audio?:HTMLAudioElement}>{
 stopNaturalVoice();
 try{
  let url=urls.get(text);
  if(!url){const r=await fetch("/api/tts",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text})});
   if(!r.ok){const d=await r.json().catch(()=>({}));return{ok:false,error:d.error||"Natural voice unavailable — captions shown."};}
   url=URL.createObjectURL(await r.blob());urls.set(text,url);}
  const audio=new Audio(url);audio.playbackRate=rate;current=audio;await audio.play();return{ok:true,audio};
 }catch{return{ok:false,error:"Audio could not play — check volume, captions are shown."};}
}
