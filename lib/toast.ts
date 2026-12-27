/**
 * Wave 107 — global toast confirmations (Linear/Notion pattern).
 * Any component can fire `toast("Copied")` without prop-drilling;
 * <ToastHost/> in the root layout renders them. Event-based so it
 * works from non-React code too, and silently no-ops on the server.
 */
export type ToastKind = "success" | "info" | "error";

export interface ToastDetail {
  id: number;
  message: string;
  kind: ToastKind;
  actionLabel?: string;
  /** Window event name fired when the action button is tapped. */
  actionEvent?: string;
}

export const TOAST_EVENT = "studysmart:toast";

let nextId = 1;

export function normalizeToast(
  message: string,
  kind: ToastKind = "success",
  action?: { label: string; event: string },
): ToastDetail | null {
  const text = message.trim().slice(0, 160);
  if (!text) return null;
  return {
    id: nextId++,
    message: text,
    kind,
    actionLabel: action?.label,
    actionEvent: action?.event,
  };
}

export function toast(
  message: string,
  kind: ToastKind = "success",
  action?: { label: string; event: string },
): void {
  if (typeof window === "undefined") return;
  const detail = normalizeToast(message, kind, action);
  if (!detail) return;
  window.dispatchEvent(new CustomEvent<ToastDetail>(TOAST_EVENT, { detail }));
}
