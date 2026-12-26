import { getSupabase, getSupabaseServiceRole } from "@/lib/supabase";
import type { Announcement } from "@/lib/changelog";

/**
 * Wave 61 — server reads for site_announcements (migration 0088).
 * Graceful before the migration is applied: any error (missing
 * table, no client) returns an empty list, so the bar simply
 * renders nothing instead of breaking pages.
 */

type Row = {
  id: string;
  message: string;
  link_url: string | null;
  link_label: string | null;
  priority: number;
  starts_at: string | null;
  ends_at: string | null;
  is_active: boolean;
  created_at: string;
};

export function rowToAnnouncement(r: Row): Announcement {
  return {
    id: r.id,
    message: r.message,
    linkUrl: r.link_url,
    linkLabel: r.link_label,
    priority: r.priority ?? 0,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    isActive: r.is_active,
    createdAt: r.created_at,
  };
}

const COLUMNS =
  "id, message, link_url, link_label, priority, starts_at, ends_at, is_active, created_at";

/** Public read: currently-live announcements (RLS also enforces). */
export async function listLiveAnnouncements(): Promise<Announcement[]> {
  try {
    const sb = getSupabaseServiceRole() ?? getSupabase();
    if (!sb) return [];
    const { data, error } = await sb
      .from("site_announcements")
      .select(COLUMNS)
      .eq("is_active", true)
      .order("priority", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(20);
    if (error || !data) return [];
    return (data as Row[]).map(rowToAnnouncement);
  } catch {
    return [];
  }
}

/** Admin read: everything, including inactive/expired. Null = unavailable. */
export async function listAllAnnouncements(): Promise<
  Announcement[] | null
> {
  try {
    const sb = getSupabaseServiceRole();
    if (!sb) return null;
    const { data, error } = await sb
      .from("site_announcements")
      .select(COLUMNS)
      .order("priority", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(100);
    if (error || !data) return null;
    return (data as Row[]).map(rowToAnnouncement);
  } catch {
    return null;
  }
}
