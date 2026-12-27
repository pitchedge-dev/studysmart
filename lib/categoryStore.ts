/**
 * Wave 87 — persistence for auto-categories + user overrides.
 * localStorage is the instant layer (works signed-out, offline);
 * Supabase tables (migration 0106) sync per account when present.
 * Every DB call is best-effort: pre-migration the local layer
 * alone keeps the feature correct on this device.
 */
import {
  categorize, decisionFromAi, titleTokens,
  type CategoryDecision, type CategoryOverride, type CategorizeInput, type SubjectTag,
} from "./autoCategorize";
import { getSupabase } from "./supabase";

const CAT_KEY = "studysmart-item-categories-v1";
const OVR_KEY = "studysmart-category-overrides-v1";

export type StoredCategory = CategoryDecision & { itemKey: string; updatedAt: string };

function read<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) || "") as T; } catch { return fallback; }
}
function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* full/blocked: DB layer still tries */ }
}

export function loadOverrides(): CategoryOverride[] {
  const raw = read<CategoryOverride[]>(OVR_KEY, []);
  return Array.isArray(raw) ? raw.filter((o) => o && Array.isArray(o.tokens) && o.subject) : [];
}

export function loadCategories(): Record<string, StoredCategory> {
  const raw = read<Record<string, StoredCategory>>(CAT_KEY, {});
  return raw && typeof raw === "object" ? raw : {};
}

export function saveCategory(itemKey: string, decision: CategoryDecision): StoredCategory {
  const stored: StoredCategory = { ...decision, itemKey, updatedAt: new Date().toISOString() };
  const all = loadCategories();
  all[itemKey] = stored;
  write(CAT_KEY, all);
  void syncCategoryToDb(stored);
  return stored;
}

/** A user correction: file this item, remember the pattern forever. */
export function recordCorrection(
  itemKey: string, title: string, subject: SubjectTag, subtopic: string,
  type: CategoryDecision["type"],
): StoredCategory {
  const tokens = titleTokens(title);
  if (tokens.length > 0) {
    const overrides = loadOverrides().filter(
      (o) => o.tokens.join(" ") !== tokens.join(" "),
    );
    overrides.push({ tokens, subject, subtopic });
    write(OVR_KEY, overrides.slice(-300));
    void syncOverrideToDb({ tokens, subject, subtopic });
  }
  return saveCategory(itemKey, {
    subject, subtopic, type, confidence: 1, status: "filed",
    source: "user", alternative: null, reason: "You filed this",
  });
}

async function syncCategoryToDb(c: StoredCategory): Promise<void> {
  try {
    const sb = getSupabase(); if (!sb) return;
    const { data } = await sb.auth.getSession();
    const uid = data?.session?.user?.id; if (!uid) return;
    await sb.from("saved_item_categories").upsert({
      user_id: uid, item_key: c.itemKey, item_type: c.type,
      subject: c.subject, subtopic: c.subtopic, confidence: c.confidence,
      status: c.status, source: c.source, updated_at: c.updatedAt,
    }, { onConflict: "user_id,item_key" });
  } catch { /* pre-migration / offline: local layer holds it */ }
}

async function syncOverrideToDb(o: CategoryOverride): Promise<void> {
  try {
    const sb = getSupabase(); if (!sb) return;
    const { data } = await sb.auth.getSession();
    const uid = data?.session?.user?.id; if (!uid) return;
    await sb.from("category_overrides").upsert({
      user_id: uid, tokens: o.tokens.join(" "), subject: o.subject, subtopic: o.subtopic,
    }, { onConflict: "user_id,tokens" });
  } catch { /* best-effort */ }
}

/** Pull account categories/overrides into the local layer. */
export async function pullCategoriesFromDb(): Promise<void> {
  try {
    const sb = getSupabase(); if (!sb) return;
    const { data } = await sb.auth.getSession();
    const uid = data?.session?.user?.id; if (!uid) return;
    const [cats, ovrs] = await Promise.all([
      sb.from("saved_item_categories").select("*").eq("user_id", uid).limit(1000),
      sb.from("category_overrides").select("*").eq("user_id", uid).limit(300),
    ]);
    if (!cats.error && Array.isArray(cats.data)) {
      const all = loadCategories();
      for (const r of cats.data as Record<string, unknown>[]) {
        const key = String(r.item_key);
        // Local user corrections are never overwritten by older DB rows.
        if (all[key]?.source === "user" || all[key]?.source === "override") continue;
        all[key] = {
          itemKey: key, subject: (r.subject as SubjectTag) ?? null,
          subtopic: String(r.subtopic ?? "General"),
          type: (r.item_type as StoredCategory["type"]) ?? "other",
          confidence: Number(r.confidence ?? 0),
          status: r.status === "filed" ? "filed" : "needs-sorting",
          source: (r.source as StoredCategory["source"]) ?? "rules",
          alternative: null, reason: "Synced from your account",
          updatedAt: String(r.updated_at ?? new Date().toISOString()),
        };
      }
      write(CAT_KEY, all);
    }
    if (!ovrs.error && Array.isArray(ovrs.data)) {
      const merged = new Map(loadOverrides().map((o) => [o.tokens.join(" "), o]));
      for (const r of ovrs.data as Record<string, unknown>[]) {
        const tokens = String(r.tokens ?? "").split(" ").filter(Boolean);
        if (tokens.length) merged.set(tokens.join(" "), {
          tokens, subject: r.subject as SubjectTag, subtopic: String(r.subtopic ?? "General"),
        });
      }
      write(OVR_KEY, [...merged.values()].slice(-300));
    }
  } catch { /* best-effort */ }
}

export type CategorizeItem = CategorizeInput & { itemKey: string };
export type OrganizeReport = { filed: number; needsSorting: number; alreadyFiled: number; aiUsed: number };

/**
 * Organize a batch: stored/user decisions stand, overrides apply,
 * deterministic next, AI batch only for the ambiguous remainder.
 * Progress callback for the "Organize everything" UI.
 */
export async function organizeItems(
  items: CategorizeItem[],
  onProgress?: (done: number, total: number) => void,
): Promise<{ results: Record<string, StoredCategory>; report: OrganizeReport }> {
  const overrides = loadOverrides();
  const stored = loadCategories();
  const results: Record<string, StoredCategory> = {};
  const report: OrganizeReport = { filed: 0, needsSorting: 0, alreadyFiled: 0, aiUsed: 0 };
  const ambiguous: CategorizeItem[] = [];

  for (const item of items) {
    const existing = stored[item.itemKey];
    if (existing && (existing.source === "user" || existing.source === "override" || existing.status === "filed")) {
      results[item.itemKey] = existing;
      report.alreadyFiled++;
      continue;
    }
    const decision = categorize(item, overrides);
    if (decision.status === "filed") {
      results[item.itemKey] = saveCategory(item.itemKey, decision);
      report.filed++;
    } else {
      ambiguous.push(item);
      // Keep the deterministic suggestion visible until AI answers.
      results[item.itemKey] = saveCategory(item.itemKey, decision);
    }
  }
  onProgress?.(items.length - ambiguous.length, items.length);

  // AI for the ambiguous remainder, in batches the route accepts.
  for (let i = 0; i < ambiguous.length; i += 20) {
    const batch = ambiguous.slice(i, i + 20);
    try {
      const res = await fetch("/api/categorize", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: batch.map((b) => ({ title: b.title, text: b.text?.slice(0, 1500), type: b.type })) }),
      });
      if (res.ok) {
        const j = (await res.json()) as { results?: unknown[] };
        batch.forEach((item, idx) => {
          const ai = Array.isArray(j.results) ? j.results[idx] : null;
          if (ai) {
            report.aiUsed++;
            results[item.itemKey] = saveCategory(item.itemKey, decisionFromAi(item, ai as never));
          }
        });
      }
    } catch { /* AI unavailable: items stay in Needs sorting with suggestions */ }
    onProgress?.(items.length - ambiguous.length + Math.min(i + 20, ambiguous.length), items.length);
  }

  for (const item of ambiguous) {
    if (results[item.itemKey]?.status === "filed") report.filed++;
    else report.needsSorting++;
  }
  return { results, report };
}
