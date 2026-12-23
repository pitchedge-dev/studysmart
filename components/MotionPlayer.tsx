"use client";
import {useEffect,useRef,useState} from "react";
import {playNaturalVoice,stopNaturalVoice} from "@/lib/naturalVoice";
import {drawCharacter,drawProp} from "@/lib/videoCanvas";
import type {Expression,SetProp} from "@/lib/videoStyle";
import {afterSceneFinish,playStartScene} from "@/lib/motionPlayerState";

/**
 * News Watch player (rebuilt Dec 23): themed animated world per
 * story — dressed set props, the explainer character reacting,
 * kinetic headline words popping in, a diagram that builds —
 * never generic orbs over a gradient. Smooth motion only, no
 * shake; captions + natural voice unchanged.
 */
function themeFor(text:string):{from:string;to:string;props:SetProp[];label:string}{
 const t=text.toLowerCase();
 if(/space|nasa|moon|mars|planet|star|orbit|rocket|artemis|iss|galaxy|telescope/.test(t))
  return{from:"#1e1b4b",to:"#0c1445",props:["stars","planet","moon","rocket"],label:"Space"};
 if(/animal|ocean|forest|climate|earth|plant|species|wildlife|environment/.test(t))
  return{from:"#14532d",to:"#052e16",props:["sun","clouds","tree","flowers","fence"],label:"Our Planet"};
 if(/health|brain|body|aging|disease|study|scientists|research|cell|dna/.test(t))
  return{from:"#134e4a",to:"#042f2e",props:["flask","beaker","board","plant"],label:"Science"};
 if(/history|ancient|egypt|archaeolog|museum|century|war|king|queen/.test(t))
  return{from:"#713f12",to:"#451a03",props:["curtain","spotlight","poster","bookshelf"],label:"History"};
 if(/music|song|art|film|book|story/.test(t))
  return{from:"#701a75",to:"#3b0764",props:["curtain","spotlight","lamp","poster"],label:"Culture"};
 return{from:"#312e81",to:"#0f172a",props:["board","window","bookshelf","plant","rug"],label:"News"};
}
const EXPRESSIONS:Expression[]=["wow","curious","aha","thinking"];

export default function MotionPlayer({title,scenes}:{title:string;scenes:string[]}){
 const canvas=useRef<HTMLCanvasElement>(null);const[playing,setPlaying]=useState(false);const[scene,setScene]=useState(0);const[cap,setCap]=useState(true);const[speed,setSpeed]=useState(1);const[note,setNote]=useState("");const[ended,setEnded]=useState(false);const[capText,setCapText]=useState<string|null>(null);const start=useRef(0);const sceneRef=useRef(0);const runRef=useRef(0);const endedRef=useRef(false);
 const dur=9000;
 useEffect(()=>{let raf=0;const draw=(t:number)=>{const c=canvas.current;if(c){const x=c.getContext("2d")!;const W=c.width,H=c.height;const elapsed=playing?t-start.current:1800;const p=Math.min(1,elapsed/dur);
  const text=scenes[sceneRef.current]||title;const theme=themeFor(title+" "+text);
  // slow smooth push-in for the whole scene
  x.save();x.translate(W/2,H/2);const z=1+0.05*p;x.scale(z,z);x.translate(-W/2,-H/2);
  const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,theme.from);g.addColorStop(1,theme.to);x.fillStyle=g;x.fillRect(-W*.1,-H*.1,W*1.2,H*1.2);
  x.fillStyle="rgba(0,0,0,.28)";x.fillRect(-W*.1,H*.84,W*1.2,H*.26);
  for(const prop of theme.props)drawProp(x,prop,W,H,t);
  // floating shapes, always moving
  for(let i=0;i<12;i++){const fx=((i*197)%100)/100*W+Math.sin(t/1400+i*1.7)*14;const fy=H-((t/46+i*89)%(H*1.05));x.globalAlpha=.18;x.fillStyle=["#fff","#fde047","#67e8f9"][i%3];x.beginPath();x.arc(fx,fy,5+(i%4)*3,0,7);x.fill();}
  x.globalAlpha=1;
  // character reacts, expression rotates every 2.5s beat
  const beat=Math.floor(elapsed/2500);
  drawCharacter(x,W*.84,H*.88,62,EXPRESSIONS[(beat+sceneRef.current)%EXPRESSIONS.length],t);
  // beat pulse ring
  x.globalAlpha=.3*(1-(elapsed%2500)/2500);x.strokeStyle="#fde047";x.lineWidth=5;x.beginPath();x.arc(W*.84,H*.55,70+((elapsed%2500)/2500)*110,0,7);x.stroke();x.globalAlpha=1;
  // kinetic headline: words pop in one by one, big and bold
  const words=text.split(/\s+/).filter(Boolean);
  const shownCount=playing?Math.max(2,Math.ceil(words.length*Math.min(1,p*1.6))):words.length;
  const fontPx=words.length>42?24:words.length>28?30:words.length>18?34:40;
  x.textAlign="left";x.font=`900 ${fontPx}px sans-serif`;
  let lx=W*.06,ly=H*.24;const maxX=W*.68;const lineH=fontPx*1.25;
  words.slice(0,shownCount).forEach((w,i)=>{
   const ww=x.measureText(w+" ").width;
   if(lx+ww>maxX){lx=W*.06;ly+=lineH;}
   if(ly>H*.76)return; // never draw headline text into the caption band
   const pop=i===shownCount-1&&playing?1+0.25*Math.max(0,1-((elapsed%(dur/Math.max(1,words.length)))/220)):1;
   x.save();x.translate(lx,ly);x.scale(pop,pop);
   x.strokeStyle="rgba(0,0,0,.5)";x.lineWidth=7;x.lineJoin="round";x.strokeText(w,0,0);
   x.fillStyle=i%5===4?"#fde047":"#ffffff";x.fillText(w,0,0);x.restore();
   lx+=ww;});
  // diagram builds: rising bars + arrow, bottom-left
  for(let i=0;i<6;i++){const bh=(30+i*16)*Math.min(1,Math.max(0,p*1.8-i*.12));x.fillStyle=["#38bdf8","#818cf8","#e879f9","#fbbf24","#34d399","#f87171"][i];x.fillRect(W*.07+i*44,H*.8-bh,32,bh);}
  x.strokeStyle="#fde047";x.lineWidth=5;x.setLineDash([10,8]);x.lineDashOffset=-t/28;x.beginPath();x.moveTo(W*.07,H*.78);x.lineTo(W*.07+Math.min(1,p*1.6)*W*.26,H*.56);x.stroke();x.setLineDash([]);
  x.restore();
  // label + progress (unzoomed)
  x.textAlign="left";x.font="bold 19px sans-serif";x.fillStyle="#7dd3fc";
  x.fillText(`${theme.label} • Scene ${sceneRef.current+1}/${scenes.length}`,28,42);
  x.fillStyle="rgba(255,255,255,.25)";x.fillRect(0,H-8,W,8);x.fillStyle="#fde047";x.fillRect(0,H-8,W*p,8);
 }raf=requestAnimationFrame(draw)};raf=requestAnimationFrame(draw);return()=>cancelAnimationFrame(raf)},[playing,scenes,title]);
 async function playScene(i:number){const run=++runRef.current;sceneRef.current=i;setScene(i);endedRef.current=false;setEnded(false);setCapText(null);start.current=performance.now();setPlaying(true);
  const advance=()=>{if(run!==runRef.current)return;const next=afterSceneFinish(i,scenes.length);if(!next.ended)void playScene(next.scene);else{setPlaying(false);endedRef.current=true;setEnded(true);setCapText(null)}};
  const r=await playNaturalVoice(scenes[i],speed,(_idx,_total,chunk)=>{if(run===runRef.current)setCapText(chunk)});
  if(run!==runRef.current)return;
  if(!r.ok){setNote(r.error||"Natural voice unavailable — captions shown, no robotic voice.");setTimeout(advance,9000/speed);}
  else{setNote("");void r.done.then(advance);}}
 function toggle(){if(playing){runRef.current+=1;stopNaturalVoice();setPlaying(false);setCapText(null)}
  // Replay: ended -> restart at scene 0. Read the synchronous ref (not
  // just React state) so a click right after finishing can't replay
  // only the last scene. Logic unit-tested in motionPlayerState.test.
  else void playScene(playStartScene({scene:sceneRef.current,ended:endedRef.current||ended}))}
 return <div><div className="relative overflow-hidden rounded-3xl bg-slate-950"><canvas ref={canvas} width={960} height={540} className="aspect-video w-full"/>
 {cap&&<p className="absolute inset-x-0 bottom-0 max-h-[38%] overflow-y-auto break-words bg-black/75 p-3 text-center text-sm font-bold leading-snug text-white">{capText||scenes[scene]}</p>}</div>
 {note&&<p className="mt-2 rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm font-semibold text-amber-800">{note}</p>}
 <div className="mt-3 flex flex-wrap items-center gap-2"><button className="btn-primary" onClick={toggle}>{playing?"Pause":ended?"Replay from start":"Play with natural voice"}</button>
 <input aria-label="Scrub scene" type="range" min={0} max={scenes.length-1} value={scene} onChange={e=>{runRef.current+=1;stopNaturalVoice();setPlaying(false);endedRef.current=false;setEnded(false);setCapText(null);sceneRef.current=+e.target.value;setScene(+e.target.value)}}/>
 <button className="btn-secondary" onClick={()=>setCap(!cap)}>Captions {cap?"on":"off"}</button>
 <select aria-label="Speed" className="input" value={speed} onChange={e=>setSpeed(+e.target.value)}><option value={0.75}>0.75×</option><option value={1}>1×</option><option value={1.25}>1.25×</option><option value={1.5}>1.5×</option></select>
 {playing&&<span className="eq-bars text-indigo-500" aria-label="Voice playing"><i/><i/><i/><i/></span>}<span className="text-xs text-ink-500">Animated scenes • natural neural voice • captions</span></div></div>;
}
