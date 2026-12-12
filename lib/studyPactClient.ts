/**
 * Client wrappers for /api/study-pact/* (Wave 43 Job B).
 *
 * The session access token rides in the request body, matching
 * the /api/friends/* convention; the server derives the caller
 * from the token and never trusts a client-sent user id.
 *
 * recordStudyPactActivity is the ONLY progress entry point and
 * is called exclusively from real activity hooks:
 *   - components/Flashcards.tsx grade()      -> "flashcards"
 *   - FocusTimer onFocusComplete (app/page)  -> "pomodoro"
 *   - module SectionCheckpoint onFinish
 *     (app/page.tsx + components/GuideView)  -> "guide_module"
 * Calls are serialized through a promise chain so rapid
 * flashcard grades cannot race each other server-side, and each
 * completed call broadcasts STUDY_PACT_CHANGED_EVENT so the top
 * banner + pact card refresh immediately (they also poll).
 */

import { getSupabase } from "./supabase";
import type { StudyPactGoalKind, StudyPactNotificationType } from "./studyPact";

export const STUDY_PACT_CHANGED_EVENT = "studysmart:study-pact-changed";

export type StudyPactFriend = {
  userId: string;
  displayName: string;
  username: string | null;
  avatarChoice: string | null;
};

export type StudyPactListItem = {
  id: string;
  status: string;
  goalKind: string;
  goalCount: number;
  goalLabel: string;
  direction: "outgoing" | "incoming";
  friend: StudyPactFriend;
  createdAt: string;
  today: { mine: number; friend: number } | null;
  streak: number | null;
};

export type StudyPactNotificationItem = {
  id: string;
  pactId: string;
  type: StudyPactNotificationType;
  progressDate: string | null;
  createdAt: string;
  friendName: string;
  goalLabel: string;
  streak: number | null;
};

export type StudyPactList = {
  needsMigration: boolean;
  pacts: StudyPactListItem[];
  notifications: StudyPactNotificationItem[];
};

async function getSessionAccessToken(): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data } = await sb.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

/** Local YYYY-MM-DD + hour from the device clock — the pact day
 *  boundary is the student's own midnight. */
export function localDateAndHour(now: Date = new Date()): {
  localDate: string;
  localHour: number;
} {
  const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return { localDate, localHour: now.getHours() };
}

export function notifyStudyPactChanged(): void {
  try {
    window.dispatchEvent(new Event(STUDY_PACT_CHANGED_EVENT));
  } catch {
    // Non-browser context — polling still refreshes the UI.
  }
}

async function postPact<T>(
  path: string,
  body: Record<string, unknown>
): Promise<{ ok: boolean; status: number; data: T | null; message?: string }> {
  const accessToken = await getSessionAccessToken();
  if (!accessToken) {
    return {
      ok: false,
      status: 401,
      data: null,
      message: "Sign in again to use Study Pacts.",
    };
  }
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, accessToken }),
    });
  } catch {
    return {
      ok: false,
      status: 0,
      data: null,
      message: "Could not reach StudySMART. Try again.",
    };
  }
  const data: unknown = await res.json().catch(() => null);
  const message =
    data && typeof data === "object" &&
    typeof (data as { message?: unknown }).message === "string"
      ? (data as { message: string }).message
      : undefined;
  return {
    ok: res.ok && (data as { ok?: unknown } | null)?.ok === true,
    status: res.status,
    data: (data as T | null) ?? null,
    message,
  };
}

/** Banner + card data. Null = signed out / unreachable (the UI
 *  shows nothing rather than fake state). */
export async function fetchStudyPacts(): Promise<StudyPactList | null> {
  const { localDate, localHour } = localDateAndHour();
  const res = await postPact<StudyPactList & { ok: boolean }>(
    "/api/study-pact/list",
    { localDate, localHour }
  );
  if (!res.ok || !res.data) return null;
  return {
    needsMigration: res.data.needsMigration === true,
    pacts: Array.isArray(res.data.pacts) ? res.data.pacts : [],
    notifications: Array.isArray(res.data.notifications)
      ? res.data.notifications
      : [],
  };
}

export async function sendStudyPactRequest(
  friendId: string,
  goalKind: StudyPactGoalKind
): Promise<{ ok: boolean; message?: string }> {
  const res = await postPact("/api/study-pact/create", {
    friendId,
    goalKind,
  });
  if (res.ok) notifyStudyPactChanged();
  return { ok: res.ok, message: res.message };
}

export async function respondToStudyPact(
  pactId: string,
  accept: boolean
): Promise<{ ok: boolean; message?: string }> {
  const res = await postPact("/api/study-pact/respond", { pactId, accept });
  if (res.ok) notifyStudyPactChanged();
  return { ok: res.ok, message: res.message };
}

export async function endStudyPact(
  pactId: string
): Promise<{ ok: boolean; message?: string }> {
  const res = await postPact("/api/study-pact/end", { pactId });
  if (res.ok) notifyStudyPactChanged();
  return { ok: res.ok, message: res.message };
}

export async function dismissStudyPactNotification(
  notificationId: string
): Promise<{ ok: boolean; message?: string }> {
  const res = await postPact("/api/study-pact/notifications/seen", {
    notificationId,
  });
  if (res.ok) notifyStudyPactChanged();
  return { ok: res.ok, message: res.message };
}

// Serialized so a burst of flashcard grades lands one event at a
// time server-side (each event is +1; parallel calls could read
// the same count and lose increments).
let progressChain: Promise<void> = Promise.resolve();

/**
 * Record ONE real activity event toward active pacts. Fire and
 * forget from activity hooks — studying never blocks on it, and
 * a failure (signed out, migration not applied, offline) simply
 * records nothing rather than faking progress locally.
 */
export function recordStudyPactActivity(kind: StudyPactGoalKind): void {
  progressChain = progressChain
    .then(async () => {
      const { localDate } = localDateAndHour();
      const res = await postPact("/api/study-pact/progress", {
        kind,
        localDate,
      });
      if (res.ok) notifyStudyPactChanged();
    })
    .catch(() => {
      // Never break studying for pact bookkeeping.
    });
}
