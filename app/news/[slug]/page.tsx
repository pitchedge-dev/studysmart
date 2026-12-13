import { notFound } from "next/navigation";
import NewsHub from "@/components/NewsHub";
import { getStories } from "@/lib/newsServer";
export const revalidate=3600;
export default async function NewsPage({params}:{params:{slug:string}}){
 const stories=await getStories();const story=stories.find(s=>s.slug===params.slug);
 if(!story)notFound();
 return <NewsHub story={story!} others={stories}/>;
}
