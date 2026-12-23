"use client";

/**
 * My School's Vault (Wave 43 Job Q) — guides, flashcard decks, and
 * assignments members explicitly shared with their OWN school.
 *
 * Mounting (integration worker): render this as the "My School's
 * Vault" tab inside Browse. It is self-contained — membership,
 * items, and the caller's shareable sources all come from
 * /api/school-vault, which server-checks APPROVED membership and
 * scopes to one school. Job C's search/filters can replace the
 * built-in controls by filtering `SchoolVaultItem[]` with
 * filterSchoolVaultItems (lib/schoolVault.ts) — the item shape is
 * the Job C contract.
 *
 * Honest states only: signed-out and non-members see a locked
 * Vault (no items, no other school's name), a missing migration
 * says not-set-up, and nothing here is public Browse content.
 * Sharing is opt-in per item and unshare is one tap; sharing never
 * publishes to public Browse.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Layers,
  Loader2,
  Lock,
  Play,
  Search,
  ShieldCheck,
  Vault,
  X,
} from "lucide-react";
import type { AppUser } from "@/lib/supabase";
import {
  fetchSchoolVault,
  filterSchoolVaultItems,
  setSchoolVaultShare,
  type SchoolVaultItem,
  type SchoolVaultListResult,
  type SchoolVaultShareable,
  type SchoolVaultSourceType,
} from "@/lib/schoolVault";
import AutoCover from "@/components/AutoCover";
import { resolveItemImage } from "@/lib/autoImage";
import { generateItemCover } from "@/lib/itemCover";
import { SUBJECT_TAGS, type SubjectTag } from "@/lib/subjectClassifier";

const TYPE_LABEL: Record<SchoolVaultSourceType, string> = {
  guide: "Study guide",
  deck: "Flashcard deck",
  assignment: "Assignment",
};

function formatDate(value: string): string {
  try {
    return new Date(value).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return value;
  }
}

function countLabel(item: SchoolVaultItem): string | null {
  if (item.contentType === "deck") {
    return item.cardCount == null
      ? null
      : `${item.cardCount} card${item.cardCount === 1 ? "" : "s"}`;
  }
  return item.questionCount == null
    ? null
    : `${item.questionCount} question${item.questionCount === 1 ? "" : "s"}`;
}

export default function SchoolVault({
  user,
  onOpenItem,
  onCloneItem,
}: {
  user: AppUser | null;
  /** Open a Vault item. Default: guides/decks go to /guide/[id]
   *  (RLS admits approved members of the sharing school). */
  onOpenItem?: (item: SchoolVaultItem) => void;
  /** "Clone to My Study Hub" — only rendered when wired. */
  onCloneItem?: (item: SchoolVaultItem) => void;
}) {
  const [data, setData] = useState<SchoolVaultListResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<
    SchoolVaultSourceType | "all"
  >("all");
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [sort, setSort] = useState<"recent" | "most-questions" | "title">(
    "recent"
  );

  const refresh = useCallback(async (schoolId?: string | null) => {
    setLoading(true);
    const result = await fetchSchoolVault(schoolId);
    setData(result);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!user) {
      setData(null);
      return;
    }
    void refresh();
  }, [user?.id, refresh]);

  const visible = useMemo(
    () =>
      filterSchoolVaultItems(data?.items ?? [], {
        query,
        contentType: typeFilter,
        schoolVerifiedOnly: verifiedOnly,
        sort,
      }),
    [data?.items, query, typeFilter, verifiedOnly, sort]
  );

  async function toggleShare(entry: SchoolVaultShareable) {
    if (!data?.schoolId || busyKey) return;
    const key = `${entry.sourceType}:${entry.sourceId}`;
    setBusyKey(key);
    setNotice(null);
    const shared = entry.vaultItemId != null;
    const result = await setSchoolVaultShare({
      action: shared ? "unshare" : "share",
      schoolId: data.schoolId,
      sourceType: entry.sourceType,
      sourceId: entry.sourceId,
    });
    setBusyKey(null);
    if (!result.ok) {
      setNotice(result.error);
      return;
    }
    setNotice(
      shared
        ? `Removed “${entry.title}” from your school's Vault.`
        : `Shared “${entry.title}” with your school only — it is not public.`
    );
    await refresh(data.schoolId);
  }

  async function unshareItem(item: SchoolVaultItem) {
    if (!data?.schoolId || busyKey) return;
    setBusyKey(`item:${item.id}`);
    setNotice(null);
    const result = await setSchoolVaultShare({
      action: "unshare",
      schoolId: data.schoolId,
      sourceType: item.contentType,
      sourceId: item.sourceId,
    });
    setBusyKey(null);
    if (!result.ok) {
      setNotice(result.error);
      return;
    }
    setNotice(`Removed “${item.title}” from your school's Vault.`);
    await refresh(data.schoolId);
  }

  function openItem(item: SchoolVaultItem) {
    if (onOpenItem) {
      onOpenItem(item);
      return;
    }
    if (item.contentType === "assignment") return;
    window.location.href = `/guide/${item.sourceId}`;
  }

  const schoolName =
    data?.schools.find((s) => s.id === data.schoolId)?.name ?? "your school";

  return (
    <div className="card p-5 sm:p-6">
      <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
        <Vault className="h-5 w-5 text-brand-600" /> My School&apos;s Vault
      </h2>
      <p className="mt-1 text-sm text-ink-400">
        Guides, flashcard decks, and assignments shared with your school
        only. Nothing appears here unless its creator chose to share it,
        and sharing here never publishes it to public Browse.
      </p>
      {notice && <p className="feedback-neutral mt-3">{notice}</p>}

      {!user && (
        <div className="mt-4 flex items-start gap-3 rounded-2xl border border-ink-100 bg-white p-4">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-ink-400" />
          <p className="text-sm leading-relaxed text-ink-500">
            Sign in with your school account to open your school&apos;s
            Vault. It is only visible to verified members of your school.
          </p>
        </div>
      )}

      {user && loading && !data && (
        <p className="mt-4 flex items-center gap-2 text-sm text-ink-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading your
          school&apos;s Vault…
        </p>
      )}

      {user && data && !data.member && (
        <div className="mt-4 flex items-start gap-3 rounded-2xl border border-ink-100 bg-white p-4">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-ink-400" />
          <div>
            <p className="text-sm font-semibold text-ink-900">
              The Vault is locked for this account.
            </p>
            <p className="mt-1 text-sm leading-relaxed text-ink-500">
              {data.error ??
                "Your account is not a verified member of a school yet, so there is no school Vault to show. Join your school with its role code and your school's shared guides, decks, and assignments will appear here."}
            </p>
          </div>
        </div>
      )}

      {user && data?.member && data.needsMigration && (
        <p className="feedback-neutral mt-4">
          The Vault is not set up yet — nothing has been shared, and your
          guides stay private until it is.
        </p>
      )}

      {user && data?.member && !data.needsMigration && (
        <>
          {data.schools.length > 1 && (
            <label className="mt-4 block text-sm font-semibold text-ink-700">
              School
              <select
                className="input mt-1 w-full"
                value={data.schoolId ?? ""}
                onChange={(e) => void refresh(e.target.value)}
              >
                {data.schools.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
              <input
                className="input w-full pl-9 pr-9"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${schoolName}'s Vault…`}
                aria-label="Search your school's Vault"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-ink-400 hover:text-ink-700"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <select
              className="input"
              value={typeFilter}
              onChange={(e) =>
                setTypeFilter(e.target.value as SchoolVaultSourceType | "all")
              }
              aria-label="Content type"
            >
              <option value="all">All types</option>
              <option value="guide">Study guides</option>
              <option value="deck">Flashcard decks</option>
              <option value="assignment">Assignments</option>
            </select>
            <select
              className="input"
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              aria-label="Sort"
            >
              <option value="recent">Most recent</option>
              <option value="most-questions">Most questions</option>
              <option value="title">Title A–Z</option>
            </select>
            <label className="flex items-center gap-1.5 text-sm font-medium text-ink-700">
              <input
                type="checkbox"
                checked={verifiedOnly}
                onChange={(e) => setVerifiedOnly(e.target.checked)}
              />
              Teacher / school verified
            </label>
          </div>

          {data.error && <p className="feedback-neutral mt-3">{data.error}</p>}

          {!loading && data.items.length === 0 && (
            <p className="mt-4 text-sm leading-relaxed text-ink-500">
              Nothing has been shared with {schoolName} yet. Share one of
              your own guides, decks, or assignments below to start the
              Vault — it stays visible to your school only.
            </p>
          )}
          {!loading && data.items.length > 0 && visible.length === 0 && (
            <p className="mt-4 text-sm leading-relaxed text-ink-500">
              Nothing in {schoolName}&apos;s Vault matches those filters.
            </p>
          )}

          <div className="mt-4 space-y-3">
            {visible.map((item) => (
              <article
                key={item.id}
                className="overflow-hidden rounded-2xl border border-ink-100 bg-white p-4 shadow-sm"
              >
                <div className="flex items-start gap-3">
                <AutoCover
                  src={resolveItemImage({ title: item.title, subject: item.subject ?? undefined, guideCover: item.coverImage })}
                  fallbackSrc={generateItemCover({ title: item.title, subject: (SUBJECT_TAGS as readonly string[]).includes(item.subject ?? "") ? (item.subject as SubjectTag) : "Science" })}
                  alt={`Cover for ${item.title}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 font-bold text-ink-900">
                    {item.contentType === "deck" ? (
                      <Layers className="h-4 w-4 shrink-0 text-brand-600" />
                    ) : (
                      <BookOpen className="h-4 w-4 shrink-0 text-brand-600" />
                    )}
                    <span className="truncate">{item.title}</span>
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-ink-400">
                    <span>
                      by {item.creatorName} · {TYPE_LABEL[item.contentType]}
                      {item.subject ? ` · ${item.subject}` : ""}
                      {item.gradeLevel ? ` · ${item.gradeLevel}` : ""}
                      {countLabel(item) ? ` · ${countLabel(item)}` : ""}
                      {` · shared ${formatDate(item.sharedAt)}`}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 font-semibold text-brand-700">
                      {item.schoolVerified && (
                        <ShieldCheck className="h-3 w-3" />
                      )}
                      {item.creatorBadge}
                    </span>
                  </p>
                </div>
                </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(item.contentType !== "assignment" || onOpenItem) && (
                      <button
                        type="button"
                        onClick={() => openItem(item)}
                        className="btn-primary px-3 py-1.5 text-sm"
                      >
                        <Play className="h-4 w-4" />
                        {item.contentType === "deck"
                          ? "Open deck guide"
                          : "Open"}
                      </button>
                    )}
                    {item.contentType === "assignment" && !onOpenItem && (
                      <span className="self-center text-xs font-medium text-ink-400">
                        Open it from your school tasks.
                      </span>
                    )}
                    {onCloneItem && (
                      <button
                        type="button"
                        onClick={() => onCloneItem(item)}
                        className="btn-secondary px-3 py-1.5 text-sm"
                      >
                        Clone to My Study Hub
                      </button>
                    )}
                    {item.mine && (
                      <button
                        type="button"
                        disabled={busyKey != null}
                        onClick={() => void unshareItem(item)}
                        className="btn-ghost px-3 py-1.5 text-sm"
                      >
                        {busyKey === `item:${item.id}`
                          ? "Removing…"
                          : "Unshare"}
                      </button>
                    )}
                  </div>
              </article>
            ))}
          </div>

          <h3 className="mt-6 text-sm font-extrabold tracking-tight text-ink-900">
            Share your work with {schoolName}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-400">
            Everything is private by default. Sharing shows it to verified
            members of {schoolName} only — never to other schools and
            never on public Browse — and you can unshare anytime.
          </p>
          {data.shareable.length === 0 ? (
            <p className="mt-3 text-sm text-ink-500">
              You have no saved guides or assignments to share yet.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {data.shareable.map((entry) => {
                const key = `${entry.sourceType}:${entry.sourceId}`;
                const shared = entry.vaultItemId != null;
                return (
                  <li
                    key={key}
                    className="flex flex-wrap items-center gap-2 rounded-2xl border border-ink-100 bg-white p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink-900">
                        {entry.title}
                      </p>
                      <p className="text-xs font-medium text-ink-400">
                        {TYPE_LABEL[entry.sourceType]}
                        {entry.subject ? ` · ${entry.subject}` : ""}
                        {entry.gradeLevel ? ` · ${entry.gradeLevel}` : ""}
                        {entry.cardCount != null
                          ? ` · ${entry.cardCount} cards`
                          : entry.questionCount != null
                            ? ` · ${entry.questionCount} questions`
                            : ""}
                        {shared ? " · in the Vault" : " · private"}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busyKey != null}
                      onClick={() => void toggleShare(entry)}
                      className={
                        shared
                          ? "btn-ghost px-3 py-1.5 text-sm"
                          : "btn-secondary px-3 py-1.5 text-sm"
                      }
                    >
                      {busyKey === key
                        ? "Saving…"
                        : shared
                          ? "Unshare"
                          : "Share with my school"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
