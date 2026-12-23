/**
 * Browse URL-state adapter (Wave 43 integration-rest): bridges Job
 * C's criteria (lib/browseSearch.ts) to Job T's generic URL core
 * (lib/browseUrlState.ts), plus the School Vault tab flag.
 *
 * URL keys: q, subject, level, type, duration, minQuestions,
 * verifiedOnly, sort, vault. Defaults are omitted, so Clear All
 * returns to the bare path (other, non-Browse query params on the
 * page — e.g. a pending ?join= code — are preserved untouched).
 * Bad/stale params parse-drop to the closest valid view.
 */

import {
  BROWSE_LEVELS,
  BROWSE_SUBJECTS,
  DEFAULT_BROWSE_CRITERIA as DEFAULT_CRITERIA,
  type BrowseCriteria,
} from "./browseSearch";
import {
  parseBrowseCriteria,
  serializeBrowseCriteria,
  type BrowseCriteria as UrlCriteria,
  type BrowseSchema,
} from "./browseUrlState";

export const BROWSE_URL_SCHEMA: BrowseSchema = {
  q: { type: "string", maxLength: 200 },
  subject: { type: "enum", values: BROWSE_SUBJECTS.map((s) => s.id) },
  level: { type: "enum", values: BROWSE_LEVELS.map((l) => l.id) },
  type: { type: "enum", values: ["guide", "game"] },
  duration: { type: "enum", values: ["quick", "medium", "deep"] },
  minQuestions: { type: "number", min: 0, max: 30, integer: true },
  verifiedOnly: { type: "boolean" },
  sort: { type: "enum", values: ["popular", "recent", "questions", "title"] },
  vault: { type: "enum", values: ["public", "school"] },
};

/** Job C defaults (sort "recent"), in URL-record shape. */
const URL_DEFAULTS: UrlCriteria = {
  sort: DEFAULT_CRITERIA.sort,
  verifiedOnly: false,
  minQuestions: 0,
  vault: "public",
};

export const BROWSE_URL_KEYS = Object.keys(BROWSE_URL_SCHEMA);

/**
 * Wave 43.1 — true when the URL carries any Browse search/filter
 * state (or the explicit section=browse marker the sync writes
 * alongside active criteria). The home page uses this on mount and
 * on popstate: a URL with Browse params must open the Browse
 * section, never Study Hub — that was the Back-from-guide defect
 * (params restored, section not). Values are validated through the
 * same parse, so a hand-edited junk param (?subject=nope) does not
 * yank the student into Browse.
 */
export function hasBrowseUrlParams(search: string): boolean {
  const params = new URLSearchParams(
    search.startsWith("?") ? search.slice(1) : search
  );
  if (params.get("section") === "browse") return true;
  const { criteria, vault } = parseBrowseCriteriaUrl(search);
  return (
    vault ||
    criteria.query.trim() !== "" ||
    criteria.subject !== "all" ||
    criteria.level !== "all" ||
    criteria.contentType !== "all" ||
    criteria.duration !== "all" ||
    criteria.minQuestions !== 0 ||
    criteria.verifiedOnly ||
    criteria.sort !== DEFAULT_CRITERIA.sort
  );
}

export function criteriaToUrlRecord(
  criteria: BrowseCriteria,
  vault: boolean
): UrlCriteria {
  return {
    q: criteria.query,
    subject: criteria.subject === "all" ? undefined : criteria.subject,
    level: criteria.level === "all" ? undefined : criteria.level,
    type: criteria.contentType === "all" ? undefined : criteria.contentType,
    duration: criteria.duration === "all" ? undefined : criteria.duration,
    minQuestions: criteria.minQuestions,
    verifiedOnly: criteria.verifiedOnly,
    sort: criteria.sort,
    vault: vault ? "school" : "public",
  };
}

export function urlRecordToCriteria(record: UrlCriteria): {
  criteria: BrowseCriteria;
  vault: boolean;
} {
  const minQ = record.minQuestions;
  return {
    criteria: {
      query: typeof record.q === "string" ? record.q : "",
      subject: (record.subject as BrowseCriteria["subject"]) ?? "all",
      level: (record.level as BrowseCriteria["level"]) ?? "all",
      contentType: (record.type as BrowseCriteria["contentType"]) ?? "all",
      duration: (record.duration as BrowseCriteria["duration"]) ?? "all",
      // Only the three real filter steps survive a hand-edited URL.
      minQuestions: minQ === 20 || minQ === 30 ? minQ : 0,
      verifiedOnly: record.verifiedOnly === true,
      sort: (record.sort as BrowseCriteria["sort"]) ?? DEFAULT_CRITERIA.sort,
    },
    vault: record.vault === "school",
  };
}

/** location.search -> criteria + vault tab. Never throws. */
export function parseBrowseCriteriaUrl(search: string): {
  criteria: BrowseCriteria;
  vault: boolean;
} {
  return urlRecordToCriteria(
    parseBrowseCriteria(search, { schema: BROWSE_URL_SCHEMA })
  );
}

/**
 * Criteria -> path+query for history.replaceState. Non-Browse
 * params already in `existingSearch` are preserved; Browse keys
 * are replaced wholesale, so Clear All (default criteria, public
 * tab) yields the bare pathname when nothing else is in the URL.
 */
export function browseCriteriaUrl(
  criteria: BrowseCriteria,
  vault: boolean,
  pathname: string,
  existingSearch = ""
): string {
  const params = new URLSearchParams(
    existingSearch.startsWith("?") ? existingSearch.slice(1) : existingSearch
  );
  for (const key of BROWSE_URL_KEYS) params.delete(key);
  const own = new URLSearchParams(
    serializeBrowseCriteria(criteriaToUrlRecord(criteria, vault), {
      schema: BROWSE_URL_SCHEMA,
      defaults: URL_DEFAULTS,
    })
  );
  own.forEach((value, key) => params.set(key, value));
  // Wave 43.1 — active Browse state carries an explicit
  // section=browse marker so Back from /guide/[id] (a full route
  // change) and direct links restore the Browse section itself,
  // not just the filters. Clear All removes the marker with the
  // criteria, returning to the bare path.
  if ([...own.keys()].length > 0) params.set("section", "browse");
  else if (params.get("section") === "browse") params.delete("section");
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}
