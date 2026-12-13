"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { FounderPreviewStateId } from "@/lib/founderPreview";
/** Preview-only effective role/plan (sessionStorage). NEVER grants
 *  entitlements: server checks ignore this entirely. */
export type EffectiveView = { state: FounderPreviewStateId | null; effectiveRole: string; effectivePlan: string };
const MAP: Record<string, [string, string]> = {
  free: ["student", "free"], scholar: ["student", "scholar"], "family-child": ["student", "family"],
  parent: ["parent", "family"], teacher: ["teacher", "school"], admin: ["admin", "school"], tech: ["tech", "school"],
};
export function effectiveFor(state: FounderPreviewStateId | null): EffectiveView {
  const [effectiveRole, effectivePlan] = state ? MAP[state] : ["student", "free"];
  return { state, effectiveRole, effectivePlan };
}
const Ctx = createContext<EffectiveView>(effectiveFor(null));
export const useFounderPreview = () => useContext(Ctx);
export function setFounderPreviewSession(state: FounderPreviewStateId | null) {
  try { state ? sessionStorage.setItem("founder-preview-state", state) : sessionStorage.removeItem("founder-preview-state"); } catch {}
  window.dispatchEvent(new CustomEvent("founder-preview-change", { detail: state }));
}
export default function FounderPreviewProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<EffectiveView>(effectiveFor(null));
  useEffect(() => {
    const read = () => { try { setView(effectiveFor(sessionStorage.getItem("founder-preview-state") as FounderPreviewStateId | null)); } catch {} };
    read(); window.addEventListener("founder-preview-change", read);
    return () => window.removeEventListener("founder-preview-change", read);
  }, []);
  return <Ctx.Provider value={view}><div data-effective-role={view.effectiveRole} data-effective-plan={view.effectivePlan}>{children}</div></Ctx.Provider>;
}
