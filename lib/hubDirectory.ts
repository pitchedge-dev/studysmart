import type { SectionId } from "./navGroups";
export type HubItem={label:string;desc:string;section?:SectionId;anchor?:string;href?:string;keywords:string};
export type HubGroup={id:string;label:string;blurb:string;items:HubItem[]};
/** Task-grouped directory (Khan/Quizlet pattern: hybrid search+browse, 5 groups). */
export const HUB_GROUPS:HubGroup[]=[
{id:"learn",label:"Learn",blurb:"Make and find study material",items:[
{label:"Study Guide Generator",desc:"Notes or topic → full guide",section:"generate",anchor:"study-input",keywords:"create generate guide notes"},
{label:"Your Study Guides",desc:"Saved guides & Class Binder",section:"my-guides",keywords:"saved binder library"},
{label:"Browse",desc:"Discover published guides",section:"browse",keywords:"discover search public"},
{label:"Homework Help",desc:"Ask, calculator & writing tools",section:"homework",keywords:"homework calculator essay citation"},
{label:"Video & Research Hub",desc:"Learn from videos & sources",section:"video-hub",keywords:"video research watch"},
{label:"Daily News",desc:"Current events + quiz XP",href:"/news",keywords:"news current events"}]},
{id:"practice",label:"Practice",blurb:"Remember it before the test",items:[
{label:"Flashcards",desc:"Decks from your guides",section:"flashcards",keywords:"cards deck memorize"},
{label:"Review",desc:"Spaced review queue",section:"review",keywords:"review spaced repetition test"},
{label:"Practice Worksheets",desc:"Worksheets + answer keys",section:"generate",anchor:"practice-worksheet",keywords:"worksheet print answer key"},
{label:"60-Second Brain Dump",desc:"Recall everything fast",section:"generate",anchor:"brain-dump",keywords:"brain dump recall"},
{label:"Panic Mode",desc:"Test in 15 minutes? Start here",section:"generate",anchor:"panic-mode",keywords:"panic cram emergency test"},
{label:"Focus Timer",desc:"Pomodoro with your pet",section:"generate",anchor:"focus-timer",keywords:"timer pomodoro focus"}]},
{id:"play",label:"Play",blurb:"Compete and create",items:[
{label:"Battle Arena",desc:"Quiz battles & boss fights",section:"arena",keywords:"arena game battle quiz multiplayer"},
{label:"Music Studio",desc:"Tuner, scales & duets",section:"music",keywords:"music tuner instrument"},
{label:"Video Studio",desc:"Make explainer videos",section:"video-studio",keywords:"video create explainer"},
{label:"Friends",desc:"Friends, squads, quests, chats & invites",section:"friends",keywords:"friends pact squad quest challenge invite social chats"}]},
{id:"plan",label:"Plan",blurb:"Stay on track",items:[
{label:"My Tasks",desc:"Assignments & study pacts",section:"tasks",keywords:"tasks assignments homework due"},
{label:"Syllabus Scanner",desc:"Turn a syllabus into a plan",section:"generate",anchor:"syllabus-scanner",keywords:"syllabus plan dates"},
{label:"Study Buddy",desc:"Daily goal with a friend",section:"generate",anchor:"study-buddy",keywords:"buddy pact accountability"},
{label:"Lab Simulator",desc:"Virtual science labs",section:"generate",anchor:"lab-simulator",keywords:"lab science simulation"},
{label:"Mega-Merge",desc:"Combine guides into one",section:"generate",anchor:"mega-merge",keywords:"merge combine guides"},
{label:"Bookmarklet",desc:"Save any page to StudySMART",section:"generate",anchor:"bookmarklet",keywords:"bookmarklet import save page"}]},
{id:"helpers",label:"Everyday helpers",blurb:"Tutor, calculator & your pet — side by side",items:[
{label:"AI Tutor",desc:"Homework Help: AI Video or text, hints first",section:"homework",anchor:"homework-help",keywords:"ai tutor homework help video chat hints"},
{label:"Calculator",desc:"Graphing & scientific",section:"homework",keywords:"calculator graph math scientific"},
{label:"My Pet",desc:"Habitat, streak & outfits",section:"generate",anchor:"focus-timer",keywords:"pet mascot habitat animal egg"}]},
{id:"you",label:"You",blurb:"Progress and account",items:[
{label:"Progress",desc:"XP, streaks & mastery",section:"progress",keywords:"progress xp streak stats"},
{label:"Achievements",desc:"Badges you've earned",section:"achievements",keywords:"achievements badges trophies"},
{label:"Talk to the Founder",desc:"Fans, notes & feedback",href:"/founder",keywords:"fans founder aarav note feedback message"},
{label:"My Classroom",desc:"Teacher tasks, messages & squads",section:"tasks",anchor:"classroom",keywords:"classroom teacher tasks squads school assignments"},
{label:"Pricing",desc:"Free, Scholar, Family, School",section:"pricing",keywords:"pricing upgrade plan cost"}]},
];
export function filterHub(q:string):HubGroup[]{const s=q.trim().toLowerCase();if(!s)return HUB_GROUPS;return HUB_GROUPS.map(g=>({...g,items:g.items.filter(i=>(i.label+" "+i.desc+" "+i.keywords+" "+g.label).toLowerCase().includes(s))})).filter(g=>g.items.length)}
