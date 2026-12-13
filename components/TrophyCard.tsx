"use client";
export default function TrophyCard({title,score,detail}:{title:string;score:string;detail?:string}){
 const save=()=>{const c=document.createElement("canvas");c.width=1200;c.height=630;const x=c.getContext("2d")!;const g=x.createLinearGradient(0,0,1200,630);g.addColorStop(0,"#4f46e5");g.addColorStop(1,"#0f172a");x.fillStyle=g;x.fillRect(0,0,1200,630);x.fillStyle="#fbbf24";x.font="120px sans-serif";x.fillText("🏆",80,190);x.fillStyle="white";x.font="bold 54px sans-serif";x.fillText(title.slice(0,38),80,310);x.font="bold 110px sans-serif";x.fillText(score,80,450);x.font="32px sans-serif";x.globalAlpha=.85;if(detail)x.fillText(detail.slice(0,60),80,510);x.fillText("Made with StudySMART",80,575);const a=document.createElement("a");a.download="studysmart-trophy.png";a.href=c.toDataURL("image/png");a.click();};
 return <button type="button" className="btn-secondary" onClick={save}>🏆 Save Trophy Card</button>;
}
