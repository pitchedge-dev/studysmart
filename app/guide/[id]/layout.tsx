import {socialMetadata} from "@/lib/og";
export async function generateMetadata({params}:{params:{id:string}}){
 try{const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
 if(url&&key){const r=await fetch(`${url}/rest/v1/study_guides?id=eq.${encodeURIComponent(params.id)}&is_public=eq.true&select=topic,kind,subject_tag,cover_image_url`,{headers:{apikey:key,Authorization:`Bearer ${key}`},next:{revalidate:3600}});const rows=await r.json();const g=rows?.[0];
 if(g)return socialMetadata({title:`${g.topic} | StudySMART ${g.kind==="game"?"Battle Arena":"Study Guide"}`,description:`Study ${g.topic} with an interactive ${g.kind==="game"?"3D Battle Arena game":"study guide"} on StudySMART.`,url:`/guide/${params.id}`,image:g.cover_image_url&&/^https?:/.test(g.cover_image_url)?g.cover_image_url:undefined,subject:g.subject_tag||undefined});}}catch{}
 return socialMetadata({title:"StudySMART Study Guide",description:"Interactive study guide and 3D Battle Arena on StudySMART.",url:`/guide/${params.id}`});
}
export default function L({children}:{children:React.ReactNode}){return children;}
