/**
 * Wave 98 — Help Center content + search.
 *
 * Structure researched from Google Help / Khan Academy / Duolingo
 * support: search first, popular articles, problem-based categories
 * (not internal team names), short step articles, status, then
 * contact. Every answer describes real StudySMART behaviour —
 * including honest limits (checkout off, Google sign-in not
 * connected yet). No invented policies.
 */

export type HelpCategoryId =
  | "account"
  | "codes-plans"
  | "guides"
  | "arena"
  | "pet"
  | "friends"
  | "music"
  | "schools"
  | "billing"
  | "privacy"
  | "technical";

export type HelpCategory = {
  id: HelpCategoryId;
  label: string;
  blurb: string;
};

export const HELP_CATEGORIES: HelpCategory[] = [
  { id: "account", label: "Account & sign-in", blurb: "Signing in, passwords, your profile" },
  { id: "codes-plans", label: "Codes & plans", blurb: "Access codes, Free limits, Scholar & Family" },
  { id: "guides", label: "Study guides", blurb: "Generating, questions, saving, publishing" },
  { id: "arena", label: "Battle Arena", blurb: "Games, joining, coins, two players" },
  { id: "pet", label: "Pet, store & coins", blurb: "Your pet, streaks, accessories" },
  { id: "friends", label: "Friends & messaging", blurb: "Friends, squads, chats, invites" },
  { id: "music", label: "Music Studio", blurb: "Instruments, practice, previews" },
  { id: "schools", label: "Schools & teachers", blurb: "Pilots, classrooms, teacher tools" },
  { id: "billing", label: "Billing", blurb: "Prices, checkout status, refunds" },
  { id: "privacy", label: "Privacy & safety", blurb: "What's public, reporting, parents" },
  { id: "technical", label: "Technical & bugs", blurb: "Things not loading, reporting a bug" },
];

export type HelpArticle = {
  id: string;
  category: HelpCategoryId;
  title: string;
  /** Extra search words a student might type. */
  keywords: string;
  popular?: boolean;
  /** Short answer first, then steps. Plain text paragraphs. */
  body: string[];
  /** Optional in-site link that helps. */
  link?: { label: string; href: string };
};

export const HELP_ARTICLES: HelpArticle[] = [
  // ---- Account & sign-in
  {
    id: "cant-sign-in",
    category: "account",
    title: "I can't sign in",
    keywords: "login password email locked forgot",
    popular: true,
    body: [
      "Use the same email you signed up with — accounts are tied to that email, and a different email creates a different, empty account.",
      "If the password is rejected, use the password-reset option on the sign-in form and check spam/junk for the reset email. Reset links expire, so use the newest one.",
      "Still stuck? Send a bug report below with the email you used (never your password) and the exact error message you saw.",
    ],
  },
  {
    id: "google-sign-in",
    category: "account",
    title: "Can I sign in with Google?",
    keywords: "google sso oauth gmail button",
    body: [
      "Not yet. The Google button honestly says it isn't connected — Google sign-in needs a parent to finish the provider setup, and we won't fake it.",
      "Email + password sign-in works fully in the meantime, and your account, guides and pet are all saved to it.",
    ],
  },
  {
    id: "change-grade-avatar",
    category: "account",
    title: "Change my grade level or avatar",
    keywords: "grade avatar profile picture settings",
    body: [
      "Open You → Your Account. Grade level and avatar live there and save to your account immediately.",
      "Your pet is your logo across the site — changing your pet is done in the My Pet section, and it updates everywhere.",
    ],
  },
  // ---- Codes & plans
  {
    id: "redeem-code",
    category: "codes-plans",
    title: "Where do I enter a code?",
    keywords: "redeem access code scholar family student teacher qr",
    popular: true,
    body: [
      "Open You → Your Account and use the Redeem box, or scan the QR code you were given — it opens the redeem page with the code filled in.",
      "Codes are checked on the server before anything is granted. If a code is rejected, check for typos (codes are not case-sensitive) and that it hasn't already been used or expired.",
      "No valid code simply means you stay on the Free plan — nothing breaks.",
    ],
  },
  {
    id: "free-limits",
    category: "codes-plans",
    title: "What does the Free plan include?",
    keywords: "free limits guides per week homework arena caps",
    popular: true,
    body: [
      "Free includes 2 study guides per week, 4 Homework Helper problems per day, 10 Battle Arena games per week, and 1 AI Video + 1 Music preview. Weekly limits reset on Monday.",
      "Scholar ($5.99/month or $49.99/year), Family ($9.99/month or $89.99/year) and School plans raise or remove these limits.",
    ],
    link: { label: "See plans", href: "/upgrade-pricing" },
  },
  {
    id: "school-code",
    category: "codes-plans",
    title: "I have one school code — what do I do with it?",
    keywords: "school code pilot reveal administration tech teacher student",
    body: [
      "Enter the one school code on the school activation page. It reveals your school's four codes — Administration, Tech Department, Teacher and Student — and each person signs up with their own.",
      "The 30-day pilot clock starts when the first of those codes is activated, not when you look at them, so there's no rush.",
    ],
    link: { label: "Activate your school", href: "/schools-partner" },
  },
  // ---- Guides
  {
    id: "guide-failed",
    category: "guides",
    title: "My guide failed to generate or came out short",
    keywords: "generate error failed questions short timeout retry",
    popular: true,
    body: [
      "Guides are generated fresh every time by AI services. If every service is busy, StudySMART shows an honest error and queues a retry — it never invents a fake guide.",
      "Try again in a minute, or shorten very long notes. A full guide has at least 20 questions; if yours has fewer, regenerate — that is below our bar.",
    ],
  },
  {
    id: "guide-inputs",
    category: "guides",
    title: "What can I turn into a guide?",
    keywords: "notes photo textbook voice record upload pdf topic",
    body: [
      "A topic, your typed or pasted notes, a photo of a textbook page, or a voice note of you explaining — all in the generate-a-guide section.",
      "Extracted or transcribed text is shown to you editable before generating, so you can fix anything misread. Nothing is guessed silently.",
    ],
  },
  {
    id: "publish-guide",
    category: "guides",
    title: "Publishing a guide to Browse",
    keywords: "publish public browse share private",
    body: [
      "Publishing makes a guide or game public in Browse — anyone can view it. Private guides are never shown to anyone else.",
      "Don't publish anything with personal information in it. Published items pass a quality and personal-info check first.",
    ],
    link: { label: "Browse public guides", href: "/browse" },
  },
  // ---- Arena
  {
    id: "arena-join",
    category: "arena",
    title: "Joining a Battle Arena game",
    keywords: "join live room code multiplayer class",
    body: [
      "Use Join Battle Arena at the top of the Arena section and enter the room code from your teacher or friend.",
      "To make your own: Generate a Battle Arena, pick a game type, enter your topic, choose one of the three generated options, and the full game opens full screen.",
    ],
  },
  {
    id: "arena-coins",
    category: "arena",
    title: "How do Arena coins work?",
    keywords: "coins earn spend shop banked balance",
    body: [
      "Coins you earn in Arena games are banked to your pet's store balance when the game ends — the finish screen shows how many were banked.",
      "Spend them in My Pet → Store on clothing, accessories and habitat items. Coins are earned by playing; they can't be bought with real money.",
    ],
  },
  {
    id: "arena-two-player",
    category: "arena",
    title: "Two players on one device",
    keywords: "2 player pass play same device friend",
    body: [
      "Pick \"2 Players — Pass & Play\" as the game type. Players take turns on the same device — the game tells you when to pass it — and both players get every round.",
      "Highest score wins; a tie goes to sudden death.",
    ],
  },
  // ---- Pet
  {
    id: "pet-basics",
    category: "pet",
    title: "How does my pet work?",
    keywords: "pet egg hatch streak logo species choose",
    popular: true,
    body: [
      "At a 1-day streak you choose your pet species. That one pet is your logo everywhere, lives in its 3D habitat, wears what you buy in the store, and grows as your streak grows.",
      "Your pet never dies. Missing days makes it sleepy, not gone — study again and it perks back up. A streak freeze protects your streak on a missed day.",
    ],
  },
  {
    id: "pet-store",
    category: "pet",
    title: "Buying and equipping pet items",
    keywords: "store accessories clothing equip coins buy",
    body: [
      "Open My Pet → Store. Buying an item equips it straight away; tap equip/put away to change what's worn. Equipped items show on your pet in its habitat.",
      "If you don't have enough coins, the store shows the exact shortfall and how to earn more in Battle Arena.",
    ],
  },
  {
    id: "streak-lost",
    category: "pet",
    title: "I lost my streak",
    keywords: "streak reset missed day freeze shield",
    body: [
      "Streaks count days you actually study. A streak freeze/shield covers a missed day if you have one ready.",
      "If your streak reset anyway, it restarts from your next study day — your pet, coins and guides are untouched.",
    ],
  },
  // ---- Friends
  {
    id: "invite-friend",
    category: "friends",
    title: "Inviting friends (you both get Scholar)",
    keywords: "invite referral link code scholar week reward",
    popular: true,
    body: [
      "Friends → Invite gives you a personal link and code. When a friend signs up with it and does their first real study action, you both get 7 days of Scholar free.",
      "Up to 4 rewarded invites per 30 days. Inviting yourself doesn't count.",
    ],
  },
  {
    id: "messaging-rules",
    category: "friends",
    title: "Who can I message?",
    keywords: "message chat dm friends squad teacher safety",
    body: [
      "Messaging is for your friends, squad/classmates and teachers — not strangers. If a message won't send, check you're signed in and still connected to that person.",
      "Never share passwords, your home address, or personal photos in chat. Report anything that feels wrong with the bug/safety form below and tell a parent or teacher.",
    ],
  },
  {
    id: "leaderboard",
    category: "friends",
    title: "Class leaderboard privacy",
    keywords: "leaderboard opt in rank class weekly",
    body: [
      "The class leaderboard is opt-in and off by default. Only classmates who opted in appear, shown as first name + last initial, ranked by this week's real study activity. It resets every Monday.",
      "Opting out removes you immediately.",
    ],
  },
  // ---- Music
  {
    id: "music-start",
    category: "music",
    title: "Getting started in Music Studio",
    keywords: "music instrument tuner scales practice onboarding",
    body: [
      "First time in, Music Studio asks your instrument, experience and goal, and saves them to your account so practice matches your level.",
      "The Free plan includes 1 Music preview; Scholar and school plans include more.",
    ],
  },
  {
    id: "music-mic",
    category: "music",
    title: "The tuner/practice can't hear me",
    keywords: "microphone mic permission tuner pitch camera",
    body: [
      "Allow microphone access when your browser asks — if you blocked it, re-enable it in your browser's site settings for StudySMART, then reload.",
      "A quiet room and holding your instrument near the mic helps pitch detection a lot.",
    ],
  },
  // ---- Schools
  {
    id: "school-pilot",
    category: "schools",
    title: "How the free 30-day school pilot works",
    keywords: "pilot school 30 days free activate codes",
    body: [
      "Your school gets one school code. Entering it reveals the Administration, Tech, Teacher and Student codes; the 30 days start at first activation.",
      "After the pilot, the Founding Schools rate is $299/month or $2,999/year for unlimited school-wide access — only if the school chooses to continue.",
    ],
    link: { label: "For Schools", href: "/schools" },
  },
  {
    id: "teacher-tasks",
    category: "schools",
    title: "Teacher tasks and classrooms",
    keywords: "teacher tasks classroom assign students class code",
    body: [
      "Teacher tasks and classroom tools appear for school-linked teacher accounts. Students join with their class/school code and see tasks in the Tasks section.",
      "Individual (non-school) accounts don't see teacher blocks — that's intentional, not a bug.",
    ],
    link: { label: "Teacher demo (60 seconds)", href: "/demo" },
  },
  // ---- Billing
  {
    id: "checkout-status",
    category: "billing",
    title: "Can I pay for Scholar right now?",
    keywords: "pay checkout stripe card buy subscribe price",
    popular: true,
    body: [
      "Honestly: card checkout is not switched on yet. StudySMART is free to start with no card, and plans are currently unlocked with access codes (school, family, referral and trial codes).",
      "Prices when checkout opens: Scholar $5.99/month or $49.99/year; Family $9.99/month or $89.99/year; School $299/month or $2,999/year. Nobody will be charged without a parent-approved checkout.",
    ],
    link: { label: "See plans", href: "/upgrade-pricing" },
  },
  {
    id: "refunds",
    category: "billing",
    title: "Refunds and cancellations",
    keywords: "refund cancel charge money back",
    body: [
      "Because checkout isn't live, there are no StudySMART card charges to refund right now. If you ever see a charge you don't recognise, tell a parent and contact us below with the date and amount — never card numbers.",
    ],
  },
  // ---- Privacy
  {
    id: "whats-public",
    category: "privacy",
    title: "What's public and what stays private?",
    keywords: "privacy public private data publish profile",
    body: [
      "Your guides, progress and pet are private to your account unless you publish a guide/game to Browse or opt in to things like the class leaderboard.",
      "Reviews shown on the site are from real verified accounts — nobody is paid or prompted to write a positive one.",
    ],
  },
  {
    id: "report-safety",
    category: "privacy",
    title: "Reporting something unsafe",
    keywords: "report abuse safety bullying block parent",
    body: [
      "Tell a parent or teacher first if anything feels unsafe. Then use the report form below — describe what happened and where; don't include passwords or personal photos.",
      "If you ever feel in crisis, call or text 988 (US) or tell a trusted adult right away.",
    ],
  },
  // ---- Technical
  {
    id: "page-broken",
    category: "technical",
    title: "A page looks broken or won't load",
    keywords: "bug broken loading blank refresh cache phone layout",
    popular: true,
    body: [
      "Refresh once — new versions deploy often, and a stale tab is the most common cause. On a phone, also try closing and reopening the tab.",
      "If it still looks wrong, send a bug report below. It automatically includes your browser and screen size, which is exactly what we need to reproduce it.",
    ],
  },
  {
    id: "ai-slow",
    category: "technical",
    title: "AI is slow or says it's busy",
    keywords: "slow ai busy error retry queue tutor homework",
    body: [
      "Every AI section has several backup services. If all are busy you get an honest error and a queued retry rather than a made-up answer.",
      "Check the live AI status at the top of this page — if services show degraded, waiting a few minutes usually fixes it.",
    ],
  },
  {
    id: "offline",
    category: "technical",
    title: "Using StudySMART offline",
    keywords: "offline no internet saved guides download",
    body: [
      "Guides you save for offline stay readable without a connection, including flashcards and quiz from the saved copy.",
      "Generating new guides, Arena live rooms and messaging need an internet connection.",
    ],
  },
];

export function categoryOf(id: HelpCategoryId): HelpCategory {
  return HELP_CATEGORIES.find((c) => c.id === id) ?? HELP_CATEGORIES[0];
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Search articles the way Google/Khan help search behaves.
 * Wave 102 tightening: whole-word matches in the strong fields
 * (title / keywords / category) are what qualify an article — a
 * passing body mention no longer drags unrelated articles in
 * ("pet" used to return account + privacy articles that merely
 * mention the pet). Body matches only fill in when nothing strong
 * matches, so natural-language queries still find an answer.
 * Title matches rank first, popular breaks ties. Empty query
 * returns popular articles.
 */
function wordMatch(haystack: string, word: string): boolean {
  return haystack
    .split(" ")
    .some((token) => token === word || (word.length >= 4 && token.startsWith(word)));
}

export function searchHelpArticles(query: string): HelpArticle[] {
  const q = normalize(query);
  if (!q) return HELP_ARTICLES.filter((a) => a.popular);
  const words = q.split(" ");
  const strong: { article: HelpArticle; score: number }[] = [];
  const bodyOnly: { article: HelpArticle; score: number }[] = [];
  for (const article of HELP_ARTICLES) {
    const title = normalize(article.title);
    const keywords = normalize(article.keywords);
    const category = normalize(categoryOf(article.category).label);
    const body = normalize(article.body.join(" "));
    let score = 0;
    let strongWords = 0;
    let matchedWords = 0;
    for (const w of words) {
      if (wordMatch(title, w)) { score += 4; strongWords++; matchedWords++; }
      else if (wordMatch(keywords, w)) { score += 3; strongWords++; matchedWords++; }
      else if (wordMatch(category, w)) { score += 2; strongWords++; matchedWords++; }
      else if (wordMatch(body, w)) { score += 1; matchedWords++; }
    }
    if (article.popular) score += 0.5;
    if (strongWords === words.length) strong.push({ article, score });
    else if (matchedWords === words.length) bodyOnly.push({ article, score });
  }
  const pool = strong.length > 0 ? strong : bodyOnly;
  return pool
    .sort((a, b) => b.score - a.score || a.article.title.localeCompare(b.article.title))
    .map((s) => s.article);
}

export function articlesInCategory(id: HelpCategoryId): HelpArticle[] {
  return HELP_ARTICLES.filter((a) => a.category === id);
}

/** Summarize the public /api/ai/health payload into one status line. */
export function summarizeAiHealth(payload: unknown): {
  state: "up" | "degraded" | "down" | "unknown";
  label: string;
} {
  const services =
    payload && typeof payload === "object"
      ? (payload as { services?: unknown }).services
      : null;
  if (!Array.isArray(services) || services.length === 0) {
    return { state: "unknown", label: "AI status unavailable right now" };
  }
  let up = 0;
  let degraded = 0;
  let down = 0;
  for (const s of services) {
    const status =
      s && typeof s === "object" ? String((s as { status?: unknown }).status ?? "") : "";
    if (status === "up") up += 1;
    else if (status === "degraded") degraded += 1;
    else if (status === "down") down += 1;
  }
  const total = up + degraded + down;
  if (total === 0) return { state: "unknown", label: "AI status unavailable right now" };
  if (down === total) return { state: "down", label: "AI services are down — retries are queued" };
  if (degraded + down > 0)
    return {
      state: "degraded",
      label: `AI mostly up — ${up}/${total} services fully up, backups covering the rest`,
    };
  return { state: "up", label: `All AI services up (${up}/${total})` };
}
