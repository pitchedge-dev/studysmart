import type { SectionId } from "./navGroups";
export type HubItem={label:string;desc:string;section?:SectionId;anchor?:string;href?:string;keywords:string};
export type HubGroup={id:string;label:string;blurb:string;items:HubItem[]};
/**
 * Feature catalogue (Wave 76 IA, Wave 91 consistency pass): groups,
 * labels and order mirror lib/navGroups.ts exactly — Learn,
 * Practice, Study Tools, Create, Friends, Tasks, You — so the directory,
 * desktop dropdowns, mobile More sheet, footer sitemap and search
 * all tell the same story with the same names. Every nav feature
 * appears once, with a one-line what-it-does and a destination that
 * lands on the exact tool (section + anchor, ?tool= for homework
 * sub-tools, ?action=open-calculator for the floating calculator).
 * lib/iaCatalogue.test.ts pins catalogue ↔ nav completeness.
 */
export const HUB_GROUPS:HubGroup[]=[
{id:"home",label:"Home",blurb:"Start here — your day at a glance",items:[
{label:"Home",desc:"Your day at a glance — streak, path and what's next",section:"home",keywords:"home start dashboard today"},
{label:"Exam Countdown",desc:"Day-by-day plan to your test date",section:"home",anchor:"exam-countdown",keywords:"exam countdown test date plan"},
{label:"Your Path",desc:"Map of what you have mastered and what to fix next",section:"home",anchor:"your-path",keywords:"path progress mastered weak topics map"}]},
{id:"learn",label:"Study Guides",blurb:"Guides, flashcards & review",items:[
{label:"Make a Study Guide",desc:"Notes or a topic become a full study guide with a final test",section:"generate",anchor:"study-input",keywords:"create generate guide notes topic study hub"},
{label:"Your Study Guides",desc:"Saved guides and your Class Binder, all in one place",section:"my-guides",keywords:"saved binder library my guides"},
{label:"Browse Library",desc:"Public guides other students chose to share, with likes and views",section:"browse",keywords:"discover search public library browse"},
{label:"Flashcards",desc:"Decks built from your own guides",section:"flashcards",keywords:"cards deck memorize flashcards"},
{label:"Review",desc:"Spaced review queue of what is due today",section:"review",keywords:"review spaced repetition due test"},
{label:"Video & Research Hub",desc:"Learn from videos and sources, then turn them into guides",section:"video-hub",keywords:"video research watch sources"},
{label:"Daily News",desc:"Today's news with a quiz for +50 coins",href:"/news",keywords:"news current events daily"},
{label:"All Features",desc:"Search everything StudySMART can do",href:"/features",keywords:"all features directory search everything sitemap"},

{label:"Mega-Merge",desc:"Combine several guides into one master guide",section:"generate",anchor:"mega-merge",keywords:"merge combine guides"}]},
{id:"practice",label:"Battle Arena",blurb:"Quiz battles & live rooms",items:[
{label:"Infinite Practice",desc:"Endless questions on one topic until it sticks",section:"arena",anchor:"infinite-practice",keywords:"infinite endless practice questions"},
{label:"60-Second Brain Dump",desc:"Recall everything you know, fast, against the clock",section:"arena",anchor:"brain-dump",keywords:"brain dump recall timer"},
{label:"Worksheets",desc:"Printable worksheets with answer keys",section:"arena",anchor:"practice-worksheet",keywords:"worksheet print answer key notability"},
{label:"Battle Arena",desc:"Quiz battles, boss fights, coins and a shop",section:"arena",keywords:"arena game battle quiz multiplayer coins gimkit"},
{label:"Co-Op Relay",desc:"Team relay battles in Battle Arena",section:"arena",keywords:"arena coop relay team multiplayer"},
{label:"60-Second Blitz",desc:"As many correct answers as you can in a minute",section:"arena",keywords:"arena blitz speed timer"},
{label:"Multiplayer",desc:"Battle classmates live in Battle Arena",section:"arena",keywords:"arena multiplayer live class"},
{label:"Bounty Hunter",desc:"Hunt bounties on correct answers in Battle Arena",section:"arena",keywords:"arena bounty hunter coins"},
{label:"Boss Battle",desc:"Take down a boss with correct answers",section:"arena",keywords:"arena boss battle fight"},
{label:"Tournament Bracket",desc:"Bracket-style Battle Arena tournament",section:"arena",keywords:"arena tournament bracket"}]},
{id:"help",label:"Homework",blurb:"AI Tutor, Calculator & homework helpers",items:[
{label:"AI Tutor",desc:"Talk it through on AI Video or type in AI Text — hints first, never just the answer",section:"homework",keywords:"homework tutor ai video text help ask question assistant"},
{label:"Calculator",desc:"Graphing and scientific calculator, opens anywhere",href:"/?action=open-calculator",keywords:"calculator graph math scientific desmos"},
{label:"Video Generation Studio",desc:"Turn a topic into a narrated explainer video, inside Homework",href:"/?section=homework&tool=video-studio",keywords:"video generation studio explainer make homework"},
{label:"Research Help",desc:"Real sources, cited summary, outline to write from",href:"/?section=homework&tool=research",keywords:"research sources citations bibliography project essay facts"},
{label:"Roast My Essay",desc:"Honest, funny feedback on your draft",href:"/?section=homework&tool=roast-essay",keywords:"essay roast writing feedback"},
{label:"Thesis Outliner",desc:"Turn a rough idea into a thesis and outline",href:"/?section=homework&tool=thesis",keywords:"thesis outline essay structure"},
{label:"Citation Builder",desc:"Correct citations without the headache",href:"/?section=homework&tool=citation",keywords:"citation bibliography mla apa"},
{label:"Memory Tricks",desc:"Mnemonics that make hard facts stick",href:"/?section=homework&tool=mnemonics",keywords:"mnemonic memory trick remember"},
{label:"Step-by-Step Scratchpad",desc:"Work through maths and science line by line, checked as you go",href:"/?section=homework&tool=scratchpad",keywords:"scratchpad step by step maths working"},
{label:"Word Problem Translator",desc:"Turn word problems into equations you can solve",href:"/?section=homework&tool=word-problem",keywords:"word problem translate equation"},
{label:"Code Bug Hunter",desc:"Find and fix bugs in your code, hint by hint",href:"/?section=homework&tool=bug-hunter",keywords:"code bug debug programming"},
{label:"Source Decoder",desc:"Understand primary sources and historical documents",href:"/?section=homework&tool=source-decode",keywords:"source decoder history document primary"},
{label:"Unit Converter",desc:"Convert units without the arithmetic slips",href:"/?section=homework&tool=unit-conversion",keywords:"unit converter convert measurement"},
{label:"Roleplay Café",desc:"Practise a language by chatting in character",href:"/?section=homework&tool=roleplay",keywords:"language roleplay spanish french speaking"},
{label:"Lab Graph Builder",desc:"Graph lab results properly for science reports",href:"/?section=homework&tool=lab-graph",keywords:"lab graph science report chart"},
{label:"Lab Simulator",desc:"Virtual science labs you can run in the browser",section:"homework",anchor:"lab-simulator",keywords:"lab science simulation experiment"},
{label:"Bookmarklet",desc:"Save any web page straight into StudySMART",section:"homework",anchor:"bookmarklet",keywords:"bookmarklet import save page"},
]},
{id:"music",label:"Music",blurb:"Music studio & practice tools",items:[
{label:"Instrument Finder",desc:"Search every instrument and open its page for your level — fingerings, mouth and hand positions",section:"music",keywords:"instrument search finder cello saxophone tabla fingering embouchure"},
{label:"Music Studio",desc:"Practice for your instrument and level — tuner, scales, duets",section:"music",keywords:"music tuner instrument practice violin piano flute"},
{label:"Smart Tuner",desc:"Tune your instrument with your microphone",section:"music",anchor:"music-tuner",keywords:"tuner tune pitch microphone"},
{label:"Sight-Reading Challenge",desc:"Read new music against the clock",section:"music",anchor:"music-sight-reading",keywords:"sight reading sheet music challenge"},
{label:"Warmup & Scale Builder",desc:"Warmups and scales matched to your level",section:"music",anchor:"music-warmup",keywords:"warmup scales practice music"},
{label:"Tricky Measure Loop",desc:"Loop the hard bars until they are easy",section:"music",anchor:"music-tricky-loop",keywords:"tricky measure loop practice music"},
{label:"Duet Accompaniment",desc:"Play along with an accompaniment track",section:"music",anchor:"music-duet",keywords:"duet accompaniment play along music"},
]},
{id:"video",label:"Video Studio",blurb:"Make study videos",items:[
{label:"Video Studio",desc:"Make your own explainer videos",section:"video-studio",keywords:"video create explainer make"}]},
{id:"friends",label:"Friends",blurb:"Friends, chats & squads",items:[
{label:"Quests & Challenges",desc:"Friend quests and head-to-head challenges",section:"friends",anchor:"friends-quests",keywords:"quests challenges compete friends"},
{label:"My Friends",desc:"Your friends, squads, group chats and challenges",section:"friends",keywords:"friends pact social squads chat"},
{label:"Invite to Join (free Scholar week)",desc:"Send a join link — you both get a week of Scholar free",section:"friends",anchor:"friends-invite",keywords:"referral join scholar free week invite link"},
{label:"Squads & Pact",desc:"Study squads and your daily pact with a friend",section:"friends",anchor:"friends-squads",keywords:"squads pact accountability daily goal"},
{label:"Messages",desc:"Group chats with your accepted friends",section:"friends",anchor:"friends-messages",keywords:"messages chat group friends"},
{label:"Class Leaderboard",desc:"Opt-in leaderboard for your class",section:"friends",anchor:"friends-leaderboard",keywords:"leaderboard class ranking opt in"},
{label:"Invite a Friend",desc:"You both get a free Scholar week",section:"friends",anchor:"friends-invite",keywords:"invite referral friend scholar week"}]},
{id:"pet",label:"My Pet",blurb:"Your pet, its home & store",items:[
{label:"My Pet",desc:"Your study pet — egg, 3D habitat, streaks and outfits; it never dies",section:"pet",keywords:"pet mascot habitat animal egg streak 3d"}]},
{id:"focus",label:"Focus Timer",blurb:"Timed focus, coins while you study",items:[
{label:"Panic Mode",desc:"Test in 15 minutes? Cram the essentials here",section:"focus",anchor:"panic-mode",keywords:"panic cram emergency test soon"},
{label:"Focus Timer",desc:"Simple timed focus sessions that earn coins",section:"focus",keywords:"timer pomodoro focus coins"}]},
{id:"tasks",label:"My Plan",blurb:"Your plan & tasks",items:[
{label:"My Tasks",desc:"Your Path plan, plus teacher work for school accounts",section:"tasks",keywords:"tasks assignments homework due teacher path"},
{label:"My Classroom",desc:"Teacher tasks, messages and study squads",section:"tasks",anchor:"classroom",keywords:"classroom teacher tasks squads school assignments"},
{label:"Syllabus Scanner",desc:"Turn a syllabus into a dated study plan",section:"tasks",anchor:"syllabus-scanner",keywords:"syllabus plan dates schedule"}]},
{id:"you",label:"Profile",blurb:"Progress, badges & settings",items:[
{label:"My Profile",desc:"Your public profile, followers and badges",href:"/profile/me",keywords:"profile followers badges public"},
{label:"Help Center",desc:"Answers, common issues and contact the founder",href:"/help-center",keywords:"help support contact bug issue"},
{label:"Progress",desc:"coins, streaks and mastery across subjects",section:"progress",keywords:"progress xp streak stats mastery"},
{label:"Achievements",desc:"Badges you have earned so far",section:"achievements",keywords:"achievements badges trophies"},
{label:"What's New",desc:"New features the moment they go live",href:"/whats-new",keywords:"whats new changelog updates features newsletter"},
{label:"Pricing — Free vs Scholar",desc:"Free, Scholar, Family and School plans compared",section:"pricing",keywords:"pricing upgrade plan cost scholar family"},
{label:"Teacher Demo (60 seconds)",desc:"60-second tour for teachers, no sign-up",href:"/demo",keywords:"teacher demo tour school try"},
{label:"For Schools — school plans & pilot",desc:"StudySMART for whole schools and districts",href:"/schools",keywords:"schools pricing pilot district teachers"},
{label:"About the Founder",desc:"Meet Aarav, the 8th grader who built StudySMART",href:"/founder",keywords:"founder aarav about story built"},
{label:"Talk to the Founder",desc:"Notes and feedback straight to Aarav",href:"/founder#note",keywords:"fans founder aarav note feedback message"}]},
];
export function filterHub(q:string):HubGroup[]{const s=q.trim().toLowerCase();if(!s)return HUB_GROUPS;return HUB_GROUPS.map(g=>({...g,items:g.items.filter(i=>(i.label+" "+i.desc+" "+i.keywords+" "+g.label).toLowerCase().includes(s))})).filter(g=>g.items.length)}
