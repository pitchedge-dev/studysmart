import type { SectionId } from "./navGroups";
export type HubItem={label:string;desc:string;section?:SectionId;anchor?:string;href?:string;keywords:string};
export type HubGroup={id:string;label:string;blurb:string;items:HubItem[]};
/**
 * Feature catalogue (Wave 76 IA): groups mirror the seven top nav
 * sections in lib/navGroups.ts exactly — Learn, Practice, Help,
 * Create, Friends, Tasks, You — so the directory, desktop dropdowns,
 * mobile More sheet and footer sitemap all tell the same story.
 * Every feature appears once, with a one-line what-it-does.
 * lib/iaCatalogue.test.ts pins catalogue ↔ nav completeness.
 */
export const HUB_GROUPS:HubGroup[]=[
{id:"learn",label:"Learn",blurb:"Make and find study material",items:[
{label:"Study Guide Generator",desc:"Notes or a topic become a full study guide with a final test",section:"generate",anchor:"study-input",keywords:"create generate guide notes topic"},
{label:"Memorization Mode",desc:"Guide built for actually remembering it, recall-first",section:"generate",anchor:"memorize-guide",keywords:"memorize memorization remember recall"},
{label:"Your Study Guides",desc:"Saved guides and your Class Binder, all in one place",section:"my-guides",keywords:"saved binder library my guides"},
{label:"Browse Library",desc:"Public guides other students chose to share",section:"browse",keywords:"discover search public library browse"},
{label:"Video & Research Hub",desc:"Learn from videos and sources, then turn them into guides",section:"video-hub",keywords:"video research watch sources"},
{label:"Daily News",desc:"Today's news with a quiz for +50 XP",href:"/news",keywords:"news current events daily"},
{label:"Syllabus Scanner",desc:"Turn a syllabus into a dated study plan",section:"generate",anchor:"syllabus-scanner",keywords:"syllabus plan dates schedule"},
{label:"Lab Simulator",desc:"Virtual science labs you can run in the browser",section:"generate",anchor:"lab-simulator",keywords:"lab science simulation experiment"},
{label:"Mega-Merge",desc:"Combine several guides into one master guide",section:"generate",anchor:"mega-merge",keywords:"merge combine guides"},
{label:"Bookmarklet",desc:"Save any web page straight into StudySMART",section:"generate",anchor:"bookmarklet",keywords:"bookmarklet import save page"}]},
{id:"practice",label:"Practice",blurb:"Remember it before the test",items:[
{label:"Flashcards",desc:"Decks built from your own guides",section:"flashcards",keywords:"cards deck memorize flashcards"},
{label:"Review",desc:"Spaced review queue of what is due today",section:"review",keywords:"review spaced repetition due test"},
{label:"Practice Worksheets",desc:"Printable worksheets with answer keys",section:"generate",anchor:"practice-worksheet",keywords:"worksheet print answer key notability"},
{label:"60-Second Brain Dump",desc:"Recall everything you know, fast, against the clock",section:"generate",anchor:"brain-dump",keywords:"brain dump recall timer"},
{label:"Panic Mode",desc:"Test in 15 minutes? Cram the essentials here",section:"generate",anchor:"panic-mode",keywords:"panic cram emergency test soon"},
{label:"Focus Timer",desc:"Pomodoro focus sessions with your pet nearby",section:"generate",anchor:"focus-timer",keywords:"timer pomodoro focus"},
{label:"Battle Arena",desc:"Quiz battles, boss fights, coins and a shop",section:"arena",keywords:"arena game battle quiz multiplayer coins gimkit"},
{label:"Infinite Practice",desc:"Endless questions on one topic until it sticks",section:"arena",anchor:"infinite-practice",keywords:"infinite endless practice questions"}]},
{id:"help",label:"Help",blurb:"Tutor, calculator and your pet",items:[
{label:"AI Tutor",desc:"Talk it through on AI Video or type in AI Text — hints first, never just the answer",section:"homework",keywords:"homework tutor ai video text help ask question cheat"},
{label:"Calculator",desc:"Graphing and scientific calculator, no extra subscription",section:"homework",keywords:"calculator graph math scientific desmos"},
{label:"My Pet",desc:"Your study pet — egg, habitat, streaks and outfits; it never dies",section:"generate",anchor:"focus-timer",keywords:"pet mascot habitat animal egg streak"},
{label:"Roast My Essay",desc:"Honest, funny feedback on your draft",section:"homework",keywords:"essay roast writing feedback"},
{label:"Thesis Outliner",desc:"Turn a rough idea into a thesis and outline",section:"homework",keywords:"thesis outline essay structure"},
{label:"Citation Builder",desc:"Correct citations without the headache",section:"homework",keywords:"citation bibliography mla apa"},
{label:"Memory Tricks",desc:"Mnemonics that make hard facts stick",section:"homework",keywords:"mnemonic memory trick remember"},
{label:"Roleplay Café",desc:"Practise a language by chatting in character",section:"homework",keywords:"language roleplay spanish french speaking"}]},
{id:"create",label:"Create",blurb:"Music and video studios",items:[
{label:"Music Studio",desc:"Practice for your instrument and level — tuner, scales, duets",section:"music",keywords:"music tuner instrument practice violin piano flute"},
{label:"Smart Tuner",desc:"Tune your instrument with your microphone",section:"music",anchor:"music-tuner",keywords:"tuner tune pitch microphone"},
{label:"Sight-Reading Challenge",desc:"Read new music against the clock",section:"music",anchor:"music-sight-reading",keywords:"sight reading sheet music challenge"},
{label:"Video Studio",desc:"Make your own explainer videos",section:"video-studio",keywords:"video create explainer make"}]},
{id:"friends",label:"Friends",blurb:"Study together, not alone",items:[
{label:"Friends",desc:"Your friends, squads, group chats and challenges",section:"friends",keywords:"friends pact social squads chat"},
{label:"Study Buddy & Pacts",desc:"A daily goal you keep with a friend",section:"generate",anchor:"study-buddy",keywords:"buddy pact accountability daily goal"},
{label:"Squads & Pact",desc:"Study squads and your daily pact with a friend",section:"friends",anchor:"friends-squads",keywords:"squads pact accountability daily goal"},
{label:"Messages",desc:"Group chats with your accepted friends",section:"friends",anchor:"friends-messages",keywords:"messages chat group friends"},
{label:"Quests & Challenges",desc:"Friend quests and head-to-head challenges",section:"friends",anchor:"friends-quests",keywords:"quests challenges compete friends"},
{label:"Class Leaderboard",desc:"Opt-in leaderboard for your class",section:"friends",anchor:"friends-leaderboard",keywords:"leaderboard class ranking opt in"},
{label:"Invite a Friend",desc:"You both get a free Scholar week",section:"friends",anchor:"friends-invite",keywords:"invite referral friend scholar week"}]},
{id:"tasks",label:"Tasks",blurb:"What to do next, and school",items:[
{label:"My Tasks",desc:"Assignments from your teachers and your study pacts",section:"tasks",keywords:"tasks assignments homework due teacher"},
{label:"Your Path",desc:"Map of what you have mastered and what to fix next",section:"generate",anchor:"your-path",keywords:"path progress mastered weak topics map"},
{label:"My Classroom",desc:"Teacher tasks, messages and study squads",section:"tasks",anchor:"classroom",keywords:"classroom teacher tasks squads school assignments"},
{label:"Teacher Demo",desc:"60-second tour for teachers, no sign-up",href:"/demo",keywords:"teacher demo tour school try"},
{label:"For Schools",desc:"StudySMART for whole schools and districts",href:"/schools",keywords:"schools pricing pilot district teachers"}]},
{id:"you",label:"You",blurb:"Progress, account and about",items:[
{label:"Progress",desc:"XP, streaks and mastery across subjects",section:"progress",keywords:"progress xp streak stats mastery"},
{label:"Achievements",desc:"Badges you have earned so far",section:"achievements",keywords:"achievements badges trophies"},
{label:"What's New",desc:"New features the moment they go live",href:"/whats-new",keywords:"whats new changelog updates features newsletter"},
{label:"Pricing",desc:"Free, Scholar, Family and School plans",section:"pricing",keywords:"pricing upgrade plan cost scholar family"},
{label:"Talk to the Founder",desc:"Notes and feedback straight to Aarav",href:"/founder",keywords:"fans founder aarav note feedback message"},
{label:"All Features",desc:"Search everything StudySMART can do",href:"/features",keywords:"all features directory search everything sitemap"}]},
];
export function filterHub(q:string):HubGroup[]{const s=q.trim().toLowerCase();if(!s)return HUB_GROUPS;return HUB_GROUPS.map(g=>({...g,items:g.items.filter(i=>(i.label+" "+i.desc+" "+i.keywords+" "+g.label).toLowerCase().includes(s))})).filter(g=>g.items.length)}
