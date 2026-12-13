import { autoClassifySubject, type ItemKind, type SubjectTag } from "./subjectClassifier";
import { generateItemCover } from "./itemCover";
export type BinderItem={id:string;kind:ItemKind;title:string;subject_tag:SubjectTag;subtopic:string;cover_image_url:string;created_at:string};
const KEY="studysmart-binder-items-v1";
export function listBinderItems():BinderItem[]{try{return JSON.parse(localStorage.getItem(KEY)||"[]");}catch{return[];}}
export function recordBinderItem(kind:ItemKind,title:string,text=""):BinderItem|null{
  const t=title.trim().slice(0,120); if(!t||typeof localStorage==="undefined")return null;
  const c=autoClassifySubject({title:t,text,kind});
  const item:BinderItem={id:`${kind}-${Date.now()}`,kind,title:t,subject_tag:c.subject_tag,subtopic:c.subtopic,cover_image_url:generateItemCover({title:t,subject:c.subject_tag,subtopic:c.subtopic,kind}),created_at:new Date().toISOString()};
  try{const all=[item,...listBinderItems().filter(i=>!(i.kind===kind&&i.title===t))].slice(0,200);localStorage.setItem(KEY,JSON.stringify(all));}catch{}
  return item;
}
export function overrideBinderItem(id:string,subject:SubjectTag){try{const all=listBinderItems().map(i=>i.id===id?{...i,subject_tag:subject,cover_image_url:generateItemCover({title:i.title,subject,subtopic:i.subtopic,kind:i.kind})}:i);localStorage.setItem(KEY,JSON.stringify(all));}catch{}}
