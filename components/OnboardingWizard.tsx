"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, X } from "lucide-react";
import { authedFetch } from "@/lib/authedFetch";
import { getSupabase } from "@/lib/supabase";
import { joinSchool } from "@/lib/schoolSupabase";
import {
  saveOnboardingChoice,
  schoolJoinForVerifiedRole,
  type OnboardingCompleteBody,
} from "@/lib/onboarding";
import {
  EMAILED_CODES_NOTICE,
  roleFromQueryParam,
  roleRoute,
  type OnboardingRole,
} from "@/lib/roleCodes";

/**
 * Onboarding wizard (Wave 8, Dec 6 2026) — Step 2 of the
 * sign-up/onboarding rewrite. Step 1 is the auth screen
 * (components/AuthModal.tsx). This wizard shows for a signed-in
 * account whose profile has onboarding_completed=false (migration
 * 0037 defaults new profiles to false) — Worker C mounts it behind
 * that gate in app/page.tsx.
 *
 * Flow:
 *   "Are you part of a school?" — No → individual learner (Free
 *   plan); Yes → pick 1 of 4 roles → enter the school's role code
 *   (verified server-side) → success screen → portal.
 *
 * Wave 12 (Dec 7 2026): the verified code is also what creates
 * the school membership — after /complete saves, the wizard
 * joins the school with the user's own session (student/teacher
 * only; RLS forbids self-insert for administration /
 * tech_department). Domain detection never creates a membership,
 * and the home page never auto-joins.
 *
 * Wave 11 (Dec 6 2026): tapping "No" SAVES the individual choice
 * immediately (POST /api/onboarding/complete { individual: true })
 * — the "You're set up" screen only shows after the save, never
 * before. A failed save never traps the user: the choice is kept
 * in a per-device localStorage mirror (lib/onboarding.ts) with an
 * honest "saved on this device, will sync" note, and the home
 * page retries the server save on the next refreshAuth. The same
 * applies on the school path: a code verified this session is the
 * real gate, so a failed /complete still lets the user enter the
 * portal.
 *
 * A low-key "Skip for now" link sits on every step: existing
 * accounts and the test accounts must never be trapped, and a new
 * user who skips can finish onboarding later. New users still land
 * on Step 2 first.
 *
 * No school names and no codes are invented here: the school name
 * on the success screen comes from the server's verify response,
 * and the code examples under the input are format illustrations
 * only (e.g. MENLO-TEACHER-4821). Every API failure shows the
 * server's reason inline — never a crash, never a fake success.
 *
 * Wave 9 Item 3 (Dec 6 2026): /schools-partner deep-links here
 * with ?role=<role> — the wizard preselects that role and jumps
 * to the code step. The code step states plainly that the school
 * was emailed all four role codes (EMAILED_CODES_NOTICE) and the
 * user enters the one for their role.
 */

type Step = "ask" | "individual" | "roles" | "code" | "success";

const ROLES: {
  id: OnboardingRole;
  label: string;
  description: string;
}[] = [
  {
    id: "student",
    label: "Student",
    description: "Study guides, Homework Helper, and Battle Arena for your classes.",
  },
  {
    id: "teacher",
    label: "Teacher",
    description: "Run your classroom — assignments, Study Mode, and your students' progress.",
  },
  {
    id: "administration",
    label: "Administration",
    description: "School-wide analytics and account management for your school.",
  },
  {
    id: "tech_department",
    label: "Tech Department",
    description: "Feature toggles, filters, tab-lock rules, and devices for your school.",
  },
];

/** Format illustration per role, shown under the code input so the
 *  user knows what a code looks like. These are examples, not real
 *  codes — the school gives each user their own code. */
const CODE_EXAMPLES: Record<OnboardingRole, string> = {
  student: "MENLO-STUDENT-7392",
  teacher: "MENLO-TEACHER-4821",
  administration: "MENLO-ADMIN-1234",
  tech_department: "MENLO-TECH-1234",
};

const ROLE_LABELS: Record<OnboardingRole, string> = {
  student: "Student",
  teacher: "Teacher",
  administration: "Administration",
  tech_department: "Tech Department",
};

/** Shown when the choice could only be saved on this device (the
 *  server was unreachable): honest about what happened, and the
 *  home page retries the server save on the next refreshAuth. */
const DEVICE_SAVED_NOTE =
  "Saved on this device — it will sync to your account when you're back online.";

type VerifyResult =
  | {
      ok: true;
      schoolId: string | null;
      schoolName: string | null;
      ownerBypass?: boolean;
    }
  | { ok: false; reason: string };

async function postJson(
  url: string,
  body: Record<string, unknown>,
  authed: boolean
): Promise<Record<string, unknown>> {
  const run = authed ? authedFetch : fetch;
  const res = await run(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return { ok: false, reason: "Something went wrong — try again in a moment." };
  }
}

export default function OnboardingWizard({
  email,
  initialRole,
  onDone,
  onSkip,
}: {
  email: string | null;
  /**
   * Wave 12 Fix 4: the role a signed-out /?role= trial deep link
   * preselected. The home page strips the ?role= param from the
   * URL when the make-an-account modal opens (so a reload does
   * not re-open it), so the wizard cannot re-read it from the URL
   * — this prop carries it across sign-up instead. When present
   * it wins over the URL; when absent the URL deep link below
   * still works (a signed-in visitor landing on /?role=<role>
   * directly). Never a completion-step change: the role only
   * picks the starting step.
   */
  initialRole?: OnboardingRole;
  onDone: () => void;
  onSkip: () => void;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("ask");
  const [role, setRole] = useState<OnboardingRole | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [schoolName, setSchoolName] = useState<string | null>(null);
  const [ownerBypass, setOwnerBypass] = useState(false);
  // True when the choice was saved on this device only (the server
  // could not be reached) — the wizard shows the honest sync note
  // instead of claiming the server has it.
  const [savedLocallyOnly, setSavedLocallyOnly] = useState(false);
  // True when the code verified but the roster join below failed
  // (network, or the row could not be written) — the success
  // screen says so honestly instead of claiming the roster has
  // the user. The portal still opens: the code verified, which
  // is the real gate.
  const [joinFailed, setJoinFailed] = useState(false);
  // Wave 13 Fix 1: the server's exact reason the membership row
  // was not created (from /complete's membershipError) — shown
  // verbatim on the success screen instead of the generic note,
  // so the next re-test can pinpoint the cause.
  const [joinReason, setJoinReason] = useState<string | null>(null);

  // Deep link from /schools-partner (?role=teacher … — see
  // onboardingLinkForRole in lib/roleCodes.ts): preselect the role
  // and jump straight to the code step, so the user only has to
  // type the code their school was emailed. Runs once, on mount —
  // after that the user owns the role: Back / "Pick a different
  // role" never re-applies the link. An unknown or missing role
  // leaves the wizard on its normal "Are you part of a school?"
  // first step. Read in an effect (not render) so server rendering
  // never touches window.
  //
  // Wave 12 Fix 4: the initialRole prop wins over the URL — a
  // signed-out visitor's ?role= param was stripped when the
  // make-an-account modal opened, so the prop is the only copy
  // left by the time the wizard mounts after sign-up.
  const deepLinkApplied = useRef(false);
  useEffect(() => {
    if (deepLinkApplied.current) return;
    deepLinkApplied.current = true;
    const linked =
      initialRole ??
      (typeof window === "undefined"
        ? null
        : roleFromQueryParam(
            new URLSearchParams(window.location.search).get("role"),
          ));
    if (!linked) return;
    setRole(linked);
    setCode("");
    setMessage(null);
    setStep("code");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** POST a /complete body with the signed-in token, shaped for
   *  saveOnboardingChoice (lib/onboarding.ts). membershipCreated
   *  rides through for the school path (Wave 12): true when the
   *  server created the membership row for the verified code.
   *  membershipError rides through too (Wave 13 Fix 1): the exact
   *  reason the row was not created, shown verbatim on the success
   *  screen instead of the generic roster note. */
  async function postComplete(
    body: OnboardingCompleteBody
  ): Promise<{
    ok: boolean;
    reason?: string;
    membershipCreated?: boolean;
    membershipError?: string;
  }> {
    const res = await postJson("/api/onboarding/complete", body, true);
    return {
      ok: res.ok === true,
      reason: typeof res.reason === "string" ? res.reason : undefined,
      membershipCreated:
        typeof res.membershipCreated === "boolean"
          ? res.membershipCreated
          : undefined,
      membershipError:
        typeof res.membershipError === "string" && res.membershipError !== ""
          ? res.membershipError
          : undefined,
    };
  }

  // Wave 11: tapping "No" SAVES the individual choice right away
  // (POST /api/onboarding/complete { individual: true }) — the old
  // flow only saved when "Start learning" was tapped, so a user
  // who hit "Skip for now" instead never saved anything and the
  // domain match then auto-joined them to a school. Only after
  // the save (server, or this-device mirror when the server cannot
  // be reached) does the "You're set up" screen show — never
  // before. "Skip for now" stays the escape on the ask step.
  async function handleIndividualNo() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setSavedLocallyOnly(false);
    try {
      const result = await saveOnboardingChoice(
        postComplete,
        typeof window === "undefined" ? null : window.localStorage,
        { individual: true }
      );
      setSavedLocallyOnly(result.saved === "device");
      setStep("individual");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyCode() {
    if (!role || busy) return;
    if (!code.trim()) {
      setMessage("Enter your school's code first.");
      return;
    }
    setBusy(true);
    setMessage(null);
    setSavedLocallyOnly(false);
    setJoinFailed(false);
    setJoinReason(null);
    try {
      const verify = (await postJson(
        "/api/onboarding/verify-role-code",
        { code: code.trim(), role },
        false
      )) as unknown as VerifyResult;
      if (verify.ok !== true) {
        // Failed code: show the server's reason verbatim and stay
        // on the code screen — the user can retype and retry.
        setMessage(
          verify.reason || "That code isn't recognised — check it and try again."
        );
        return;
      }
      setSchoolName(verify.schoolName);
      setOwnerBypass(verify.ownerBypass === true);
      // The code checked out — now record the onboarding result on
      // the profile. Wave 11: a failed /complete must not trap a
      // user whose code already verified this session — code
      // verification is the real gate. Save to the device mirror
      // when the server cannot save, show the honest sync note,
      // and still let the user enter the portal; the home page
      // retries the server save on the next refreshAuth.
      const complete = await saveOnboardingChoice(
        postComplete,
        typeof window === "undefined" ? null : window.localStorage,
        {
          schoolId: verify.schoolId,
          role,
          ...(verify.ownerBypass === true
            ? { ownerBypass: true }
            : {}),
          // Wave 12: the just-verified code rides along so
          // /complete can create the membership row for roles
          // that cannot self-insert (admin/tech) — it re-verifies
          // the code in-request before writing anything.
          code: code.trim(),
        }
      );
      // Wave 12 Fix 1: the verified code is what creates the
      // membership — join the school now, with the user's own
      // session, AFTER code verification (never before, never by
      // domain detection). RLS lets the user insert their own
      // student/approved or teacher/pending row; administration
      // and tech_department cannot self-insert, so those roles
      // get no row here (see schoolJoinForVerifiedRole — the
      // onboarding server route owns them). Exactly one row:
      // joinSchool upserts on (school_id, user_id), so a retry
      // can never duplicate it. A failed join never traps the
      // user — the code verified, so the portal opens and the
      // success screen says the roster part failed, honestly.
      const join = schoolJoinForVerifiedRole(role, verify.schoolId);
      // The server may already have created the row in /complete
      // (it re-verifies the code in-request) — then there is
      // nothing left to join. Otherwise join client-side now.
      // (A device-mirror save has no answer yet; the home retry
      // re-sends the code and creates it then.)
      const serverCreated =
        complete.saved === "server"
          ? complete.membershipCreated
          : undefined;
      if (join && serverCreated !== true) {
        const sb = getSupabase();
        const session = (await sb?.auth.getSession())?.data.session ?? null;
        const joined =
          session?.user &&
          (await joinSchool(
            join.schoolId,
            session.user.id,
            join.role,
            session.access_token
          ));
        if (!joined) setJoinFailed(true);
      } else if (
        // Administration / tech_department have no client-side join
        // (RLS forbids self-insert) — the server was asked to
        // create the row in /complete, so its answer decides the
        // honest note. Wave 13 Fix 1: the server's exact reason
        // rides along (complete.membershipError) and is shown
        // verbatim instead of the generic note.
        serverCreated === false
      ) {
        setJoinFailed(true);
        setJoinReason(
          complete.saved === "server" && complete.membershipError
            ? complete.membershipError
            : null
        );
      }
      setSavedLocallyOnly(complete.saved === "device");
      setStep("success");
    } catch {
      setMessage("Couldn't reach the server — check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function handleEnterPortal() {
    if (!role) return;
    // The wizard is done — land in the portal for this role, then
    // tell the parent to unmount the wizard.
    router.push(roleRoute(role));
    onDone();
  }

  const roleLabel = role ? ROLE_LABELS[role] : "";
  // The code hint names the role word the school's code carries
  // (STUDENT / TEACHER / ADMIN / TECH — lib/roleCodes.ts).
  const codeHint = role
    ? `Codes look like ${CODE_EXAMPLES[role]} — your school gives you the code.`
    : "";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/50 p-4 backdrop-blur-sm sm:items-center">
      <div className="card my-auto max-h-[90dvh] w-full max-w-md overflow-y-auto p-6 shadow-lift animate-pop">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold tracking-tight">
            Finish setting up your account
          </h2>
          <button
            type="button"
            onClick={onSkip}
            aria-label="Skip onboarding for now"
            className="rounded-full p-2 text-ink-400 hover:bg-ink-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {email && (
          <p className="mt-1 text-xs text-ink-400">Signed in as {email}</p>
        )}

        {step === "ask" && (
          <div className="mt-4 space-y-3">
            <p className="text-sm font-bold">Are you part of a school?</p>
            <p className="text-sm leading-relaxed text-ink-600">
              If your school uses StudySMART, pick Yes and enter the code
              your school gave you — it unlocks your school portal. If
              not, pick No and learn on your own.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={handleIndividualNo}
                disabled={busy}
                className="btn-secondary justify-center py-3 text-base"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                No
              </button>
              <button
                type="button"
                onClick={() => {
                  setMessage(null);
                  setStep("roles");
                }}
                className="btn-primary justify-center py-3 text-base"
              >
                Yes
              </button>
            </div>
          </div>
        )}

        {step === "individual" && (
          <div className="mt-4 space-y-3">
            <p className="text-sm font-bold">
              You&apos;re set up as an individual learner
            </p>
            <p className="text-sm leading-relaxed text-ink-600">
              Free plan: 2 study guides a week, 4 Homework Helper problems,
              10 Battle Arena games. Upgrade to Scholar anytime for
              unlimited access.
            </p>
            {/* The choice is already saved by the time this screen
                shows (tapping "No" saved it) — "Start learning"
                just closes the wizard. When the server could not be
                reached the note below says so honestly. */}
            {savedLocallyOnly && (
              <p className="feedback-neutral">{DEVICE_SAVED_NOTE}</p>
            )}
            <button
              type="button"
              onClick={onDone}
              className="btn-primary w-full justify-center"
            >
              Start learning
            </button>
            {message && <p className="feedback-neutral">{message}</p>}
          </div>
        )}

        {step === "roles" && (
          <div className="mt-4 space-y-3">
            <p className="text-sm font-bold">What&apos;s your role at your school?</p>
            <div className="space-y-2">
              {ROLES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setRole(r.id);
                    setCode("");
                    setMessage(null);
                    setStep("code");
                  }}
                  className="w-full rounded-xl border border-ink-200 p-3 text-left transition hover:border-brand-400 hover:bg-brand-50"
                >
                  <span className="block text-sm font-bold">{r.label}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">
                    {r.description}
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setStep("ask")}
              className="text-xs font-semibold text-ink-500 underline"
            >
              ← Back
            </button>
          </div>
        )}

        {step === "code" && role && (
          <div className="mt-4 space-y-3">
            <p className="text-sm font-bold">
              Enter your school&apos;s {roleLabel} code
            </p>
            {/* The codes live in the school's email, not here: the
                school was emailed all four role codes, and the user
                types the one for their role. (EMAILED_CODES_NOTICE,
                lib/roleCodes.ts — it names all four codes.) */}
            <p className="text-sm leading-relaxed text-ink-600">
              {EMAILED_CODES_NOTICE}
            </p>
            <p className="text-sm leading-relaxed text-ink-600">
              {codeHint}
            </p>
            <div>
              <label className="text-sm font-bold" htmlFor="onboarding-code">
                {roleLabel} code
              </label>
              <input
                id="onboarding-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder={CODE_EXAMPLES[role]}
                autoCapitalize="characters"
                autoComplete="off"
                className="input mt-1 uppercase"
              />
              <p className="mt-1 text-xs text-ink-400">
                Codes are case-insensitive — your school gives you the code.
              </p>
            </div>
            {message && <p className="feedback-neutral">{message}</p>}
            <button
              type="button"
              onClick={handleVerifyCode}
              disabled={busy || !code.trim()}
              className="btn-primary w-full justify-center"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Check my code
            </button>
            <button
              type="button"
              onClick={() => {
                setCode("");
                setMessage(null);
                setStep("roles");
              }}
              className="text-xs font-semibold text-ink-500 underline"
            >
              ← Pick a different role
            </button>
          </div>
        )}

        {step === "success" && role && (
          <div className="mt-4 space-y-3">
            <p className="text-sm font-bold">You&apos;re in!</p>
            <p className="text-sm leading-relaxed text-ink-600">
              {ownerBypass
                ? `Owner access unlocked — you're set up as ${roleLabel}.`
                : `You're set up as ${roleLabel} at ${schoolName ?? "your school"}.`}
            </p>
            {savedLocallyOnly && (
              <p className="feedback-neutral">{DEVICE_SAVED_NOTE}</p>
            )}
            {joinFailed && (
              <p className="feedback-neutral">
                {joinReason ??
                  "We couldn't add you to your school's roster just yet — your code is verified and your portal is open."}
              </p>
            )}
            <button
              type="button"
              onClick={handleEnterPortal}
              className="btn-primary w-full justify-center"
            >
              Enter your portal
            </button>
          </div>
        )}

        {/* Skip is on every step — nobody is ever trapped in
            onboarding. Skipping leaves onboarding incomplete, so the
            wizard shows again next sign-in until it is finished. */}
        {step !== "success" && (
          <button
            type="button"
            onClick={onSkip}
            className="mt-4 w-full text-center text-xs font-semibold text-ink-400 underline"
          >
            Skip for now
          </button>
        )}
      </div>
    </div>
  );
}
