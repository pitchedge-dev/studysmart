// Wave 70 — repeatable phone fit-the-screen check.
//
// Why: one wide child (the praise-wall loading skeleton, three
// w-72 shrink-0 cards in a plain flex row) expanded the phone
// layout viewport to 933px. Every breakpoint flipped to tablet,
// the fixed bottom nav stretched off-screen, and the header
// hamburger sat outside the right edge. This script catches that
// class of bug: for each route x phone width it reports
// innerWidth, scrollWidth vs clientWidth, elements extending past
// the right edge (outside a scroll/clip container), small tap
// targets, and fixed elements positioned off-screen.
//
// Usage:
//   npm run dev -- -p 3123        (in another terminal)
//   node scripts/mobile-overflow-check.mjs [outDir]
//   BASE=http://localhost:3123 node scripts/mobile-overflow-check.mjs
//   CHROME=/path/to/chrome node scripts/mobile-overflow-check.mjs
//
// Exit code 1 if any route overflows horizontally or the layout
// viewport is wider than the emulated device width.
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";

const BASE = process.env.BASE || "http://localhost:3123";
const outDir = process.argv[2] || "/tmp/mobile-overflow-shots";
mkdirSync(outDir, { recursive: true });

const CHROME_CANDIDATES = [
  process.env.CHROME,
  `${homedir()}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`,
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!CHROME) {
  console.error("No Chrome found. Set CHROME=/path/to/chrome");
  process.exit(2);
}

// Wave 92: every main surface x phone/tablet/desktop.
const ROUTES = [
  ["home", "/"],
  ["browse", "/browse"],
  ["features", "/features"],
  ["demo", "/demo"],
  ["whats-new", "/whats-new"],
  ["schools", "/schools"],
  ["founder", "/founder"],
  ["tasks", "/tasks"],
  ["friends", "/friends"],
  ["news", "/news"],
  ["scholar", "/scholar"],
];
const VIEWPORTS = process.env.DESKTOP
  ? [[768, 1024], [1280, 800]]
  : [
      [390, 844], // iPhone 14/15
      [360, 740], // common Android
      [844, 390], // landscape spot check
    ];

const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--no-sandbox",
  "--remote-debugging-port=9339", "--remote-debugging-address=127.0.0.1",
  "--user-data-dir=/tmp/mobile-overflow-chrome", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 40 && !wsUrl; i++) {
  try {
    const j = await (await fetch("http://127.0.0.1:9339/json/list")).json();
    wsUrl = j.find((t) => t.type === "page")?.webSocketDebuggerUrl;
  } catch {}
  if (!wsUrl) await sleep(500);
}
if (!wsUrl) { console.error("Chrome did not start"); chrome.kill(); process.exit(2); }

const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const send = (method, params = {}) =>
  new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) return { error: JSON.stringify(r.result.exceptionDetails).slice(0, 500) };
  return r.result?.result?.value;
};

await send("Page.enable");
await send("Runtime.enable");

const SCAN = `(() => {
  const de = document.documentElement, cw = de.clientWidth, offenders = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none') continue;
    if (r.right > cw + 1.5 || r.left < -1.5) {
      let p = el.parentElement, contained = false;
      while (p) {
        const ps = getComputedStyle(p);
        if (['auto','scroll','hidden','clip'].includes(ps.overflowX)) { contained = true; break; }
        p = p.parentElement;
      }
      if (!contained) offenders.push({
        tag: el.tagName.toLowerCase(),
        cls: (typeof el.className === 'string' ? el.className : '').slice(0, 110),
        left: Math.round(r.left), right: Math.round(r.right),
        text: (el.innerText || el.value || el.placeholder || '').trim().slice(0, 50),
      });
    }
  }
  const seen = new Set(), uniq = [];
  for (const o of offenders) {
    const k = o.cls + '|' + o.right + '|' + o.text;
    if (!seen.has(k)) { seen.add(k); uniq.push(o); }
  }
  const small = [];
  for (const el of document.querySelectorAll('button,a,[role=button],input,select')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none') continue;
    if (r.bottom < 0 || r.top > innerHeight) continue;
    if (r.height < 36 && r.width < 120)
      small.push({ tag: el.tagName.toLowerCase(), h: Math.round(r.height), w: Math.round(r.width),
        text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40) });
  }
  return { innerWidth, innerHeight, clientWidth: cw, scrollWidth: de.scrollWidth, scrollHeight: de.scrollHeight, screens: Math.round(de.scrollHeight / innerHeight * 10) / 10,
    overflowX: de.scrollWidth > cw + 1, offenders: uniq.slice(0, 20),
    offenderCount: offenders.length, smallTargets: small.slice(0, 15) };
})()`;

let failures = 0;
const results = [];
const ROUTE_FILTER = process.env.ROUTES?.split(",").map((x) => x.trim()).filter(Boolean);
const ACTIVE_ROUTES = ROUTE_FILTER ? ROUTES.filter(([n]) => ROUTE_FILTER.includes(n)) : ROUTES;
for (const [w, h] of VIEWPORTS) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 2, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true });
  for (const [name, path] of ACTIVE_ROUTES) {
    await send("Page.navigate", { url: BASE + path });
    await sleep(process.env.WAIT ? +process.env.WAIT : 4000);
    // Wave 92: dev compile can leave a 1-screen shell; wait until
    // scrollHeight is stable (or 20s) before measuring.
    let lastH = -1;
    for (let i = 0; i < 20; i++) {
      const hNow = await evalJs("document.documentElement.scrollHeight");
      if (hNow === lastH && hNow > h) break;
      lastH = hNow;
      await sleep(1000);
    }
    const scan = await evalJs(SCAN);
    const shot = await send("Page.captureScreenshot", { format: "png" });
    if (shot.result?.data)
      writeFileSync(`${outDir}/${name}-${w}x${h}.png`, Buffer.from(shot.result.data, "base64"));
    const bad = scan.overflowX || scan.innerWidth !== w || scan.offenderCount > 0;
    if (bad) failures++;
    results.push({ name, path, w, h, ...scan });
    console.log(`${bad ? "FAIL" : "ok  "} ${name} ${w}x${h}: inner=${scan.innerWidth} scrollW=${scan.scrollWidth} clientW=${scan.clientWidth} scrollH=${scan.scrollHeight} (${scan.screens} screens) offenders=${scan.offenderCount} smallTargets=${scan.smallTargets?.length}`);
    for (const o of scan.offenders || [])
      console.log(`     OFF <${o.tag} class="${o.cls}"> ${o.left}..${o.right} "${o.text}"`);
    for (const s of scan.smallTargets || [])
      console.log(`     SMALL <${s.tag}> ${s.w}x${s.h} "${s.text}"`);
  }
}
writeFileSync(`${outDir}/results.json`, JSON.stringify(results, null, 2));
console.log(failures ? `\n${failures} route/width combos FAILED` : "\nAll routes fit the phone screen.");
ws.close();
chrome.kill();
process.exit(failures ? 1 : 0);
