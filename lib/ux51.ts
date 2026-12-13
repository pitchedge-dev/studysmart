// Wave 51 UX: chimes, confetti, mute, resume, tab titles. Pure helpers + browser guards.
export const MUTE_KEY = "studysmart-classroom-mute";
export const RESUME_KEY = "studysmart-resume-v1";
export type ResumeItem = { kind: string; id: string; title: string; index: number; total: number; href?: string; at: number };
export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
}
export function tabTitle(state: { pomodoro?: string; studyMode?: boolean; callParent?: boolean; arena?: boolean }): string {
  if (state.callParent) return "📞 Call Parent — StudySMART";
  if (state.studyMode) return "🔒 Study Mode — StudySMART";
  if (state.arena) return "⚔️ Battle Arena — StudySMART";
  if (state.pomodoro) return `⏱ ${state.pomodoro} Focus — StudySMART`;
  return "StudySMART — All-in-One AI Study Platform, 3D Battle Arena & Music Studio";
}
export function saveResume(item: Omit<ResumeItem, "at">) {
  try { localStorage.setItem(RESUME_KEY, JSON.stringify({ ...item, at: Date.now() })); sessionStorage.setItem(RESUME_KEY, JSON.stringify({ ...item, at: Date.now() })); } catch {}
}
export function loadResume(): ResumeItem | null {
  try { const r = localStorage.getItem(RESUME_KEY) || sessionStorage.getItem(RESUME_KEY); return r ? JSON.parse(r) : null; } catch { return null; }
}
export function isMuted(): boolean { try { return localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; } }
export function setMuted(v: boolean) { try { localStorage.setItem(MUTE_KEY, v ? "1" : "0"); } catch {} window.dispatchEvent(new CustomEvent("studysmart:mute", { detail: v })); }
let ctx: AudioContext | null = null;
export function chime(freq = 880) {
  if (typeof window === "undefined" || isMuted()) return;
  try {
    ctx ??= new (window.AudioContext || (window as any).webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = freq; o.type = "sine";
    g.gain.setValueAtTime(0.08, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.14);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.15);
  } catch {}
}
export function celebrate(label = "") {
  chime(1046); setTimeout(() => chime(1318), 90);
  window.dispatchEvent(new CustomEvent("studysmart:celebrate", { detail: label }));
}
export function friendlyError(e: unknown): string {
  const s = String((e as any)?.message ?? e ?? "");
  if (/network|fetch|offline/i.test(s)) return "Connection hiccup — we'll keep retrying in the background.";
  if (/rate|429|busy/i.test(s)) return "AI services are busy — retrying automatically in a moment.";
  return "Something hiccuped — your work is saved. Try again in a moment.";
}
