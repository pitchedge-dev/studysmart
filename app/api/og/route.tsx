import {ImageResponse} from "next/og";
export const runtime="edge";
export function GET(req:Request){
 const u=new URL(req.url);
 const title=(u.searchParams.get("title")||"StudySMART").slice(0,120);
 const subject=u.searchParams.get("subject")||"";
 const colors:Record<string,string>={Science:"#065f46",Math:"#3730a3",History:"#92400e",English:"#881337"};
 const bg=colors[subject]||"#312e81";
 const head=subject?`StudySMART - ${subject}`:"StudySMART";
 // Every div: display:flex + ONE string child (satori throws
 // "Expected <div> to have explicit display:flex if it has more
 // than one child node" otherwise -> blank white OG image).
 return new ImageResponse(
  <div style={{width:"100%",height:"100%",display:"flex",flexDirection:"column",justifyContent:"space-between",padding:64,backgroundColor:bg,color:"white",fontFamily:"sans-serif"}}>
   <div style={{display:"flex",fontSize:34,fontWeight:800}}>{head}</div>
   <div style={{display:"flex",fontSize:64,fontWeight:800,lineHeight:1.1}}>{title}</div>
   <div style={{display:"flex",fontSize:28}}>{"All-in-One AI Study Platform - 3D Battle Arena - Music Studio"}</div>
  </div>,
  {width:1200,height:630,headers:{"Cache-Control":"public,max-age=86400"}});
}
