/**
 * Make written text sound like a person talking (Dec 23).
 * Pure helpers: prepareForSpeech turns symbols/abbreviations into
 * spoken words, splitSpeechChunks gives one idea per chunk so the
 * player can breathe between sentences, pauseAfterMs is that breath.
 */
export function prepareForSpeech(text: string): string {
  let out = String(text || "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[#*_`>]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  const swaps: Array<[RegExp, string]> = [
    [/(\d)\s*%/g, "$1 percent"],
    [/\$\s*(\d)/g, "$1 dollars"],
    [/\bvs\.\s/gi, "versus "],[/\bvs\b/gi, "versus"],
    [/\bapprox\.?\b/gi, "about"],
    [/\be\.g\.,?\s/gi, "for example, "],
    [/\bi\.e\.,?\s/gi, "that is, "],
    [/\bDr\.\s/g, "Doctor "],
    [/\bMr\.\s/g, "Mister "],
    [/\bMrs\.\s/g, "Missus "],
    [/\bSt\.\s/g, "Saint "],
    [/\s*→\s*/g, ", then "],
    [/\s*=\s*/g, " equals "],
    [/\s*\+\s*/g, " plus "],
    [/(\d)\s*[x×]\s*(\d)/g, "$1 times $2"],
    [/\s*&\s*/g, " and "],
    [/[()[\]{}]/g, ", "],
    [/\s*\/\s*/g, " or "],
    [/\s*—\s*/g, " — "],
    [/\s*,\s*,+/g, ","],
    [/\s+([,.!?;:])/g, "$1"],
  ];
  for (const [p, r] of swaps) out = out.replace(p, r);
  return out.replace(/\s+/g, " ").trim();
}

/** One sentence (or short clause pair) per chunk; very long
 *  sentences split at commas so no chunk is a breathless run-on. */
export function splitSpeechChunks(text: string): string[] {
  const clean = prepareForSpeech(text);
  if (!clean) return [];
  const sentences = clean
    .replace(/\b(Doctor|Mister|Missus|Saint)\s/g, "$1\u0001")
    .split(/(?<=[.!?…])\s+(?=[A-Z0-9"“])/)
    .map((s) => s.replace(/\u0001/g, " ").trim())
    .filter(Boolean);
  const chunks: string[] = [];
  for (const s of sentences) {
    if (s.length <= 180) { chunks.push(s); continue; }
    let cur = "";
    for (const part of s.split(/(?<=,|;)\s+/)) {
      if ((cur + " " + part).trim().length > 180 && cur) { chunks.push(cur.trim()); cur = part; }
      else cur = (cur + " " + part).trim();
    }
    if (cur) chunks.push(cur.trim());
  }
  return chunks;
}

/** Human breath after a chunk: longer after a question or a
 *  scene-ending period, short after a comma clause. */
export function pauseAfterMs(chunk: string): number {
  if (/\?\s*$/.test(chunk)) return 420;
  if (/!\s*$/.test(chunk)) return 340;
  if (/[.…]\s*$/.test(chunk)) return 300;
  return 180;
}
