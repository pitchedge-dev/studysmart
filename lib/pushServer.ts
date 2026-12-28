/**
 * Wave 112 — server-side Web Push sender.
 * Active only when VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are set in
 * the server env and migration 0112 is applied. Callers get a
 * plain {sent, skipped} result; nothing is faked when unconfigured.
 * Only the important categories in lib/notifications.ts may be sent.
 */
import webpush from "web-push";
import { createClient } from "@supabase/supabase-js";
import type { NotificationCategory } from "./notifications";

export function pushConfigured(): boolean {
  return Boolean(
    process.env.VAPID_PUBLIC_KEY &&
      process.env.VAPID_PRIVATE_KEY &&
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
}

export async function sendPushToUser(
  userId: string,
  category: NotificationCategory,
  title: string,
  body: string,
  url = "/",
): Promise<{ sent: number; skipped: string | null }> {
  if (!pushConfigured()) {
    return { sent: 0, skipped: "VAPID keys not set on the server yet." };
  }
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT ?? "mailto:notifications@studysmart.app",
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
  const { data, error } = await admin
    .from("push_subscriptions")
    .select("endpoint,p256dh,auth")
    .eq("user_id", userId);
  if (error) {
    return { sent: 0, skipped: "Push subscriptions table not available yet." };
  }
  let sent = 0;
  for (const row of data ?? []) {
    try {
      await webpush.sendNotification(
        {
          endpoint: row.endpoint,
          keys: { p256dh: row.p256dh, auth: row.auth },
        },
        JSON.stringify({ title, body, url, tag: `studysmart-${category}` }),
      );
      sent++;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        // Subscription expired — clean it up.
        await admin
          .from("push_subscriptions")
          .delete()
          .eq("endpoint", row.endpoint);
      }
    }
  }
  return { sent, skipped: null };
}
