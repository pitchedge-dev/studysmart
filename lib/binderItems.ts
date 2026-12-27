import { type ItemKind, type SubjectTag } from "./subjectClassifier";
import { categorize, type CategoryStatus } from "./autoCategorize";
import { loadOverrides, recordCorrection } from "./categoryStore";
import { autoImageUrl, needsAutoImage } from "./autoImage";
export type BinderItem={id:string;kind:ItemKind;title:string;subject_tag:SubjectTag|null;subtopic:string;cover_image_url:string;created_at:string;category_status?:CategoryStatus;category_suggestion?:SubjectTag|null};
const KEY="studysmart-binder-items-v1";
/** History items, lazily backfilled: pre-feature SVG covers are
 *  replaced with the auto AI topic image and persisted. */
export function listBinderItems():BinderItem[]{
  try{
    const all:BinderItem[]=JSON.parse(localStorage.getItem(KEY)||"[]");
    let changed=false;
    for(const i of all){
      if(needsAutoImage(i.cover_image_url)){
        i.cover_image_url=autoImageUrl({title:i.title,subject:i.subject_tag??i.category_suggestion??"Science",kind:i.kind});
        changed=true;
      }
    }
    if(changed){try{localStorage.setItem(KEY,JSON.stringify(all));}catch{}}
    return all;
  }catch{return[];}
}
export function recordBinderItem(kind:ItemKind,title:string,text=""):BinderItem|null{
  const t=title.trim().slice(0,120); if(!t||typeof localStorage==="undefined")return null;
  const c=categorize({title:t,text,type:kind==="arena"?"arena":kind},loadOverrides());
  const item:BinderItem={id:`${kind}-${Date.now()}`,kind,title:t,subject_tag:c.status==="filed"?c.subject:null,subtopic:c.subtopic,cover_image_url:autoImageUrl({title:t,subject:c.subject??"Science",kind}),created_at:new Date().toISOString(),category_status:c.status,category_suggestion:c.subject};
  try{const all=[item,...listBinderItems().filter(i=>!(i.kind===kind&&i.title===t))].slice(0,200);localStorage.setItem(KEY,JSON.stringify(all));}catch{}
  return item;
}
export function overrideBinderItem(id:string,subject:SubjectTag){try{const all=listBinderItems().map(i=>{if(i.id!==id)return i;recordCorrection(`binder:${i.id}`,i.title,subject,i.subtopic,i.kind==="arena"?"arena":i.kind);return{...i,subject_tag:subject,category_status:"filed" as CategoryStatus,category_suggestion:subject,cover_image_url:autoImageUrl({title:i.title,subject,kind:i.kind})};});localStorage.setItem(KEY,JSON.stringify(all));}catch{}}
