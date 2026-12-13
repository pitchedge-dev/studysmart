"use client";
import {useEffect,useRef,useState} from "react";
import {playNaturalVoice,stopNaturalVoice} from "@/lib/naturalVoice";
export default function MotionPlayer({title,scenes}:{title:string;scenes:string[]}){
 const canvas=useRef<HTMLCanvasElement>(null);const[playing,setPlaying]=useState(false);const[scene,setScene]=useState(0);const[cap,setCap]=useState(true);const[speed,setSpeed]=useState(1);const[note,setNote]=useState("");const start=useRef(0);const sceneRef=useRef(0);
 const dur=9000;
 useEffect(()=>{let raf=0;const draw=(t:number)=>{const c=canvas.current;if(c){const x=c.getContext("2d")!;const W=c.width,H=c.height;const p=playing?Math.min(1,(t-start.current)/dur):0.15;const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,"#312e81");g.addColorStop(1,"#0f172a");x.fillStyle=g;x.fillRect(0,0,W,H);
  // pan/zoom orbs + chart bars + arrow (60fps rAF, smooth only)
  for(let i=0;i<5;i++){x.beginPath();x.fillStyle=`hsla(${230+i*30},90%,65%,.35)`;x.arc(W*(.15+i*.18)+Math.sin(t/900+i)*20,H*.35+Math.cos(t/1100+i)*16,50+p*30,0,7);x.fill();}
  x.strokeStyle="#38bdf8";x.lineWidth=5;x.beginPath();x.moveTo(W*.15,H*.78);x.lineTo(W*(.15+.6*p),H*.62);x.stroke();x.fillStyle="#fbbf24";x.beginPath();x.moveTo(W*(.15+.6*p),H*.62);x.lineTo(W*(.15+.6*p)-18,H*.62-8);x.lineTo(W*(.15+.6*p)-18,H*.62+8);x.fill();
  for(let i=0;i<12;i++){const h=20+Math.abs(Math.sin(t/300+i))*70*(playing?1:.3);x.fillStyle="#818cf8";x.fillRect(W*.78+i*14,H*.82-h,8,h);} // EQ wave
  const words=(scenes[sceneRef.current]||title).split(" ");x.fillStyle="white";x.font="bold 34px sans-serif";x.textAlign="center";
  const shown=words.slice(0,Math.max(3,Math.ceil(words.length*(playing?p:1)))).join(" ");
  // wrap
  const lines:string[]=[];let line="";for(const w of shown.split(" ")){if((line+" "+w).length>42){lines.push(line);line=w}else line=line?line+" "+w:w}lines.push(line);
  lines.slice(0,4).forEach((l,i)=>x.fillText(l,W/2,H*.42+i*42));
  x.font="bold 18px sans-serif";x.fillStyle="#7dd3fc";x.fillText(`${title} • Scene ${sceneRef.current+1}/${scenes.length}`,W/2,44);
 }raf=requestAnimationFrame(draw)};raf=requestAnimationFrame(draw);return()=>cancelAnimationFrame(raf)},[playing,scenes,title]);
 async function playScene(i:number){sceneRef.current=i;setScene(i);start.current=performance.now();setPlaying(true);
  const r=await playNaturalVoice(scenes[i],speed);if(!r.ok)setNote(r.error||"Natural voice unavailable — captions shown, no robotic voice.");
  else setNote("");if(!r.ok){setTimeout(()=>{if(i+1<scenes.length)playScene(i+1);else setPlaying(false)},9000/speed);}if(r.audio)r.audio.onended=()=>{if(i+1<scenes.length)playScene(i+1);else setPlaying(false)};}
 function toggle(){if(playing){stopNaturalVoice();setPlaying(false)}else playScene(scene)}
 return <div><div className="relative overflow-hidden rounded-3xl bg-slate-950"><canvas ref={canvas} width={960} height={540} className="aspect-video w-full"/>
 {cap&&<p className="absolute inset-x-0 bottom-0 bg-black/75 p-3 text-center text-sm font-bold text-white">{scenes[scene]}</p>}</div>
 {note&&<p className="mt-2 rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm font-semibold text-amber-800">{note}</p>}
 <div className="mt-3 flex flex-wrap items-center gap-2"><button className="btn-primary" onClick={toggle}>{playing?"Pause":"Play with natural voice"}</button>
 <input aria-label="Scrub scene" type="range" min={0} max={scenes.length-1} value={scene} onChange={e=>{stopNaturalVoice();setPlaying(false);sceneRef.current=+e.target.value;setScene(+e.target.value)}}/>
 <button className="btn-secondary" onClick={()=>setCap(!cap)}>Captions {cap?"on":"off"}</button>
 <select aria-label="Speed" className="input" value={speed} onChange={e=>setSpeed(+e.target.value)}><option value={0.75}>0.75×</option><option value={1}>1×</option><option value={1.25}>1.25×</option><option value={1.5}>1.5×</option></select>
 {playing&&<span className="eq-bars text-indigo-500" aria-label="Voice playing"><i/><i/><i/><i/></span>}<span className="text-xs text-ink-500">60fps motion • natural neural voice • captions</span></div></div>;
}
