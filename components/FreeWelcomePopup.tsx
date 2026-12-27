"use client";

import { useEffect, useRef, useState } from "react";
import {
  Backpack,
  CheckCircle2,
  Crown,
  Loader2,
  Presentation,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import ScholarCheckoutButton from "./ScholarCheckoutButton";
import {
  enterSchoolRoleCode,
  type RoleCodeCompleteResult,
  type RoleCodeVerifyResult,
} from "@/lib/roleCodeEntry";
import { ROLE_LABELS, type OnboardingRole } from "@/lib/roleCodes";
import { getSupabase } from "@/lib/supabase";
import { joinSchool as joinSchoolMembership } from "@/lib/schoolSupabase";
import { authedFetch } from "@/lib/authedFetch";
import { onboardingLocalStorage } from "@/lib/onboarding";
import {
  joinMessageClassName,
  pendingTeacherWaitingMessage,
} from "@/lib/accountModalUx";
import {
  FREE_WELCOME_UPGRADE_LABEL,
  markFreeWelcomePopupSeen,
  WELCOME_CODE_SECTIONS,
  type WelcomeCodeSection,
  type WelcomeCodeSectionId,
} from "@/lib/freeWelcomePopup";

/**
 * Free-plan welcome popup (Wave 30 Job B, Dec 9 2026).
 *
 * Shows once, after a Free-plan signup finishes (or skips)
 * onboarding — never on top of the onboarding wizard (the page
 * gates on the wizard being closed) and never again for the same
 * account (dismissal remembered per account in localStorage,
 * lib/freeWelcomePopup.ts).
 *
 * Two paths, both reusing existing entry points — nothing new is
 * invented here:
 *   (a) Upgrade — the existing ScholarCheckoutButton (POST
 *       /api/checkout { plan: "scholar" } → Stripe Checkout).
 *       Stripe stays in test mode; no new checkout is built.
 *   (b) Join your school — five separate code sections (Admin,
 *       Principal, Teacher, Student, Tech), each calling
 *       enterSchoolRoleCode (lib/roleCodeEntry.ts), the wizard's
 *       own verification path. A successful code routes to the
 *       portal for that role (roleRoute) via onCodeJoined.
 *
 * Design follows the generic WelcomeModal (components/
 * WelcomeModal.tsx): fixed overlay, gradient top bar, card,
 * Escape / backdrop / X to close, scrollable body — a polished
 * on-brand modal, not a plain alert.
 */

const SECTION_ICONS: Record<
  WelcomeCodeSectionId,
  typeof ShieldCheck
> = {
  admin: ShieldCheck,
  principal: Crown,
  teacher: Presentation,
  student: Backpack,
  tech: Wrench,
};

type SectionState = {
  code: string;
  busy: boolean;
  message: { ok: boolean; text: string } | null;
  joined: boolean;
};

function initialSectionState(): Record<WelcomeCodeSectionId, SectionState> {
  const state = {} as Record<WelcomeCodeSectionId, SectionState>;
  for (const section of WELCOME_CODE_SECTIONS) {
    state[section.id] = { code: "", busy: false, message: null, joined: false };
  }
  return state;
}

export default function FreeWelcomePopup({
  open,
  userId,
  onClose,
  onCodeJoined,
}: {
  open: boolean;
  userId: string | null;
  /** Close / skip — the page hides the popup this session. */
  onClose: () => void;
  /** A code verified and saved: the page refreshes auth and
   *  routes to the portal for this role. */
  onCodeJoined: (
    role: OnboardingRole,
    schoolName: string | null,
    ownerBypass: boolean,
  ) => void;
}) {
  const [sections, setSections] =
    useState<Record<WelcomeCodeSectionId, SectionState>>(initialSectionState);
  const joinTimerRef = useRef<number | null>(null);

  // The delayed route after a successful join is cancelled if the
  // popup unmounts first — a timer firing into an unmounted
  // component must never navigate.
  useEffect(() => {
    return () => {
      if (joinTimerRef.current !== null) {
        window.clearTimeout(joinTimerRef.current);
      }
    };
  }, []);

  // Close on Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  function markSeen() {
    markFreeWelcomePopupSeen(onboardingLocalStorage(), userId);
  }

  function close() {
    markSeen();
    onClose();
  }

  function setSection(
    id: WelcomeCodeSectionId,
    patch: Partial<SectionState>,
  ) {
    setSections((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  async function handleJoin(section: WelcomeCodeSection) {
    const state = sections[section.id];
    if (state.busy || state.joined) return;
    const role = section.role;
    setSection(section.id, { busy: true, message: null });
    try {
      const result = await enterSchoolRoleCode(
        {
          verifyCode: async (code, verifyRole) => {
            const res = await fetch("/api/onboarding/verify-role-code", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ code, role: verifyRole }),
            });
            const json = (await res.json().catch(() => null)) as
              | RoleCodeVerifyResult
              | null;
            return (
              json ?? {
                ok: false,
                reason: "Something went wrong — try again in a moment.",
              }
            );
          },
          completeOnboarding: async (body) => {
            const res = await authedFetch("/api/onboarding/complete", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            });
            const json = (await res.json().catch(() => null)) as
              | RoleCodeCompleteResult
              | null;
            return {
              ok: json?.ok === true,
              reason:
                typeof json?.reason === "string" ? json.reason : undefined,
              membershipCreated:
                typeof json?.membershipCreated === "boolean"
                  ? json.membershipCreated
                  : undefined,
              membershipError:
                typeof json?.membershipError === "string" &&
                json.membershipError !== ""
                  ? json.membershipError
                  : undefined,
              // Wave 32 Job B — the machine-readable membership
              // failure reason: "teacher-seat-cap" is a failed
              // join (the helper returns ok: false with the cap
              // message), not a success with a roster note.
              membershipReason:
                typeof json?.membershipReason === "string" &&
                json.membershipReason !== ""
                  ? json.membershipReason
                  : undefined,
            };
          },
          joinSchool: async (schoolId, joinUserId, joinRole) => {
            const session = (await getSupabase()?.auth.getSession())?.data
              .session ?? null;
            if (!session?.user || session.user.id !== joinUserId) return false;
            return (
              (await joinSchoolMembership(
                schoolId,
                session.user.id,
                joinRole,
                session.access_token,
              )) !== null
            );
          },
          userId,
        },
        { code: state.code, role },
      );
      if (!result.ok) {
        // Wave 32 Job B — a failed join STAYS HERE: the cap
        // message (or any other failure) shows under this
        // section's input in red, the popup does not close, is
        // not marked seen, and does not route. The old shape
        // returned ok: true with the cap as a roster note, so
        // this branch never ran for a saturated cap — the success
        // branch below showed "You're in! … Taking you to your
        // portal…" for 1.2s, marked the popup seen, and routed
        // to a portal the user cannot use, which the user saw as
        // the Join closing with no message at all. A failed join
        // also leaves the profile (and badge) Free — /complete
        // restores the previous onboarding role on a cap — so
        // the popup's gate stays open and the user can retry
        // here once a seat frees.
        setSection(section.id, {
          busy: false,
          message: { ok: false, text: result.message },
        });
        return;
      }
      const label = ROLE_LABELS[result.role];
      // Wave 35 Job B — a teacher join lands PENDING approval:
      // waiting copy, no "Taking you to your portal", and the
      // parent is told at once (below) so it refreshes the
      // pending state without routing or closing this popup.
      const pendingTeacher =
        result.role === "teacher" && !result.ownerBypass && result.rosterOk;
      const success = pendingTeacher
        ? pendingTeacherWaitingMessage(result.schoolName)
        : result.ownerBypass
          ? `You're in! Owner access unlocked — you're set up as ${label}.`
          : `You're in! You're set up as ${label} at ${result.schoolName ?? "your school"}.`;
      setSection(section.id, {
        busy: false,
        joined: true,
        message: {
          ok: true,
          text: pendingTeacher
            ? success
            : result.rosterOk || !result.rosterNote
              ? `${success} Taking you to your portal…`
              : `${success} ${result.rosterNote} Taking you to your portal…`,
        },
      });
      // The popup has done its job for this account — never show
      // it again, even though the user is leaving for a portal
      // (their plan is no longer Free, so the gate would hide it
      // anyway on return).
      markSeen();
      if (pendingTeacher) {
        onCodeJoined(result.role, result.schoolName, result.ownerBypass);
        return;
      }
      joinTimerRef.current = window.setTimeout(() => {
        onCodeJoined(result.role, result.schoolName, result.ownerBypass);
      }, 1200);
    } catch {
      setSection(section.id, {
        busy: false,
        message: {
          ok: false,
          text: "Couldn't reach the server — check your connection and try again.",
        },
      });
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-ink-900/50 p-4 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to StudySMART — you're on the Free plan"
      onClick={close}
    >
      <div
        className="card animate-pop my-4 w-full max-w-lg overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-1.5 w-full bg-gradient-to-r from-brand-500 via-brand-400 to-accent-400" />
        <div className="max-h-[85dvh] overflow-y-auto p-6">
          <div className="flex items-start justify-between gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow">
              <Sparkles className="h-5 w-5" />
            </span>
            <button
              type="button"
              onClick={close}
              aria-label="Close welcome"
              className="rounded-lg p-2 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <h3 className="mt-4 text-xl font-extrabold tracking-tight">
            Welcome to StudySMART
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-500">
            You&apos;re on the{" "}
            <span className="font-bold text-ink-900">Free plan</span> — a
            taste of every tool, with daily limits. Upgrade for unlimited
            everything, or join your school to unlock your school&apos;s
            portals.
          </p>

          {/* Upgrade — the existing Scholar upgrade entry point. */}
          <div className="mt-5 rounded-2xl border border-brand-200 bg-brand-50/70 p-4">
            <p className="text-sm font-bold tracking-tight text-ink-900">
              Go unlimited with Scholar
            </p>
            <p className="mt-1 text-sm leading-relaxed text-ink-600">
              Unlimited guides, games, practice and more — $5.99/month,
              cancel anytime.
            </p>
            {/* The tap itself marks the popup seen: the user chose
                the upgrade path, so the welcome has done its job
                even if checkout itself is not connected yet. */}
            <span
              className="mt-3 block"
              onClickCapture={() => markSeen()}
            >
              <ScholarCheckoutButton
                label={FREE_WELCOME_UPGRADE_LABEL}
                className="btn-primary w-full justify-center"
                returnTo="/"
              />
            </span>
          </div>

          {/* Join your school — five separate code sections, one
              per role. Each verifies through the wizard's own
              role-code path and routes to that role's portal. */}
          <div className="mt-6">
            <p className="eyebrow">Join your school</p>
            <p className="mt-1 text-sm leading-relaxed text-ink-500">
              Got a code from your school? Enter it for your role below —
              each code unlocks its own portal.
            </p>
            <div className="mt-3 space-y-3">
              {WELCOME_CODE_SECTIONS.map((section) => {
                const Icon = SECTION_ICONS[section.id];
                const state = sections[section.id];
                return (
                  <div
                    key={section.id}
                    className="rounded-2xl border border-ink-200 bg-white/70 p-4"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink-100 text-ink-700">
                        <Icon className="h-4 w-4" />
                      </span>
                      <div>
                        <p className="text-sm font-bold tracking-tight text-ink-900">
                          {section.title}
                        </p>
                        <p className="text-xs leading-relaxed text-ink-500">
                          {section.unlocks}
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 flex gap-2">
                      <input
                        type="text"
                        value={state.code}
                        disabled={state.busy || state.joined}
                        onChange={(e) =>
                          setSection(section.id, {
                            code: e.target.value.toUpperCase(),
                            message: null,
                          })
                        }
                        placeholder={section.placeholder}
                        aria-label={`${section.title} school code`}
                        autoCapitalize="characters"
                        autoCorrect="off"
                        spellCheck={false}
                        className="min-w-0 flex-1 rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm font-semibold tracking-wide text-ink-900 placeholder:font-normal placeholder:text-ink-400 focus:border-brand-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void handleJoin(section)}
                        disabled={
                          state.busy || state.joined || !state.code.trim()
                        }
                        className="btn-primary btn-sm shrink-0"
                      >
                        {state.busy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : null}
                        {state.joined ? "Joined" : "Join"}
                      </button>
                    </div>
                    {state.message && (
                      <p
                        role={state.message.ok ? undefined : "alert"}
                        className={`${joinMessageClassName(state.message.ok)} flex items-start gap-1.5 text-xs leading-relaxed`}
                      >
                        {state.message.ok ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        ) : null}
                        {state.message.text}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={close}
            className="btn-secondary mt-6 w-full justify-center"
          >
            Maybe later — start studying
          </button>
          <p className="mt-3 text-center text-xs font-medium text-ink-400">
            You can join your school anytime later, from your account.
          </p>
        </div>
      </div>
    </div>
  );
}
