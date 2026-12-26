"use client";
import { Calculator, CreditCard, Gift, Heart, PawPrint, School, Sparkles, Ticket } from "lucide-react";
import { PERSONALIZATION_OPEN_EVENT } from "@/lib/personalization";
import { GUIDED_TOUR_OPEN_EVENT } from "@/lib/guidedTour";

/**
 * Wave 55 — account-area quick links. Aarav (Dec 25): fans page,
 * pet and calculator were not findable in the account area. These
 * six tiles sit at the top of the signed-in account modal; each is
 * one tap to its real destination (events the page already
 * listens for, or real routes). Plan/redeem scroll within the modal.
 */
export default function AccountQuickLinks({ onClose, hasClassroom }: {
  onClose: () => void;
  hasClassroom?: boolean;
}) {
  const scrollTo = (id: string) =>
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const tiles = [
    { label: "My pet", desc: "Habitat & streak", icon: PawPrint, run: () => { onClose(); window.setTimeout(() => { window.dispatchEvent(new Event("pet-habitat-open")); document.getElementById("focus-timer")?.scrollIntoView({ behavior: "smooth" }); }, 200); } },
    { label: "Calculator", desc: "Graphing & scientific", icon: Calculator, run: () => { onClose(); window.setTimeout(() => window.dispatchEvent(new Event("calculator-open")), 120); } },
    { label: "Talk to the founder", desc: "Fans & feedback", icon: Heart, run: () => { window.location.href = "/founder"; } },
    hasClassroom
      ? { label: "My classroom", desc: "Tasks, teacher & squads", icon: School, run: () => { window.location.href = "/?section=tasks"; } }
      : { label: "Join a classroom", desc: "Enter a school code", icon: School, run: () => scrollTo("account-plan") },
    { label: "Plan & billing", desc: "Free unless coded", icon: CreditCard, run: () => scrollTo("account-plan") },
    { label: "Redeem a code", desc: "School, family, Scholar", icon: Ticket, run: () => scrollTo("account-redeem") },
    { label: "Help us decide", desc: "What should we build next?", icon: Sparkles, run: () => { onClose(); window.setTimeout(() => window.dispatchEvent(new Event("help-us-decide-open")), 150); } },
    { label: "Invite a friend", desc: "Both get a Scholar week", icon: Gift, run: () => scrollTo("account-invite") },
    { label: "Personalize", desc: "Grade, subjects & goal", icon: Sparkles, run: () => { onClose(); window.setTimeout(() => window.dispatchEvent(new Event(PERSONALIZATION_OPEN_EVENT)), 200); } },
    { label: "Take the tour", desc: "See where everything is", icon: Sparkles, run: () => { onClose(); window.setTimeout(() => window.dispatchEvent(new Event(GUIDED_TOUR_OPEN_EVENT)), 250); } },
  ];
  return (
    <div>
      <p className="text-[11px] font-extrabold uppercase tracking-wider text-ink-400">Quick links</p>
      <div className="mt-1.5 grid grid-cols-2 gap-2">
        {tiles.map((t) => (
          <button key={t.label} type="button" onClick={t.run}
            className="rounded-xl border border-ink-100 bg-white p-3 text-left shadow-sm transition hover:border-brand-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
            <t.icon className="h-4 w-4 text-brand-600" aria-hidden />
            <span className="mt-1 block text-sm font-extrabold tracking-tight text-ink-900">{t.label}</span>
            <span className="block text-xs text-ink-500">{t.desc}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
