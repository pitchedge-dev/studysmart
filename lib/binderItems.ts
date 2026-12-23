import { autoClassifySubject, type ItemKind, type SubjectTag } from "./subjectClassifier";
import { autoImageUrl, needsAutoImage } from "./autoImage";
export type BinderItem={id:string;kind:ItemKind;title:string;subject_tag:SubjectTag;subtopic:string;cover_image_url:string;created_at:string};
const KEY="studysmart-binder-items-v1";
/** History items, lazily backfilled: pre-feature SVG covers are
 *  replaced with the auto AI topic image and persisted. */
export function listBinderItems():BinderItem[]{
  try{
    const all:BinderItem[]=JSON.parse(localStorage.getItem(KEY)||"[]");
    let changed=false;
    for(const i of all){
      if(needsAutoImage(i.cover_image_url)){
        i.cover_image_url=autoImageUrl({title:i.title,subject:i.subject_tag,kind:i.kind});
        changed=true;
      }
    }
    if(changed){try{localStorage.setItem(KEY,JSON.stringify(all));}catch{}}
    return all;
  }catch{return[];}
}
export function recordBinderItem(kind:ItemKind,title:string,text=""):BinderItem|null{
  const t=title.trim().slice(0,120); if(!t||typeof localStorage==="undefined")return null;
  const c=autoClassifySubject({title:t,text,kind});
  const item:BinderItem={id:`${kind}-${Date.now()}`,kind,title:t,subject_tag:c.subject_tag,subtopic:c.subtopic,cover_image_url:autoImageUrl({title:t,subject:c.subject_tag,kind}),created_at:new Date().toISOString()};
  try{const all=[item,...listBinderItems().filter(i=>!(i.kind===kind&&i.title===t))].slice(0,200);localStorage.setItem(KEY,JSON.stringify(all));}catch{}
  return item;
}
export function overrideBinderItem(id:string,subject:SubjectTag){try{const all=listBinderItems().map(i=>i.id===id?{...i,subject_tag:subject,cover_image_url:autoImageUrl({title:i.title,subject,kind:i.kind})}:i);localStorage.setItem(KEY,JSON.stringify(all));}catch{}}
