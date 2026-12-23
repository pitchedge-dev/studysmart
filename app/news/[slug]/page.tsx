import { notFound } from "next/navigation";
import NewsHub from "@/components/NewsHub";
import { getStoryBySlug } from "@/lib/newsServer";
import { socialMetadata } from "@/lib/og";
export async function generateMetadata({params}:{params:{slug:string}}){const {story:st}=await getStoryBySlug(params.slug);if(!st)return{};return socialMetadata({title:`${st.title} | StudySMART News`,description:st.summary,url:`/news/${st.slug}`,image:st.imageUrl||undefined,subject:st.category,type:"article"});}
export const revalidate=3600;
export default async function NewsPage({params}:{params:{slug:string}}){
 const {story,stories}=await getStoryBySlug(params.slug);
 if(!story)notFound();
 return <NewsHub story={story!} others={stories}/>;
}
