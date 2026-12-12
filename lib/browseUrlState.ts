/**
 * Browse search/filter URL state (Wave 43 Job T). Pure serialize/parse core.
 *
 * Browse criteria live in the URL so Back restores the exact search and
 * filters, and a copied link opens the same view. This module is generic
 * over a criteria record + schema because Job C owns the Browse surface
 * (its Browse.tsx is not in this tree); the schema below mirrors Job C's
 * criteria (search, Subject, Grade, Content Type, Duration, Min Questions,
 * Teacher/School-Verified, Sort) and C's adapter is:
 *
 *   - Initial state: parseBrowseCriteria(window.location.search)
 *   - On criteria change: history.replaceState(null, "", browseUrlFor(c))
 *     (debounce the search box; discrete filter picks may pushState so Back
 *     steps through filter states — either way parse is the restore path)
 *   - On popstate: setCriteria(parseBrowseCriteria(window.location.search))
 *   - Clear All: criteria = {} -> bare pathname, no dangling "?"
 *
 * Bad params are ignored, never thrown on: unknown keys dropped, NaN /
 * out-of-range numbers dropped or clamped per schema, enum values outside
 * the allowlist dropped, repeated params take the first. A hand-edited or
 * stale shared link degrades to the closest valid view, not a crash.
 *
 * Defaults are omitted from the URL (short, shareable links); parsing a
 * bare URL yields {} and the caller merges its own defaults.
 */

export type BrowseCriteriaValue = string | number | boolean | string[];
export type BrowseCriteria = Record<string, BrowseCriteriaValue | undefined>;

export type BrowseFieldSpec =
  | { type: "string"; maxLength?: number }
  | { type: "number"; min?: number; max?: number; integer?: boolean }
  | { type: "boolean" }
  | { type: "enum"; values: readonly string[] }
  | { type: "list"; values?: readonly string[]; maxItems?: number };

export type BrowseSchema = Record<string, BrowseFieldSpec>;

/**
 * Job C criteria shape. Enum values are the adapter's to confirm against
 * C's final filter options — unknown values parse-drop safely either way.
 */
export const DEFAULT_BROWSE_SCHEMA: BrowseSchema = {
  q: { type: "string", maxLength: 200 },
  subject: { type: "string", maxLength: 60 },
  grade: { type: "string", maxLength: 30 },
  type: { type: "enum", values: ["guide", "flashcards", "game", "test", "video"] },
  duration: { type: "enum", values: ["under-10", "10-20", "20-40", "40-plus"] },
  minQuestions: { type: "number", min: 0, max: 500, integer: true },
  verifiedOnly: { type: "boolean" },
  sort: { type: "enum", values: ["popular", "rated", "recent", "most-questions"] },
  vault: { type: "enum", values: ["public", "school"] },
};

/** Values equal to these are omitted when serializing. */
export const DEFAULT_BROWSE_CRITERIA: BrowseCriteria = {
  sort: "popular",
  verifiedOnly: false,
  minQuestions: 0,
  vault: "public",
};

function isDefaultValue(
  key: string,
  value: BrowseCriteriaValue,
  defaults: BrowseCriteria,
): boolean {
  const d = defaults[key];
  if (Array.isArray(value) && Array.isArray(d)) {
    return value.length === d.length && value.every((v, i) => v === d[i]);
  }
  return value === d;
}

/**
 * Criteria -> query string (no leading "?"). Empty/default/undefined
 * values are omitted; keys are sorted for stable, comparable URLs.
 * Only schema keys serialize when a schema is given.
 */
export function serializeBrowseCriteria(
  criteria: BrowseCriteria,
  opts: { schema?: BrowseSchema; defaults?: BrowseCriteria } = {},
): string {
  const schema = opts.schema ?? DEFAULT_BROWSE_SCHEMA;
  const defaults = opts.defaults ?? DEFAULT_BROWSE_CRITERIA;
  const params = new URLSearchParams();
  for (const key of Object.keys(criteria).sort()) {
    if (schema && !(key in schema)) continue;
    const value = criteria[key];
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (isDefaultValue(key, value, defaults)) continue;
    if (Array.isArray(value)) {
      params.set(key, value.join(","));
    } else if (typeof value === "boolean") {
      params.set(key, value ? "1" : "0");
    } else {
      params.set(key, String(value));
    }
  }
  return params.toString();
}

/** Full path+query for history writes; bare pathname when no criteria. */
export function browseUrlFor(
  criteria: BrowseCriteria,
  pathname = "/browse",
  opts: { schema?: BrowseSchema; defaults?: BrowseCriteria } = {},
): string {
  const qs = serializeBrowseCriteria(criteria, opts);
  return qs ? `${pathname}?${qs}` : pathname;
}

/**
 * Query string (with or without "?"), full URL, or URLSearchParams ->
 * criteria. Only schema keys survive; every value is validated/coerced
 * per its spec and dropped if invalid.
 */
export function parseBrowseCriteria(
  search: string | URLSearchParams,
  opts: { schema?: BrowseSchema } = {},
): BrowseCriteria {
  const schema = opts.schema ?? DEFAULT_BROWSE_SCHEMA;
  let params: URLSearchParams;
  if (search instanceof URLSearchParams) {
    params = search;
  } else {
    const raw = String(search ?? "");
    const qIndex = raw.indexOf("?");
    params = new URLSearchParams(qIndex >= 0 ? raw.slice(qIndex + 1) : raw);
  }
  const out: BrowseCriteria = {};
  for (const [key, spec] of Object.entries(schema)) {
    const raw = params.get(key); // first occurrence wins
    if (raw === null) continue;
    switch (spec.type) {
      case "string": {
        const value = raw.trim().slice(0, spec.maxLength ?? 500);
        if (value) out[key] = value;
        break;
      }
      case "number": {
        const n = Number(raw);
        if (!Number.isFinite(n)) break;
        let value = spec.integer ? Math.round(n) : n;
        if (spec.min !== undefined) value = Math.max(spec.min, value);
        if (spec.max !== undefined) value = Math.min(spec.max, value);
        out[key] = value;
        break;
      }
      case "boolean": {
        if (raw === "1" || raw === "true") out[key] = true;
        else if (raw === "0" || raw === "false") out[key] = false;
        break;
      }
      case "enum": {
        if (spec.values.includes(raw)) out[key] = raw;
        break;
      }
      case "list": {
        const items = raw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .filter((s) => !spec.values || spec.values.includes(s));
        const deduped = [...new Set(items)].slice(0, spec.maxItems ?? 20);
        if (deduped.length > 0) out[key] = deduped;
        break;
      }
    }
  }
  return out;
}
