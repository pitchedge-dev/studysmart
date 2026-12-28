"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, X } from "lucide-react";
import { authedFetch } from "@/lib/authedFetch";
import { getSupabase } from "@/lib/supabase";
import {
  UNREGISTERED_SCHOOL_BANNER,
  shouldShowUnregisteredSchoolBanner,
} from "@/lib/googleSchoolAccess";
import { joinSchool } from "@/lib/schoolSupabase";
import { membershipFailureMessage } from "@/lib/membershipForVerifiedCode";
import { isTeacherSeatCapFailure } from "@/lib/roleCodeEntry";
import {
  joinMessageClassName,
  pendingTeacherWaitingMessage,
} from "@/lib/accountModalUx";
import {
  clearTrialRoleLocally,
  clearVerifiedTrialCodeLocally,
  clearVerifiedTrialCodeUnlessRole,
  onboardingLocalStorage,
  readTrialRoleLocally,
  readVerifiedTrialCodeLocally,
  resolvePostAuthLinkedRole,
  saveOnboardingChoice,
  saveVerifiedTrialCodeLocally,
  schoolJoinForVerifiedRole,
  verifiedCodeForRole,
  type OnboardingCompleteBody,
  type VerifiedTrialCode,
} from "@/lib/onboarding";
import {
  EMAILED_CODES_NOTICE,
  ROLE_CODE_EXAMPLES,
  ROLE_LABELS,
  roleFromQueryParam,
  roleRoute,
  type OnboardingRole,
} from "@/lib/roleCodes";
import {
  classifyScholarRedeemResult,
  isScholarCodeFormat,
  normalizeScholarCode,
} from "@/lib/scholarCodes";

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
 * Wave 25 Job C (Dec 9 2026): the wizard also opens BEFORE any
 * account exists — preAuth mode — for a signed-out /?role=
 * visitor. The Dec 9 re-test found the link opening the generic
 * make-an-account form first, with the code step only after
 * sign-up; the link now opens the wizard directly on the code
 * step, the code verifies (no session needed), and the account
 * is created second. Only the roles + code steps are reachable
 * pre-auth; the verified code crosses the sign-up gap in
 * localStorage (lib/onboarding.ts) and the post-sign-up wizard
 * pre-fills it.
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
 *
 * Wave 14 Job 1 (Dec 7 2026): the fifth sign-up option — Scholar.
 * The first step also offers "I have a Scholar access code", which
 * opens a code step that redeems the code for Scholar
 * (POST /api/scholar-code/redeem, migration 0046). No code for
 * any of the five options — four school roles + Scholar — means
 * the Free plan, automatically. The individual ("No") screen also
 * carries a compact Scholar-code entry, for a code typed after
 * choosing Free, and its "Upgrade to Scholar" line links to
 * /scholar.
 *
 * Wave 33 Job B (Dec 10 2026): the pilot teacher seat cap on the
 * WIZARD path. Wave 32 fixed the popup / Account-modal path
 * (lib/roleCodeEntry.ts: a cap refusal is a failed join), but the
 * wizard never saw membershipReason — its postComplete dropped
 * it, and its teacher branch fell through to the client-side
 * join and the success screen, so a saturated cap showed
 * "You're in! You're set up as Teacher" with the generic
 * "your portal is open" note instead of the cap message, and the
 * profile kept onboarding_school_role = teacher with no
 * membership row (badge Teacher, popup gate closed). A cap now
 * stops in handleVerifyCode right after the save: the cap
 * message shows in red on the code step, the client join is
 * never attempted, the /?role= handoff is kept for a retry, and
 * the wizard never reaches its success screen. The server has
 * already restored the profile to its pre-call columns
 * (/complete), so the badge stays Free and the popup gate stays
 * open. No loop: nothing here re-submits, and the device mirror
 * was already cleared by the ok:true save.
 */

type Step =
  | "ask"
  | "individual"
  | "roles"
  | "code"
  | "success"
  | "scholar-code"
  | "scholar-success";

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
    id: "music_teacher",
    label: "Music Teacher",
    description: "Band, orchestra & choir — assign Music Studio practice and run your ensembles.",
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

/** (ROLE_LABELS and ROLE_CODE_EXAMPLES now live in
 *  lib/roleCodes.ts, shared with the in-app role-code entry in
 *  the Your Account modal — Wave 18 Job A.) */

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
  verifiedSchoolName,
  preAuth,
  verifiedTrialCode,
  resumeStep,
  onCodeVerified,
  onManualRolePick,
  onStepChange,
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
  /**
   * Wave 15 Job 1: the verified active school the home page's
   * school detection already matched for this email (a paid
   * School Plan or an active 30-day pilot — never a bare domain
   * match). When present the ask step names the school and
   * highlights Yes — the user still chooses; picking No goes to
   * Free. When absent (unregistered domain, expired pilot, or a
   * plain personal email) the ask step is unchanged.
   */
  verifiedSchoolName?: string | null;
  /**
   * Wave 25 Job C — signed-out code-first mode: the wizard opens
   * directly on the code step for a /?role= visitor who has no
   * account yet (the code check needs no session, so the code
   * verifies FIRST and the account is created second). Only the
   * roles + code steps are reachable here — there is no ask step
   * (its No path saves an individual choice, which needs a
   * session) and no success step (completion + roster join need
   * one too). On a verified code the wizard saves the verified
   * handoff and calls onCodeVerified; the parent then opens the
   * make-an-account modal, and the post-sign-up wizard pre-fills
   * the code from that handoff.
   */
  preAuth?: boolean;
  /** Pre-auth only: a code just verified, for the parent to carry
   *  into account creation. Never called post-auth. */
  onCodeVerified?: (verified: VerifiedTrialCode) => void;
  /**
   * Wave 26 Job C — the code the pre-auth wizard already
   * verified, carried in the parent's React state (not
   * localStorage). The Dec 9 re-test's teacher failure lost
   * the handoff between verify and mount: the wizard showed
   * "ask" with an empty code box while the signup modal had
   * shown "already checked" — the code existed, but the only
   * copies the wizard read (localStorage + trialRole state)
   * were wiped by a sign-out cleanup racing the sign-in
   * burst. This prop is the copy that cleanup never touches,
   * so the post-sign-up wizard pre-fills from it first and
   * falls back to storage (the confirmation-reload path, where
   * in-memory state dies). Only pre-fills when its role
   * matches the role on screen.
   */
  verifiedTrialCode?: VerifiedTrialCode;
  /**
   * Wave 26 Job C — resume on the individual screen after a
   * detection re-run remounts the wizard: the "No" choice is
   * already saved, so the fresh mount must come back here
   * instead of "ask" with the stale link role re-applied. Set
   * by the parent from onStepChange; only "individual" is
   * resumable (it needs no role or school state — the success
   * screens do, so they are not resumed).
   */
  resumeStep?: "individual";
  /**
   * Wave 25 Job C — the user picked a role by hand on the roles
   * step. The parent keeps its trialRole state in sync, so a
   * wizard remount re-applies the PICKED role (not the stale link
   * role the prop carried on mount) and the signup modal names
   * the right role. Without this, a pre-auth visitor who picked
   * a different role and then verified would get the link role
   * back from the page state on the next mount.
   */
  onManualRolePick?: (role: OnboardingRole) => void;
  /**
   * Wave 26 Job C — the step just changed to one that resolves
   * the /?role= handoff (individual choice, verified-code
   * success, Scholar success). The parent clears its in-memory
   * trial state NOW — not when the wizard finishes — so a
   * detection re-run remount before "Start learning" / "Enter
   * your portal" cannot re-apply the stale initialRole prop and
   * yank the user back to the code step. The wizard already
   * cleared the stored copies at these transitions; the prop is
   * the copy it could not clear itself.
   */
  onStepChange?: (step: Step) => void;
  onDone: () => void;
  onSkip: () => void;
}) {
  const router = useRouter();
  // Wave 26 Job C — a remount resumes the individual screen
  // when the parent says the choice was already made (see
  // resumeStep above); every other mount starts on "ask" and
  // the deep-link effect below decides from there.
  const [step, setStep] = useState<Step>(resumeStep ?? "ask");
  const [role, setRole] = useState<OnboardingRole | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Wave 33 Job B — true when `message` is an error (the pilot
  // teacher seat cap), rendered red (feedback-wrong) on the code
  // step instead of the neutral note every other message gets.
  // Reset everywhere the message is cleared, so a stale flag can
  // never turn a later neutral message red.
  const [messageIsError, setMessageIsError] = useState(false);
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
  // Wave 14 Job 1: Scholar access code entry (the fifth sign-up
  // option). The code is redeemed against the signed-in session —
  // the server decides (migration 0046), and the message is the
  // server's answer in plain language, never a fake success.
  const [scholarCode, setScholarCode] = useState("");
  const [scholarCodeBusy, setScholarCodeBusy] = useState(false);
  const [scholarCodeMessage, setScholarCodeMessage] = useState<
    string | null
  >(null);
  // The compact Scholar-code form on the individual ("No") screen
  // starts collapsed — the Free setup is the screen, the code is
  // an extra for someone who has one.
  const [showIndividualScholarCode, setShowIndividualScholarCode] =
    useState(false);

  // Deep link from /schools-partner (?role=teacher … — see
  // onboardingLinkForRole in lib/roleCodes.ts): preselect the role
  // and jump straight to the code step, so the user only has to
  // type the code their school was emailed. An unknown or missing
  // role leaves the wizard on its normal "Are you part of a
  // school?" first step. Read in an effect (not render) so server
  // rendering never touches window.
  //
  // Wave 12 Fix 4: the initialRole prop wins over the URL — a
  // signed-out visitor's ?role= param was stripped when the
  // make-an-account modal opened, so the prop is the only copy
  // left by the time the wizard mounts after sign-up.
  //
  // Wave 16 Job D(b): the prop is NOT the only copy any more — it
  // dies on the email-confirmation reload (the sign-up has no
  // session yet, so the wizard mounts fresh with no prop and the
  // param already stripped, and the role step showed all four
  // roles unselected — Dec 8 re-test). The role is also persisted
  // in localStorage when the modal opens (lib/onboarding.ts
  // saveTrialRoleLocally); this effect reads that stored copy
  // second, the live URL third.
  //
  // Wave 18 Job B — the stored copy is NOT consumed when it
  // applies any more. Wave 16 cleared it here, but the wizard
  // does not mount once on the confirmation reload: the page
  // runs refreshAuth() three times (mount, INITIAL_SESSION,
  // SIGNED_IN echo), each landing a fresh onboardingState
  // object, and every school-detection re-run unmounts the
  // wizard (setSchoolDetectionSettled(false)) and remounts it
  // with its role/step state destroyed. The first mount applied
  // the role and deleted the only surviving copy; the remount
  // then found nothing — prop dead, param stripped, storage
  // empty — and the roles step showed all four cards plain.
  // The copy now survives remounts (a remount re-resolves the
  // same role) and is cleared only when the handoff resolves:
  // the user picks a role, chooses individual, verifies a code,
  // redeems a Scholar code, or the wizard is done / skipped
  // (clearStoredTrialRole below). It also re-runs when
  // initialRole changes (a late handoff after mount), once per
  // distinct value — after that the user owns the role: Back /
  // "Pick a different role" never re-applies the link, and a
  // manual pick clears the stored copy so a later remount can
  // never override it.
  // Wave 26 Job C — the verified code for one role: the
  // parent's in-memory copy first (the copy the sign-out
  // cleanup never touches), the stored copy second (the
  // confirmation-reload path, where in-memory state dies).
  // Either copy only counts when its role matches — a code
  // verified for another role is never pre-filled.
  function codeForRole(role: OnboardingRole): string | null {
    const fromProp = verifiedCodeForRole(verifiedTrialCode, role);
    if (fromProp) return fromProp;
    const stored = readVerifiedTrialCodeLocally(onboardingLocalStorage());
    return stored && stored.role === role ? stored.code : null;
  }

  const deepLinkApplied = useRef(false);
  const appliedInitialRole = useRef<OnboardingRole | null>(null);
  useEffect(() => {
    const applyLinked = (linked: OnboardingRole) => {
      setRole(linked);
      // Wave 25 Job C: a code verified BEFORE sign-up (the /?role=
      // code-first flow) is pre-filled when the wizard mounts
      // after account creation — the student taps "Check my code"
      // instead of retyping it. Wave 26 Job C: the parent's
      // in-memory copy is read first — it is the copy the
      // sign-out cleanup racing the sign-in burst cannot delete
      // (Dec 9 re-test: teacher lost both stored copies and the
      // trialRole state, and the code box came up empty while the
      // signup modal had shown "already checked"). Only when the
      // handoff's role matches the linked role; a code verified
      // for another role is never pre-filled. In pre-auth mode
      // nothing is verified yet, so this reads null and the field
      // stays empty.
      setCode(codeForRole(linked) ?? "");
      setMessage(null);
      setMessageIsError(false);
      setStep("code");
    };
    // Wave 26 Job C — resuming the individual screen after a
    // detection re-run remount: the "No" choice is already
    // saved, so the deep link must never re-apply here — the
    // user chose individual, not a school role, and the stale
    // link role would yank them back to the code step.
    if (resumeStep === "individual") return;
    // Never override a role the student picked themselves: a
    // manual pick clears the stored copy, so a late handoff
    // must not re-apply over it.
    if (role !== null) return;
    if (!deepLinkApplied.current) {
      const stored = readTrialRoleLocally(onboardingLocalStorage());
      // Wave 26 Job C — the verified role is a fourth source,
      // below the prop and the stored copy, above the URL: when
      // the sign-in burst wiped the stored copy and the trialRole
      // state, the verified role is still recoverable from the
      // parent's in-memory handoff.
      const linked = resolvePostAuthLinkedRole(
        initialRole,
        stored,
        verifiedTrialCode?.role ?? null,
        typeof window === "undefined"
          ? null
          : roleFromQueryParam(
              new URLSearchParams(window.location.search).get("role"),
            ),
      );
      if (initialRole) appliedInitialRole.current = initialRole;
      if (linked) {
        // Wave 23 Job D — latch ONLY when a role actually
        // resolved. On the confirmation reload the page
        // restores trialRole into the initialRole prop AFTER
        // the wizard's first mount (the restore effect runs on
        // mount; the wizard mounts once school detection
        // settles), so a first mount with nothing resolved must
        // stay open to the late prop. The old code latched
        // unconditionally, and the late role never applied —
        // the wizard stayed on "ask" with all four cards plain
        // (Dec 9 re-test).
        deepLinkApplied.current = true;
        applyLinked(linked);
      }
      return;
    }
    if (initialRole && appliedInitialRole.current !== initialRole) {
      appliedInitialRole.current = initialRole;
      applyLinked(initialRole);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRole, role, verifiedTrialCode, resumeStep]);

  // Wave 18 Job B: the stored /?role= copy is cleared only when
  // the handoff resolves — never on mount-apply (see the effect
  // above: the wizard remounts during the confirmation-reload
  // sign-in burst, and a copy consumed by the first mount is
  // gone for the remount). Clearing is idempotent, so every
  // resolution point below calls it, plus the page's onDone /
  // onSkip as a backstop.
  function clearStoredTrialRole(): void {
    clearTrialRoleLocally(onboardingLocalStorage());
  }
  // Wave 25 Job C: the verified-code handoff resolves at the same
  // points as the trial-role copy — a code verified post-auth, a
  // different role picked by hand, an individual choice, or the
  // wizard finishing / skipping. A pre-filled code must never
  // survive into a later account's setup on this device.
  function clearStoredVerifiedCode(): void {
    clearVerifiedTrialCodeLocally(onboardingLocalStorage());
  }
  function finishWizard(): void {
    clearStoredTrialRole();
    clearStoredVerifiedCode();
    onDone();
  }
  function skipWizard(): void {
    clearStoredTrialRole();
    clearStoredVerifiedCode();
    onSkip();
  }

  /** POST a /complete body with the signed-in token, shaped for
   *  saveOnboardingChoice (lib/onboarding.ts). membershipCreated
   *  rides through for the school path (Wave 12): true when the
   *  server created the membership row for the verified code.
   *  membershipError rides through too (Wave 13 Fix 1): the exact
   *  reason the row was not created, shown verbatim on the success
   *  screen instead of the generic roster note. membershipReason
   *  rides through as well (Wave 33 Job B): the machine-readable
   *  reason, so the wizard can tell the pilot teacher seat cap
   *  (a failed join — stay on the code step) from a soft roster
   *  failure (code verified, portal open). */
  async function postComplete(
    body: OnboardingCompleteBody
  ): Promise<{
    ok: boolean;
    reason?: string;
    membershipCreated?: boolean;
    membershipError?: string;
    membershipReason?: string;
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
      membershipReason:
        typeof res.membershipReason === "string" &&
        res.membershipReason !== ""
          ? res.membershipReason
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
    setMessageIsError(false);
    setSavedLocallyOnly(false);
    try {
      const result = await saveOnboardingChoice(
        postComplete,
        typeof window === "undefined" ? null : window.localStorage,
        { individual: true }
      );
      setSavedLocallyOnly(result.saved === "device");
      // The handoff resolves: the user chose individual, not a
      // school role — the stored /?role= copy must not survive
      // to preselect a role for a later account on this device.
      // A verified code resolves too: it was for a school role
      // the user just declined.
      clearStoredTrialRole();
      clearStoredVerifiedCode();
      setStep("individual");
      // Wave 26 Job C — the parent clears its in-memory trial
      // state NOW (and records the resume step): a detection
      // re-run remount before "Start learning" would otherwise
      // re-apply the stale initialRole prop and yank the user
      // back to the code step — the stored copies are gone, but
      // the prop wins over storage.
      onStepChange?.("individual");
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
    setMessageIsError(false);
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
          verify.reason || "That code isn't recognized — check it and try again."
        );
        return;
      }
      setSchoolName(verify.schoolName);
      setOwnerBypass(verify.ownerBypass === true);
      // Wave 25 Job C — pre-auth (code-first) mode: there is no
      // account yet, so there is nothing to complete or join.
      // The verified code is saved across the sign-up gap and the
      // parent opens the make-an-account modal; the post-sign-up
      // wizard pre-fills this code from the handoff (see
      // applyLinked above) and re-verifies it there before
      // /complete writes anything. The trial-role copy is NOT
      // cleared here — the post-sign-up wizard still needs it as
      // the role fallback.
      if (preAuth) {
        const verified: VerifiedTrialCode = {
          code: code.trim(),
          role,
          schoolId: verify.schoolId,
          schoolName: verify.schoolName,
        };
        saveVerifiedTrialCodeLocally(
          onboardingLocalStorage(),
          verified
        );
        onCodeVerified?.(verified);
        return;
      }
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
      // Wave 33 Job B — the pilot teacher seat cap is a POLICY
      // refusal, not a soft roster failure, and the wizard path
      // is where Wave 32 did not reach it: the Dec 10 re-test's
      // signup71 (cap saturated again after signup70 filled the
      // free seat) fell through to the join fallback and the
      // success screen — "You're in! You're set up as Teacher",
      // the generic "your portal is open" note instead of the
      // cap message, "Enter your portal", and a profile left
      // claiming teacher with no membership row (badge Teacher,
      // popup gate closed, no retry). A cap now stops HERE, on
      // the code step, exactly like the popup/modal path
      // (lib/roleCodeEntry.ts isTeacherSeatCapFailure — the
      // machine-readable membershipReason, with the exact cap
      // sentence as the fallback): the cap message shows in red,
      // the client-side join is never attempted (the 0048
      // trigger backstop would refuse that write too), the
      // /?role= handoff is NOT cleared (a reload re-applies the
      // role and the code can be retried), and the wizard never
      // reaches its success screen, onDone, or onStepChange —
      // so it cannot close silently and cannot loop. The server
      // has already restored the profile to its pre-call columns
      // (/complete), so the badge stays Free and the popup gate
      // stays open. The user retries here once a seat frees, or
      // picks a different role below. A device-mirror save has
      // no server answer yet, so no cap can be detected there —
      // the home retry re-sends the code and this same check
      // runs on its answer.
      if (
        complete.saved === "server" &&
        isTeacherSeatCapFailure({
          ok: true,
          membershipCreated: complete.membershipCreated,
          membershipError: complete.membershipError,
          membershipReason: complete.membershipReason,
        })
      ) {
        setMessage(
          complete.membershipError ??
            membershipFailureMessage("teacher-seat-cap"),
        );
        setMessageIsError(true);
        return;
      }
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
      // The handoff resolves: the code verified for this role.
      clearStoredTrialRole();
      clearStoredVerifiedCode();
      setStep("success");
      // Wave 26 Job C — the parent clears its in-memory trial
      // state NOW, for the same reason as the individual path:
      // a detection re-run remount before "Enter your portal"
      // must not re-apply the stale initialRole prop and yank
      // the user back to the code step.
      onStepChange?.("success");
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
    finishWizard();
  }

  // Wave 14 Job 1: redeem a Scholar access code for this signed-in
  // account. `fromIndividual` keeps the user on the individual
  // screen (a code typed after choosing Free) instead of jumping
  // to the Scholar success screen — the success message shows
  // inline there. Any other caller lands on the Scholar success
  // screen.
  async function handleRedeemScholarCode(fromIndividual: boolean) {
    if (scholarCodeBusy) return;
    const code = normalizeScholarCode(scholarCode);
    if (!isScholarCodeFormat(code)) {
      setScholarCodeMessage(
        "That doesn't look like a Scholar code — codes look like SCHOLAR-ABCD-1234.",
      );
      return;
    }
    setScholarCodeBusy(true);
    setScholarCodeMessage(null);
    try {
      const res = await authedFetch("/api/scholar-code/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: unknown;
        reason?: unknown;
      } | null;
      const classified = classifyScholarRedeemResult(data ?? {});
      setScholarCodeMessage(classified.message);
      if (classified.ok) {
        setScholarCode("");
        // The handoff resolves: the user chose Scholar, not a
        // school role.
        clearStoredTrialRole();
        // Wave 26 Job C — a verified school code resolves here
        // too: it was for a school role the user just declined
        // for Scholar. (The trial-role copy was already cleared
        // above; the verified-code copy was not.)
        clearStoredVerifiedCode();
        // A redeemed code also completes onboarding as an
        // individual learner on Scholar: the account is set up,
        // the home page must not ask again. Save it the same way
        // the "No" path does — a failed save never traps the user
        // (the device mirror + home retry cover it, and the code
        // is already redeemed server-side).
        const saved = await saveOnboardingChoice(
          postComplete,
          typeof window === "undefined" ? null : window.localStorage,
          { individual: true },
        );
        setSavedLocallyOnly(saved.saved === "device");
        if (!fromIndividual) setStep("scholar-success");
        // Wave 26 Job C — the parent clears its in-memory trial
        // state NOW, for the same reason as the individual /
        // success paths: a detection re-run remount before "Start
        // learning" must not re-apply the stale initialRole prop
        // and yank the user back to the code step. (The
        // fromIndividual path stays on the individual screen,
        // whose own onStepChange already fired.)
        if (!fromIndividual) onStepChange?.("scholar-success");
      }
    } catch {
      setScholarCodeMessage(
        "Couldn't reach the server — check your connection and try again.",
      );
    } finally {
      setScholarCodeBusy(false);
    }
  }

  const roleLabel = role ? ROLE_LABELS[role] : "";
  // The code hint names the role word the school's code carries
  // (STUDENT / TEACHER / ADMIN / TECH — lib/roleCodes.ts).
  const codeHint = role
    ? `Codes look like ${ROLE_CODE_EXAMPLES[role]} — your school gives you the code.`
    : "";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/50 p-4 backdrop-blur-sm sm:items-center">
      <div className="card my-auto max-h-[90dvh] w-full max-w-md overflow-y-auto p-6 shadow-lift animate-pop">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold tracking-tight">
            {preAuth
              ? "Join your school"
              : "Finish setting up your account"}
          </h2>
          <button
            type="button"
            onClick={skipWizard}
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
            {/* Wave 15 Job 1: Google / email domain matched a
                VERIFIED ACTIVE school (paid plan or active pilot —
                the home page's detection already checked this, so
                the name here is never a bare domain guess). The
                school path is highlighted, not forced: the user
                still picks Yes or No, and No goes to Free. */}
            {verifiedSchoolName && (
              <p className="rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 text-sm leading-relaxed text-brand-900">
                Your email looks like it&apos;s from{" "}
                <strong>{verifiedSchoolName}</strong>, which has an active
                StudySMART School Plan — pick Yes below to join it.
              </p>
            )}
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
                  setMessageIsError(false);
                  setStep("roles");
                }}
                className="btn-primary justify-center py-3 text-base"
              >
                Yes
              </button>
            </div>
            {/* Wave 14 Job 1: the fifth sign-up option — a Scholar
                access code (from a Scholar purchase, or the
                owner's code). No code for any of the five options
                means the Free plan, automatically. */}
            <button
              type="button"
              onClick={() => {
                setScholarCode("");
                setScholarCodeMessage(null);
                setStep("scholar-code");
              }}
              className="w-full rounded-xl border border-ink-200 p-3 text-left transition hover:border-brand-400 hover:bg-brand-50"
            >
              <span className="block text-sm font-bold">
                I have a Scholar access code
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">
                Enter your Scholar code — it upgrades your account to
                Scholar, with everything unlimited.
              </span>
            </button>
          </div>
        )}

        {step === "individual" && (
          <div className="mt-4 space-y-3">
            <p className="text-sm font-bold">
              You&apos;re set up as an individual learner
            </p>
            <p className="text-sm leading-relaxed text-ink-600">
              Free plan: 2 study guides a week, 4 Homework Helper problems,
              10 Battle Arena games.{" "}
              <a
                href="/scholar"
                className="font-semibold text-brand-600 hover:underline"
              >
                Upgrade to Scholar
              </a>{" "}
              anytime for unlimited access.
            </p>
            {/* Wave 15 Job 1: a school-style email with no active
                School Plan behind it gets the same banner as
                profile/settings — the school is named nowhere here
                because none verified. A verified school would have
                shown its name on the ask step instead. */}
            {shouldShowUnregisteredSchoolBanner({
              email,
              hasActiveSchoolAccess: !!verifiedSchoolName,
            }) && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-relaxed text-amber-900">
                {UNREGISTERED_SCHOOL_BANNER}{" "}
                <a href="/schools-partner" className="font-semibold underline">
                  Share the school partner link
                </a>
              </p>
            )}
            {/* The choice is already saved by the time this screen
                shows (tapping "No" saved it) — "Start learning"
                just closes the wizard. When the server could not be
                reached the note below says so honestly. */}
            {savedLocallyOnly && (
              <p className="feedback-neutral">{DEVICE_SAVED_NOTE}</p>
            )}
            {/* Wave 14 Job 1: a Scholar code typed after choosing
                Free — redeemed here, on this screen, without
                leaving the wizard. */}
            {!showIndividualScholarCode ? (
              <button
                type="button"
                onClick={() => {
                  setScholarCode("");
                  setScholarCodeMessage(null);
                  setShowIndividualScholarCode(true);
                }}
                className="text-xs font-semibold text-ink-500 underline"
              >
                Have a Scholar access code? Enter it
              </button>
            ) : (
              <div className="rounded-xl border border-ink-100 bg-ink-100/50 p-3">
                <label
                  className="text-sm font-bold"
                  htmlFor="onboarding-scholar-code"
                >
                  Scholar access code
                </label>
                <div className="mt-1 flex gap-2">
                  <input
                    id="onboarding-scholar-code"
                    value={scholarCode}
                    onChange={(e) => setScholarCode(e.target.value)}
                    placeholder="SCHOLAR-XXXX-XXXX"
                    autoCapitalize="characters"
                    autoComplete="off"
                    className="input min-w-0 flex-1 uppercase"
                  />
                  <button
                    type="button"
                    onClick={() => void handleRedeemScholarCode(true)}
                    disabled={scholarCodeBusy || !scholarCode.trim()}
                    className="btn-secondary btn-sm shrink-0"
                  >
                    {scholarCodeBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : null}
                    Use code
                  </button>
                </div>
                {scholarCodeMessage && (
                  <p className="feedback-neutral mt-2">
                    {scholarCodeMessage}
                  </p>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={finishWizard}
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
              {ROLES.map((r) => {
                // Wave 16 Job D(b): the preselected role is VISIBLE
                // here — the old buttons had no selected state at
                // all, so even a set role (e.g. after "← Pick a
                // different role" from the code step) looked
                // unselected.
                const selected = role === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      // Wave 26 Job C — re-picking the role already
                      // selected (Back from the code step, same
                      // card) keeps the verified code for that
                      // role: the field restores it (the code
                      // step's Back button cleared the field, not
                      // the code) and the stored handoff survives
                      // a later remount. Picking a DIFFERENT role
                      // clears the field and the old role's code —
                      // a code verified for another role is never
                      // pre-filled.
                      const kept = codeForRole(r.id);
                      if (r.id === role && kept) {
                        setCode(kept);
                      } else {
                        setCode("");
                      }
                      setRole(r.id);
                      setMessage(null);
                      setMessageIsError(false);
                      // The handoff resolves: the user picked a
                      // role themselves — a later remount must
                      // never re-apply the stored link over it.
                      // A verified code resolves too, unless it
                      // is for the role just picked (see above).
                      clearStoredTrialRole();
                      clearVerifiedTrialCodeUnlessRole(
                        onboardingLocalStorage(),
                        r.id
                      );
                      // Wave 25 Job C: the parent's trialRole
                      // state tracks the pick too, so a remount
                      // re-applies THIS role, not the stale link.
                      onManualRolePick?.(r.id);
                      setStep("code");
                    }}
                    className={
                      selected
                        ? "w-full rounded-xl border-2 border-brand-500 bg-brand-50 p-3 text-left transition"
                        : "w-full rounded-xl border border-ink-200 p-3 text-left transition hover:border-brand-400 hover:bg-brand-50"
                    }
                  >
                    <span className="flex items-center justify-between text-sm font-bold">
                      {r.label}
                      {selected && (
                        <span className="rounded-full bg-brand-500 px-2 py-0.5 text-[11px] font-bold text-white">
                          Selected
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">
                      {r.description}
                    </span>
                  </button>
                );
              })}
            </div>
            {/* Wave 21 Job C — one back label for the role flow.
                The code step's back button reads "← Pick a different
                role", but this screen — the screen you reach BY
                picking a different role — used to read "← Back"
                (Dec 8 re-test: the teacher /?role= flow showed
                "← Back" while the student flow showed "← Pick a
                different role"). When a role is already selected
                (deep link, or back from the code step) this screen
                IS the pick-a-different-role screen, so its back
                button says so; with no role picked yet it is a
                plain back to the "Are you part of a school?" step.
                The destination is unchanged (the ask step) — only
                the label is consistent now.
                Wave 25 Job C — pre-auth there IS no ask step (its
                No path saves an individual choice, which needs a
                session), so Back here exits the wizard instead. */}
            <button
              type="button"
              onClick={() => {
                if (preAuth) {
                  skipWizard();
                  return;
                }
                setStep("ask");
              }}
              className="text-xs font-semibold text-ink-500 underline"
            >
              {preAuth ? "← Back" : role ? "← Pick a different role" : "← Back"}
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
                placeholder={ROLE_CODE_EXAMPLES[role]}
                autoCapitalize="characters"
                autoComplete="off"
                className="input mt-1 uppercase"
              />
              <p className="mt-1 text-xs text-ink-400">
                Codes are case-insensitive — your school gives you the code.
              </p>
            </div>
            {/* Wave 33 Job B — a cap refusal shows here, in red
                (feedback-wrong), and the wizard stays on this
                step: the user re-taps "Check my code" to retry
                once a seat frees, or picks a different role
                below. Every other message stays neutral. */}
            {message && (
              <p
                role={messageIsError ? "alert" : undefined}
                className={
                  messageIsError
                    ? joinMessageClassName(false)
                    : "feedback-neutral"
                }
              >
                {message}
              </p>
            )}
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
                setMessageIsError(false);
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
            {/* Wave 35 Job B — a teacher join lands PENDING a
                School Admin's approval: the success screen says
                waiting, not "You're in!", and the button stays
                home instead of entering a portal that is not open
                yet. Owner bypass / other roles are unchanged. */}
            {role === "teacher" && !ownerBypass && !joinFailed ? (
              <>
                <p className="text-sm font-bold">
                  Teacher request sent
                </p>
                <p
                  role="status"
                  className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium leading-relaxed text-amber-900 dark:border-amber-500/40 dark:bg-amber-950 dark:text-amber-100"
                >
                  {pendingTeacherWaitingMessage(schoolName)}
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-bold">You&apos;re in!</p>
                <p className="text-sm leading-relaxed text-ink-600">
                  {ownerBypass
                    ? `Owner access unlocked — you're set up as ${roleLabel}.`
                    : `You're set up as ${roleLabel} at ${schoolName ?? "your school"}.`}
                </p>
              </>
            )}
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
              onClick={
                role === "teacher" && !ownerBypass && !joinFailed
                  ? finishWizard
                  : handleEnterPortal
              }
              className="btn-primary w-full justify-center"
            >
              {role === "teacher" && !ownerBypass && !joinFailed
                ? "Continue to StudySMART"
                : "Enter your portal"}
            </button>
          </div>
        )}

        {/* Wave 14 Job 1: the Scholar code step — the fifth
            sign-up option. One code upgrades this account to
            Scholar; no code means the Free plan, automatically. */}
        {step === "scholar-code" && (
          <div className="mt-4 space-y-3">
            <p className="text-sm font-bold">
              Enter your Scholar access code
            </p>
            <p className="text-sm leading-relaxed text-ink-600">
              A Scholar code upgrades your account to Scholar —
              everything unlimited. Codes look like
              SCHOLAR-ABCD-1234. No code? Pick No on the first step
              and start on the Free plan instead.
            </p>
            <div>
              <label
                className="text-sm font-bold"
                htmlFor="onboarding-scholar-code-main"
              >
                Scholar access code
              </label>
              <input
                id="onboarding-scholar-code-main"
                value={scholarCode}
                onChange={(e) => setScholarCode(e.target.value)}
                placeholder="SCHOLAR-XXXX-XXXX"
                autoCapitalize="characters"
                autoComplete="off"
                className="input mt-1 uppercase"
              />
              <p className="mt-1 text-xs text-ink-400">
                Codes are case-insensitive. Each code works once.
              </p>
            </div>
            {scholarCodeMessage && (
              <p className="feedback-neutral">{scholarCodeMessage}</p>
            )}
            <button
              type="button"
              onClick={() => void handleRedeemScholarCode(false)}
              disabled={scholarCodeBusy || !scholarCode.trim()}
              className="btn-primary w-full justify-center"
            >
              {scholarCodeBusy && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              Use my code
            </button>
            <button
              type="button"
              onClick={() => {
                setScholarCode("");
                setScholarCodeMessage(null);
                setStep("ask");
              }}
              className="text-xs font-semibold text-ink-500 underline"
            >
              ← Back
            </button>
          </div>
        )}

        {step === "scholar-success" && (
          <div className="mt-4 space-y-3">
            <p className="text-sm font-bold">You&apos;re on Scholar!</p>
            <p className="text-sm leading-relaxed text-ink-600">
              Your code worked — everything is unlimited now: study
              guides, Homework Helper, and Battle Arena games.
            </p>
            {savedLocallyOnly && (
              <p className="feedback-neutral">{DEVICE_SAVED_NOTE}</p>
            )}
            <button
              type="button"
              onClick={finishWizard}
              className="btn-primary w-full justify-center"
            >
              Start learning
            </button>
          </div>
        )}

        {/* Skip is on every step — nobody is ever trapped in
            onboarding. Skipping leaves onboarding incomplete, so the
            wizard shows again next sign-in until it is finished. */}
        {step !== "success" && step !== "scholar-success" && (
          <button
            type="button"
            onClick={skipWizard}
            className="mt-4 w-full text-center text-xs font-semibold text-ink-400 underline"
          >
            Skip for now
          </button>
        )}
      </div>
    </div>
  );
}
