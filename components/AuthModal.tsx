"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, LogOut, Mail, ShieldCheck, User, Wrench, X } from "lucide-react";
import { authedFetch } from "@/lib/authedFetch";
import { ShareACodeButton } from "@/components/FamilyCall";
import { isParentCodeFormat, normalizeFamilyCode } from "@/lib/familyPortal";
import { PRIVACY_REASSURANCE } from "@/lib/privacy";
import { AGE_TIERS, ageTierById, type AgeTierId } from "@/lib/ageTier";
import { SCHOLAR_PRICE_MONTHLY } from "@/lib/pricing";
import {
  classifyScholarRedeemResult,
  clearPendingScholarCode,
  isScholarCodeFormat,
  normalizeScholarCode,
  readPendingScholarCode,
  savePendingScholarCode,
  type ScholarCodeStorage,
} from "@/lib/scholarCodes";
import type { AccountSection } from "@/lib/navGroups";
import { AVATAR_CHOICES } from "@/lib/avatar";
import {
  resolveAccountPlanDisplay,
  resolveDisplaySiteVersion,
  resolveEffectiveToggleUnlocked,
  resolveEnteredCode,
  resolveModalDisplayVersion,
  routeAfterVersionSwitch,
  shouldShowTeacherPortalLink,
  SITE_VERSION_DESCRIPTIONS,
  SITE_VERSION_LABELS,
  SITE_VERSIONS,
  storeSiteVersionLocally,
  storeToggleUnlockedLocally,
  type AccountPlanDisplay,
  type ModalVersionState,
  type SiteVersion,
} from "@/lib/accessCodes";
import {
  OAUTH_PROVIDERS,
  isOAuthProviderEnabled,
  type OAuthProvider,
} from "@/lib/authProviders";
import { UNREGISTERED_SCHOOL_BANNER } from "@/lib/googleSchoolAccess";
import {
  ROLE_CODE_EXAMPLES,
  ROLE_LABELS,
  roleCodeLabel,
  type OnboardingRole,
} from "@/lib/roleCodes";
import type { VerifiedTrialCode } from "@/lib/onboarding";
import {
  enterSchoolRoleCode,
  ROLE_CODE_NETWORK_MESSAGE,
  type RoleCodeCompleteResult,
  type RoleCodeVerifyResult,
} from "@/lib/roleCodeEntry";
import {
  clearPendingClassCode,
  parsePendingCode,
  pendingAfterBindAttempt,
  pendingCodeRedirectUrl,
  readPendingClassCode,
  savePendingClassCode,
  type PendingCode,
} from "@/lib/pendingCode";
import { joinSchool as joinSchoolMembership } from "@/lib/schoolSupabase";
import { portalLinksForRole } from "@/lib/school";
import {
  joinMessageClassName,
  pendingTeacherWaitingMessage,
} from "@/lib/accountModalUx";
import { classifySignupResponse } from "@/lib/authSignup";
import {
  getProfileByUsername,
  getProfileEmailForward,
  getSupabase,
  isSupabaseConfigured,
  updateProfileAgeTier,
  updateProfileAvatarChoice,
  updateProfileEmailForward,
  updateProfileSiteVersion,
  type AppUser,
  type Profile,
} from "@/lib/supabase";
import Avatar from "@/components/Avatar";
import QrCodeScanner from "@/components/QrCodeScanner";
import {
  checkNameAllowed,
  reportBlockedNameAttempt,
} from "@/lib/nameFilter";
import {
  clearPendingSignupCode,
  readPendingSignupCode,
  savePendingSignupCode,
  type PendingSignupCode,
} from "@/lib/signupCode";
import {
  classifySignupCodeVerifyResponse,
  collectSignupCodesToVerify,
  SIGNUP_CODE_CHECK_FAILED_MESSAGE,
  signupCodeVerifyEndpoint,
  type SignupCodeSource,
} from "@/lib/signupCodeVerify";
import { clearVerifiedTrialCodeLocally, saveVerifiedTrialCodeLocally } from "@/lib/onboarding";
import {
  canSeeFounderAdminLink,
  classifyPortalAccount,
  visibleVersionSwitchOptions,
} from "@/lib/portalGuard";
import ThemePicker from "@/components/ThemePicker";
import AccountQuickLinks from "@/components/AccountQuickLinks";
import ReferralPanel from "@/components/ReferralPanel";
import AiHealthStatus from "@/components/AiHealthStatus";
import BookmarkletPanel from "@/components/BookmarkletPanel";
import ScholarCheckoutButton from "@/components/ScholarCheckoutButton";
import ManageSubscriptionButton from "@/components/ManageSubscriptionButton";
import LeaveReviewModal from "@/components/LeaveReviewModal";
import RedeemCodeBox, {
  PENDING_CONNECT_CODE_KEY,
  clearPendingConnectCodeSession,
  clearPendingConnectCodes,
  readPendingConnectCode,
  redeemCode as redeemConnectCode,
  savePendingConnectCode,
} from "@/components/RedeemCodeBox";
import { detectCodePrefix } from "@/lib/familyPlan";
import type { StyleId } from "@/lib/style";

function isValidUsername(value: string): boolean {
  return /^[a-zA-Z0-9_]{3,20}$/.test(value);
}

/**
 * The Google "G" mark for the prominent Continue with Google
 * button (Wave 15 Job 1) — the official four-colour mark, drawn
 * inline so the button looks like Google's own sign-in button
 * instead of a generic secondary button.
 */
function GoogleMark() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 48 48"
      aria-hidden
      className="shrink-0"
    >
      <path
        fill="#FFC107"
        d="M43.611 20.083H42V20H24v8h11.303C33.654 32.657 29.223 36 24 36c-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"
      />
      <path
        fill="#FF3D00"
        d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238C29.211 35.091 26.715 36 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.611 20.083H42V20H24v8h11.303c-.792 2.237-2.231 4.166-4.087 5.571.001-.001.002-.001.003-.002l6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"
      />
    </svg>
  );
}

/**
 * Supabase auth errors are terse and technical ("Invalid login
 * credentials"). Translate the common ones into plain language — the
 * raw message never tells the student what to do next.
 */
function friendlyAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("invalid login credentials"))
    return "That email and password don't match an account. Check for typos, or create a new account below.";
  if (m.includes("email not confirmed"))
    return "That email address hasn't been confirmed yet. Check your inbox for the confirmation email.";
  if (m.includes("user already registered") || m.includes("already exists"))
    return "An account with that email already exists — sign in instead.";
  if (m.includes("password") && m.includes("6 characters"))
    return "Passwords need at least 6 characters.";
  if (m.includes("too many requests") || m.includes("rate limit"))
    return "Too many tries — wait a minute and try again.";
  if (m.includes("network") || m.includes("fetch"))
    return "Could not reach the sign-in service. Check your connection and try again.";
  return message;
}

export default function AuthModal({
  open,
  onClose,
  user,
  profile,
  profileLoaded,
  membershipRole,
  onboardingRole,
  versionReady,
  schoolPlanName,
  onAuthChanged,
  style,
  onStyleChange,
  initialMode = "signin",
  initialAccountSection,
  initialRole,
  verifiedTrialCode,
  showUnregisteredSchoolBanner,
  onSignUpSuccess,
  onboardingSetupOpen,
  pendingTeacher,
  pendingSchoolName,
}: {
  open: boolean;
  onClose: () => void;
  user: AppUser | null;
  profile: Profile | null;
  /**
   * Wave 22 Job C — whether the profile/role has finished loading.
   * When the caller knows (app/page.tsx: refreshAuth has returned),
   * pass it; when omitted, a non-null profile is the signal. While
   * a signed-in account's profile is still loading, the version is
   * UNKNOWN — the modal must render a loading state, never the
   * "student" default, or a teacher-role account flashes "Student
   * version" right after sign-in until the profile lands (Dec 9
   * re-test). A null profile with profileLoaded true means the
   * account genuinely has no profile row, and the documented
   * fallbacks apply.
   */
  profileLoaded?: boolean;
  /**
   * Wave 27 Job C — the signed-in user's APPROVED school-membership
   * role (e.g. "school_admin"), as the caller's school detection /
   * membership load reports it. The onboarding columns can be null
   * for an approved member (the School Admin who created the school
   * — registerSchool writes school_memberships, never the onboarding
   * columns), so without this the modal resolved from the shared
   * device mirror and showed "Student" for an approved School Admin
   * (Dec 9 re-test). The membership role is the account's own role:
   * it outranks the mirror exactly like the onboarding role does.
   */
  membershipRole?: string | null;
  /**
   * Wave 33 Job D — the signed-in user's onboarding role, from
   * the caller's own onboarding read (app/page.tsx
   * onboardingState.role). The modal used to read the role only
   * from profile.onboarding_school_role — a different query that
   * lands at a different time (and degrades separately when the
   * profile select falls back to an older column set), so the
   * modal's derivation could see "no role" while the page
   * already knew "teacher", and then settle to the shared device
   * mirror's "Student" (Dec 10 re-test (2)). When omitted, the
   * profile column is the role source, as before (the portal
   * modals do not track onboarding).
   */
  onboardingRole?: OnboardingRole | string | null;
  /**
   * Wave 27 Job C — whether the version is KNOWN for this user
   * (every per-account role source has reported). When the caller
   * passes it, it governs the version block's loading state
   * instead of profileLoaded: profileLoaded can be true while the
   * membership role is still in flight from detection, and the
   * modal would then guess from the device mirror. While false the
   * modal shows "Loading your version…", never a guessed version.
   * When omitted, profileLoaded (or a non-null profile) is the
   * signal, as before.
   */
  versionReady?: boolean;
  /**
   * Wave 27 Job C — the name of the school whose School Plan
   * covers this account (an approved membership). When set, Plan &
   * billing names the School Plan instead of presenting the
   * account as Free — the Dec 9 re-test's School Admin saw Free
   * copy despite holding an approved School Admin membership.
   * Wave 29 Job B — tri-state: `undefined` means the plan source
   * is still loading (school detection in flight — the modal
   * shows "Loading your plan…" instead of the Free copy), `null`
   * means detection has settled with no School Plan behind the
   * account (the Free copy is then the honest one). Callers must
   * pass the settled `null`, never leave it `undefined` once
   * detection has decided.
   */
  schoolPlanName?: string | null;
  onAuthChanged: () => void;
  style: StyleId;
  onStyleChange: (id: StyleId) => void;
  /**
   * Which tab the modal opens on. "Make an account" buttons open it on
   * "signup"; the header "Sign in" button opens it on "signin".
   */
  initialMode?: "signin" | "signup";
  /**
   * Which signed-in account block to land on (nav "You" deep-link).
   * "account" opens at the top; the others scroll that block into
   * view ("ai-health" also expands the collapsed health details).
   * Signed-out view: ignored.
   */
  initialAccountSection?: AccountSection;
  /**
   * Wave 12 Fix 4: the role a signed-out /?role=<role> trial deep
   * link preselected (only ever one of the four real roles — the
   * home page validates it before passing it in). Shown as a
   * notice on the sign-up form so the visitor sees their role is
   * set; after sign-up the wizard jumps to that role's code step.
   * Display only — it changes nothing about the account created.
   */
  initialRole?: OnboardingRole;
  /**
   * Wave 25 Job C: the school code this visitor already verified
   * in the pre-auth /?role= wizard (same role as initialRole).
   * The signup notice says the code is already checked instead
   * of "after creating your account, you'll enter the school
   * code" — which is no longer true: the code is pre-filled in
   * the wizard that mounts after sign-up. Display only.
   */
  verifiedTrialCode?: VerifiedTrialCode;
  /**
   * Wave 15 Job 1: the home page sets this when the signed-in
   * user's email is school-style (.edu / .org / district) but
   * they have no active School Plan access — the unregistered-
   * school banner (lib/googleSchoolAccess.ts) shows in the Plan
   * & billing block below. False / unset hides it.
   */
  showUnregisteredSchoolBanner?: boolean;
  /**
   * Wave 31 Job F — whether this account's onboarding setup is
   * still OPEN (incomplete and not skipped/dismissed). While open
   * and no per-account version source (stored choice, onboarding
   * role, membership role) says anything, the modal shows
   * "Loading your version…" instead of the shared device mirror:
   * a just-created teacher-to-be has no role recorded yet, and
   * the mirror's "Student" is the Dec 10 re-test's flash. False
   * (setup decided — complete or skipped) keeps the mirror /
   * student default for a genuine individual learner; omitted
   * (callers that do not track onboarding, e.g. the portal modal)
   * keeps the old behaviour.
   */
  onboardingSetupOpen?: boolean;
  /**
   * Wave 35 Job B — this account's teacher request is PENDING a
   * School Admin's approval. The modal shows the waiting message,
   * reads as the standard version (never Teacher), and offers no
   * Teacher Portal link until approval lands. Omitted/false for
   * every other account (portal modals: approved members only).
   */
  pendingTeacher?: boolean;
  /** School the pending request is for, when known. */
  pendingSchoolName?: string | null;
  // Wave 37 Job B — portal links below are plain explicit links:
  // clicking one is the ONLY way from this modal to a portal.
  // There is no landing flag for a click to spend, and closing
  // the modal never navigates.
  /**
   * Wave 29 Job A — called exactly once when THIS modal session
   * creates an account that is signed in right away (a session
   * exists). The home page records the id so it can close the
   * modal as soon as the new account's wizard is pending, without
   * waiting for school detection — the detection-gated close was
   * too slow on cold preview deployments and left the modal on
   * top of the wizard for fresh teacher/individual signups (Dec 9
   * re-test). Never called for a sign-in, an already-registered
   * email, or a needs-confirmation signup (no session yet): a
   * returning user who signs in to look at their account keeps
   * the Wave 19 behaviour (modal stays until they close it).
   * Optional: the school-admin pages do not pass it.
   */
  onSignUpSuccess?: (userId: string) => void;
}) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  // Age & grade tier (Batch 4, B8) — picked at sign-up, editable
  // in the signed-in section below. Defaults to Middle School.
  const [ageTier, setAgeTier] = useState<AgeTierId>("middle");
  const [tierSaving, setTierSaving] = useState(false);
  const [tierMessage, setTierMessage] = useState<string | null>(null);
  // Wave 38 Job B — the subtle Profile Settings "Leave a Review"
  // link opens the review form over this modal (z-[70] > z-50).
  const [leaveReviewOpen, setLeaveReviewOpen] = useState(false);
  // Custom avatar (Dec 5): built-in choices only, no photo upload.
  // Picking one saves immediately; null = no choice, initials shown.
  const [avatarChoice, setAvatarChoice] = useState<string | null>(null);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const [avatarMessage, setAvatarMessage] = useState<string | null>(null);
  // Message emails (Wave 28 Job C): whether group-chat messages are
  // forwarded to the account email (profiles.email_forward_messages,
  // migration 0052). Default ON — getProfileEmailForward reads the
  // stored value and treats a missing column as on.
  const [emailForward, setEmailForward] = useState(true);
  const [emailForwardSaving, setEmailForwardSaving] = useState(false);
  const [emailForwardMessage, setEmailForwardMessage] = useState<
    string | null
  >(null);
  // Whether the app's mail sender is connected, from GET
  // /api/messages/forward-status (Job B's endpoint). Null = unknown
  // or the endpoint not shipped yet — the status line stays hidden,
  // never a guess.
  const [mailForwardConfigured, setMailForwardConfigured] = useState<
    boolean | null
  >(null);
  // Site version (Wave 6, Dec 5): which version this account uses
  // (Student / Teacher / Free) and whether the switcher is unlocked.
  // The profile columns (migration 0035) are the source of truth;
  // until they are applied live the choice falls back to this
  // device's localStorage — the modal says so honestly.
  // Wave 22 Job C — tri-state: null means the version is NOT YET
  // KNOWN (a signed-in account whose profile/role is still
  // loading). The old useState("student") default was the flash:
  // the modal opens on sign-in, shows "Student version" from the
  // default/device mirror, and only settles to Teacher when the
  // profile lands and the open effect re-runs. Null renders a
  // neutral loading line instead — never a wrong version.
  const [currentVersion, setCurrentVersion] = useState<SiteVersion | null>(
    null
  );
  // Wave 29 Job B — the user `currentVersion` was resolved for.
  // The version is displayed from the props at render time
  // (resolveModalDisplayVersion below), and this state is trusted
  // only while it belongs to the current user: without the tag, a
  // "student" left behind by a previous open / previous account
  // rendered for one paint on the next open, before the effect
  // re-ran — the Dec 9 re-test's Student flash.
  const [versionUserId, setVersionUserId] = useState<string | null>(null);
  const [toggleUnlocked, setToggleUnlocked] = useState(false);
  const [versionCode, setVersionCode] = useState("");
  const [versionCodeBusy, setVersionCodeBusy] = useState(false);
  const [versionCodeMessage, setVersionCodeMessage] = useState<string | null>(null);
  const [versionSaving, setVersionSaving] = useState(false);
  const [versionMessage, setVersionMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // OAuth sign-in (Wave 8): Google / Apple / Microsoft via Supabase
  // Auth. A provider's button is live only when its
  // NEXT_PUBLIC_OAUTH_*_ENABLED flag is "true" — the flag means a
  // parent/admin already enabled that provider in the Supabase
  // dashboard; until then the button is visibly disabled and says
  // "not connected yet". See lib/authProviders.ts.
  const [oauthBusy, setOAuthBusy] = useState<OAuthProvider | null>(null);
  const [oauthMessage, setOAuthMessage] = useState<string | null>(null);
  // Scholar access code (Wave 14 Job 1): typed in the sign-up view
  // or the Plan & billing block, redeemed with the signed-in
  // session (POST /api/scholar-code/redeem). The message is the
  // server's answer, mapped to plain language by
  // classifyScholarRedeemResult — never a fake success.
  const [scholarCode, setScholarCode] = useState("");
  const [scholarCodeBusy, setScholarCodeBusy] = useState(false);
  const [scholarCodeMessage, setScholarCodeMessage] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  // School role code (Wave 18 Job A): an already-onboarded user
  // re-verifies a school role code here, in Plan & billing next
  // to the Scholar code box — the wizard only fires for
  // incomplete onboarding, so without this there was no in-UI
  // path for a student to become a Teacher. Runs the wizard's
  // own verify → complete path (lib/roleCodeEntry.ts); on
  // success onAuthChanged refreshes the role without a reload.
  const [roleCodeRole, setRoleCodeRole] = useState<OnboardingRole | "">("");
  const [roleCode, setRoleCode] = useState("");
  const [roleCodeBusy, setRoleCodeBusy] = useState(false);
  const [roleCodeMessage, setRoleCodeMessage] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  // Sign-up code box (Wave 38 Job C): one visible box + QR scan
  // for school / teacher / Scholar codes, verified before the
  // account is created and bound immediately after.
  const [signupCodeInput, setSignupCodeInput] = useState("");
  // Wave 45 Part 5 — parent signup card: "I am a Parent" + FAM-PAR
  // code. The code redeems via POST /api/redeem-code (Worker A)
  // right after the account is created, then lands on
  // /parent-portal. Minimal AuthModal footprint by design.
  const [isParentSignup, setIsParentSignup] = useState(false);
  const [parentCodeInput, setParentCodeInput] = useState("");
  const [parentCodeMessage, setParentCodeMessage] = useState<string | null>(null);
  // Wave 43 Job H — a class code saved pending (scanned/typed
  // before sign-in) shown in the code box. It is excluded from
  // the sign-up pre-check: class codes bind by joining after
  // sign-in, verified by the join route, not before creation.
  const [savedClassCode, setSavedClassCode] = useState<string | null>(null);
  const applyingPendingRef = useRef(false);
  const [signupCodeMessage, setSignupCodeMessage] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [qrScannerOpen, setQrScannerOpen] = useState(false);

  // Deep-link targets in the signed-in "Your Account" view, for
  // initialAccountSection (nav "You" items). "account" needs no
  // ref — it opens at the top.
  const avatarBlockRef = useRef<HTMLDivElement | null>(null);
  const planBlockRef = useRef<HTMLDivElement | null>(null);
  const aiHealthRef = useRef<HTMLDetailsElement | null>(null);
  const gradeBlockRef = useRef<HTMLDivElement | null>(null);

  // Wave 31 Job A — open-transition tracking for the reset
  // effect below: the "clear leftover messages" effect must run
  // only when the modal OPENS (or the account / tab request
  // changes), never when the profile settles — a successful
  // school-code join changes profile.onboarding_school_role via
  // onAuthChanged(), and the old effect re-ran on that dep and
  // wiped the "You're in!" banner the moment it appeared (the
  // Tech join's form resetting with no visible success banner,
  // Dec 10 re-test).
  const prevAuthModalOpenRef = useRef(false);
  const prevAuthModalUserIdRef = useRef<string | null | undefined>(undefined);
  const prevAuthModalModeRef = useRef(initialMode);
  const prevAuthModalSectionRef = useRef(initialAccountSection);

  // Wave 31 Job A — open-transition reset. Every open starts on
  // the tab the caller asked for, and clears any leftover message
  // from a previous open — but ONLY on a genuine open (or a
  // different account / tab request), never when the profile
  // settles. The old single effect re-ran on profile deps, so a
  // successful school-code join — which changes
  // profile.onboarding_school_role via onAuthChanged() — wiped
  // the "You're in!" banner the moment it appeared: the Tech
  // join's form resetting with no visible success banner
  // (Dec 10 re-test). The profile sync below keeps its own
  // effect with the profile deps; this one is guarded by refs.
  useEffect(() => {
    const justOpened = open && !prevAuthModalOpenRef.current;
    const userChanged = open && user?.id !== prevAuthModalUserIdRef.current;
    const modeChanged = open && initialMode !== prevAuthModalModeRef.current;
    const sectionChanged =
      open && initialAccountSection !== prevAuthModalSectionRef.current;
    prevAuthModalOpenRef.current = open;
    prevAuthModalUserIdRef.current = user?.id;
    prevAuthModalModeRef.current = initialMode;
    prevAuthModalSectionRef.current = initialAccountSection;
    if (!open) return;
    if (!justOpened && !userChanged && !modeChanged && !sectionChanged) {
      return;
    }
    setMode(initialMode);
    setMessage(null);
    setOAuthMessage(null);
    setOAuthBusy(null);
    setTierMessage(null);
    setAvatarMessage(null);
    setVersionCode("");
    setVersionCodeMessage(null);
    setVersionMessage(null);
    setScholarCode("");
    setScholarCodeMessage(null);
    setRoleCodeRole("");
    setRoleCode("");
    setRoleCodeMessage(null);
    setSignupCodeMessage(null);
    setQrScannerOpen(false);
    setEmailForwardMessage(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMode, initialAccountSection, user?.id]);

  // Profile sync (was the second half of the open effect above):
  // the signed-in account's version, age tier, avatar and
  // email-forward settings follow the profile as it loads and
  // settles — this MUST re-run on the profile deps (Wave 22/23/
  // 27: resolving the version before the profile settles flashes
  // a wrong "Student"/Free). It never clears a message: the
  // clears live in the open-transition effect above, so a join
  // that changes the profile cannot wipe its own banner.
  // Wave 33 Job D — the role this sync derives the version from:
  // the caller's onboarding read first (the same read the page's
  // knownVersion uses), the profile column second. One shared
  // role input for this effect and the render-time derivation —
  // the modal must never derive from a different role than the
  // page's versionReady signal assumes.
  const modalRole = onboardingRole ?? profile?.onboarding_school_role ?? null;
  useEffect(() => {
    if (open) {
      setAgeTier(ageTierById(profile?.age_tier).id);
      setAvatarChoice(profile?.avatar_choice ?? null);
      setEmailForward(getProfileEmailForward(profile));
      // Site version (Wave 6, shared read path since Wave 7): the
      // profile wins when migration 0035 is applied; otherwise the
      // per-device fallback from the last switch on this device.
      // resolveDisplaySiteVersion / resolveEffectiveToggleUnlocked
      // (lib/accessCodes.ts) implement that rule once for both
      // surfaces — never read profile-or-storage inline here.
      // Never default a teacher to student silently — the stored
      // value is what the switcher shows. Wave 19 Job C: the
      // account's school role is the fallback between the stored
      // choice and the device mirror, so a teacher-role account
      // with no stored choice reads Teacher from its own role,
      // not from whatever the shared device mirror says.
      // Wave 22 Job C: while a signed-in account's profile/role
      // is still loading, the version is unknown — set null and
      // let the render show a loading line, never a guessed
      // version. (profileLoaded is the caller's signal when it
      // knows; otherwise a non-null profile is the signal.)
      // Wave 23 Job D: a signed-out modal has no version at all
      // (null, not the resolved "student") — the old else branch
      // resolved the device mirror for a signed-out open, and
      // the effect never re-ran when the user signed in inside
      // the already-open modal (user was not a dependency), so
      // the signed-out "student" stayed on screen until a
      // profile field happened to change: the Dec 9 re-test's
      // flash, with "Loading your version…" never shown.
      // Wave 27 Job C: the approved membership role is a second
      // per-account role source (see the membershipRole prop):
      // an approved School Admin's onboarding columns are null,
      // so without it the modal read the device mirror and
      // showed "Student". And the settled signal is versionReady
      // when the caller passes it — profileLoaded can be true
      // while the membership role is still in flight from
      // detection, and resolving then would guess from the
      // mirror. While unsettled the version stays null and the
      // render shows "Loading your version…".
      // Wave 31 Job F: the sync goes through
      // resolveDisplaySiteVersion, so an account whose setup is
      // still open and which has no per-account source stores
      // null (loading) instead of the shared mirror's "Student"
      // — the Dec 10 re-test's flash, which the render-time
      // derivation alone could not fix, because the state it
      // trusts for this user was itself synced from the mirror.
      // Wave 33 Job D: the sync stores ONLY a per-account
      // version (roleSourcesSettled = false) — a stored choice,
      // the onboarding role, or the approved membership role —
      // or null. It NEVER stores the shared device mirror / the
      // "student" default: that fallback belongs to the
      // render-time derivation below (which recomputes it from
      // the CURRENT props once the version is settled), and a
      // mirror value stored here is trusted by the render for
      // this user on later paints — the Dec 10 re-test's
      // transient "You are on the Student version" (with the
      // Student button pressed) for a teacher whose membership
      // role had not landed yet when the effect ran. Storing
      // null instead is display-identical for a genuinely
      // decided account (the fallthrough recomputes the same
      // mirror value) and can never flash a wrong version.
      if (!user) {
        setCurrentVersion(null);
        setVersionUserId(null);
      } else if (
        (versionReady ?? profileLoaded ?? profile !== null) === false
      ) {
        setCurrentVersion(null);
        setVersionUserId(user.id);
      } else {
        setCurrentVersion(
          resolveDisplaySiteVersion(
            profile,
            modalRole,
            membershipRole ?? null,
            false,
            onboardingSetupOpen,
          ),
        );
        setVersionUserId(user.id);
      }
      setToggleUnlocked(resolveEffectiveToggleUnlocked(profile));
      // Account deep-link (signed-in view only): scroll the asked
      // block into view, expanding the collapsed AI health details
      // when that is the target. Reopening without the prop scrolls
      // nowhere — the modal opens at the top as before.
      if (user && initialAccountSection) {
        const target =
          initialAccountSection === "avatar"
            ? avatarBlockRef.current
            : initialAccountSection === "plan"
              ? planBlockRef.current
              : initialAccountSection === "ai-health"
                ? aiHealthRef.current
                : initialAccountSection === "grade"
                  ? gradeBlockRef.current
                  : null;
        if (initialAccountSection === "ai-health" && aiHealthRef.current) {
          aiHealthRef.current.open = true;
        }
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMode, initialAccountSection, user?.id, profileLoaded, versionReady, membershipRole, onboardingRole, onboardingSetupOpen, profile?.age_tier, profile?.avatar_choice, profile?.site_version, profile?.version_toggle_unlocked, profile?.email_forward_messages, profile?.onboarding_school_role]);

  // Message-email forward status (Wave 28 Job C): whether the app's
  // mail sender is connected, from GET /api/messages/forward-status
  // (Job B's endpoint). Defensive by design — the endpoint does not
  // exist in this worktree yet, so any failure, non-200, or
  // unexpected shape simply leaves the status unknown and the line
  // hidden; the toggle works regardless. Never throws, never shows
  // a wrong state.
  useEffect(() => {
    if (!open || !user) {
      setMailForwardConfigured(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        // Literal URL: the route-manifest test
        // (lib/apiRoutes.test.ts) requires a route file for every
        // literal "/api/..." a client calls, and the route now
        // exists (app/api/messages/forward-status/route.ts).
        const res = await authedFetch("/api/messages/forward-status");
        if (!res.ok) return;
        const body = (await res.json()) as { mailConfigured?: unknown };
        if (!cancelled && typeof body?.mailConfigured === "boolean") {
          setMailForwardConfigured(body.mailConfigured);
        }
      } catch {
        // Endpoint not shipped yet (or unreachable) — stay hidden.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, user?.id]);

  // A Scholar code typed at sign-up — before the account existed,
  // or while email confirmation was still pending — waits in
  // localStorage (savePendingScholarCode, lib/scholarCodes.ts).
  // Redeem it now that the account is signed in and this modal is
  // open. Runs once per pending code: redeemScholarCode clears the
  // pending copy on any final server answer, and only a network
  // failure leaves it for the next open.
  //
  // WAVE 15.1 FIX (Dec 8): this effect MUST live above the
  // `if (!open) return null` below. It used to sit below that early
  // return (next to redeemScholarCode), so the component ran 30
  // hooks while closed and 31 while open — React threw "Rendered
  // more hooks than during the previous render" the instant the
  // modal opened, crashing the whole app from every Sign in /
  // Make an account entry point. Hooks must never sit below a
  // conditional early return. The effect body already guards on
  // `!open || !user`, and redeemScholarCode / scholarStorage are
  // hoisted function declarations, so moving it here changes no
  // behaviour — it only makes the hook order identical on every
  // render. See lib/authModalHooks.test.ts, which pins this.
  useEffect(() => {
    if (!open || !user) return;
    void applyAllPendingCodes(user.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user?.id]);

  // Wave 50 — OAuth return: the provider redirect lands back on
  // the origin with the modal CLOSED, so the open-effect above
  // never fires. A connect code waiting in sessionStorage (saved
  // before the redirect, or by /connect?code=) binds now that a
  // signed-in user exists. Gated on the session copy so ordinary
  // page loads don't change when Scholar/class codes apply; the
  // ref in applyAllPendingCodes dedupes against the open-effect.
  useEffect(() => {
    if (open || !user) return;
    let sessionCode: string | null = null;
    try {
      sessionCode = sessionStorage.getItem(PENDING_CONNECT_CODE_KEY);
    } catch { /* storage unavailable: local binder still applies */ }
    if (!sessionCode) return;
    void applyAllPendingCodes(user.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user?.id]);

  // Wave 43 Job H — on open while signed out, show a code saved
  // pending from an earlier scan/landing in the code box, so the
  // visitor sees it is kept and will apply after sign-in.
  useEffect(() => {
    if (!open || user) return;
    const pendingClass = readPendingClassCode(scholarStorage());
    const pendingSignup = readPendingSignupCode(scholarStorage());
    const code = pendingClass ?? pendingSignup?.code ?? null;
    if (!code) return;
    if (pendingClass) setSavedClassCode(pendingClass);
    setSignupCodeInput((prev) => prev || code);
    setSignupCodeMessage({
      ok: true,
      message:
        "Your code is saved — sign in or create your account and it applies automatically.",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user?.id]);

  if (!open) return null;

  const configured = isSupabaseConfigured();
  const sb = getSupabase();

  // Wave 29 Job B — what the modal may DISPLAY, derived at RENDER
  // time from the props for the CURRENT user (see
  // resolveModalDisplayVersion / resolveAccountPlanDisplay in
  // lib/accessCodes.ts). The old code rendered the version line
  // from `currentVersion` state, which only the open effect syncs
  // — after paint — so the first paint after opening (or after
  // the user changed while open) showed a stale version from a
  // previous account, and Plan & billing rendered its Free copy
  // whenever `schoolPlanName` was merely absent, including while
  // detection was still in flight. Both now resolve here, on
  // every render: null while unsettled renders the loading lines,
  // never a guessed version or a Free claim.
  const versionSettled =
    user !== null && (versionReady ?? profileLoaded ?? profile !== null);
  const modalVersionState: ModalVersionState = {
    version: currentVersion,
    userId: versionUserId,
  };
  const resolvedDisplayVersion = resolveModalDisplayVersion(
    user?.id ?? null,
    versionSettled,
    modalVersionState,
    profile,
    // Wave 33 Job D — the same aligned role as the sync effect
    // above (caller's onboarding read first, profile column
    // second): the render-time derivation must never see a
    // different role than the state it trusts.
    modalRole,
    membershipRole ?? null,
    onboardingSetupOpen,
  );
  // Wave 35 Job B — a pending teacher never displays the Teacher
  // version, whatever the onboarding role / stored choice says.
  const displayVersion =
    pendingTeacher && resolvedDisplayVersion !== null
      ? "student"
      : resolvedDisplayVersion;
  const planDisplay: AccountPlanDisplay = !versionSettled
    ? "loading"
    : resolveAccountPlanDisplay(schoolPlanName);

  // Wave 33 Job F — which portal links the Teacher / Classroom
  // section may offer, from the APPROVED membership role alone
  // (portalLinksForRole, lib/school.ts): Executive for
  // school_admin, Tech for school_admin + tech_department, neither
  // for teachers, students, or an unknown role (null fails closed
  // — no link flash while detection is still in flight). The
  // portals' own role gates are still the real enforcement; this
  // just stops advertising a door the account cannot use — and
  // makes the portals discoverable for the roles that can use
  // them, which the Dec 10 re-test found missing: the portals
  // worked by direct URL but no UI link reached them from the Hub.
  const portalLinks = portalLinksForRole(membershipRole ?? null);

  // Wave 39 Job B — the one shared account classification
  // (lib/portalGuard.ts) for everything staff-portal-shaped in
  // this modal: the Teacher / Classroom section, the Teacher
  // version switch, and the version-code switch into Teacher.
  // The Wave 38 checks only recognised a student whose approved
  // membership or onboarding role literally said "student", so a
  // fresh student account (no membership row, onboarding skipped
  // or completed as an individual, no stored version) still saw
  // the section and an enabled Teacher switch in the Dec 11
  // preview check. Now a settled account with no staff source
  // classifies as a student/learner and sees none of it; approved
  // staff and staff-intent accounts keep theirs, and a pending
  // teacher keeps the waiting message with no Teacher switch.
  const portalAccountSignals = {
    signedIn: user !== null,
    signalsSettled: versionSettled,
    membershipRole: membershipRole ?? null,
    pendingTeacher: pendingTeacher ?? false,
    onboardingRole: modalRole,
    storedSiteVersion: profile?.site_version ?? null,
    onboardingCompleted: profile?.onboarding_completed ?? null,
  };
  const portalAccountKind = classifyPortalAccount(portalAccountSignals);
  const canSwitchToTeacherVersion =
    portalAccountKind === "approved-staff" ||
    portalAccountKind === "staff-intent";
  const showTeacherPortalLink =
    !pendingTeacher &&
    // Wave 39 Job B — the classification vetoes too:
    // shouldShowTeacherPortalLink alone would offer the link to a
    // student-onboarding account whose stored version says
    // Teacher; classifyPortalAccount reads that account as a
    // settled student.
    canSwitchToTeacherVersion &&
    shouldShowTeacherPortalLink({
      membershipRole: membershipRole ?? null,
      onboardingRole: modalRole,
      // Wave 32 Job F — the stored per-account choice, never
      // displayVersion: the resolved version falls back to the
      // shared device mirror for a decided account with no
      // per-account source, and a "teacher" mirror left by an
      // earlier teacher on this device would offer the link to
      // a student.
      storedSiteVersion: profile?.site_version ?? null,
      versionSettled,
    });
  const showFounderAdminLink = canSeeFounderAdminLink({
    membershipRole: membershipRole ?? null,
    onboardingRole: modalRole,
    storedSiteVersion: profile?.site_version ?? null,
    versionSettled,
    pendingTeacher,
  });
  // The section exists only when it has a staff portal link to
  // offer. A student/learner (or pending teacher, or still-
  // loading account) sees no "Teacher / Classroom" heading and no
  // lone Classroom button — /schools stays reachable from the
  // nav's For Schools item and the pricing page.
  const showTeacherClassroomSection =
    showTeacherPortalLink ||
    portalLinks.executive ||
    portalLinks.tech ||
    showFounderAdminLink;

  async function handleSignOut() {
    if (!sb) return;
    setBusy(true);
    await sb.auth.signOut();
    setBusy(false);
    onAuthChanged();
    onClose();
  }

  // Age & grade tier editor (Batch 4, B8) — changes how StudySMART
  // explains things, the examples it uses, and how strict its content
  // checks are. The parent re-reads the profile via onAuthChanged.
  async function handleSaveAgeTier() {
    if (!user) return;
    setTierSaving(true);
    setTierMessage(null);
    const ok = await updateProfileAgeTier(user.id, ageTier);
    setTierSaving(false);
    if (ok) {
      setTierMessage("Saved — StudySMART will explain things at your level now.");
      onAuthChanged();
    } else {
      setTierMessage(
        "Couldn't save your grade level yet — try again in a moment."
      );
    }
  }

  // Message emails (Wave 28 Job C): the toggle writes straight to
  // profiles.email_forward_messages. While saving the control is
  // disabled; on success the new state stands and the parent
  // re-reads the profile via onAuthChanged; on failure the control
  // reverts and the message says so honestly — needsMigration means
  // migration 0052 is not applied live yet, so nothing was saved.
  async function handleToggleEmailForward(next: boolean) {
    if (!user || emailForwardSaving) return;
    const previous = emailForward;
    setEmailForwardSaving(true);
    setEmailForwardMessage(null);
    const res = await updateProfileEmailForward(user.id, next);
    setEmailForwardSaving(false);
    if (res.ok) {
      setEmailForward(next);
      onAuthChanged();
    } else {
      setEmailForward(previous);
      setEmailForwardMessage(
        res.needsMigration
          ? "Message emails aren't set up yet — try again after the next update."
          : "Couldn't save that setting yet — try again in a moment."
      );
    }
  }

  // Custom avatar — tap a choice and it saves right away. The saved
  // message only appears after the update succeeds; a failure says so
  // honestly and leaves the previous choice in place. The parent
  // re-reads the profile via onAuthChanged, so friends see the new
  // avatar next time their screens load it.
  async function handlePickAvatar(id: string) {
    if (!user || avatarSaving || avatarChoice === id) return;
    setAvatarSaving(true);
    setAvatarMessage(null);
    const res = await updateProfileAvatarChoice(user.id, id);
    setAvatarSaving(false);
    if (res.ok) {
      setAvatarChoice(id);
      setAvatarMessage("Avatar saved — your friends will see it now.");
      onAuthChanged();
    } else if (res.needsMigration) {
      setAvatarMessage(
        "Avatars need a quick database update before they can save — try again later."
      );
    } else {
      setAvatarMessage("Couldn't save your avatar yet — try again in a moment.");
    }
  }

  // Site version (Wave 6): persist the choice on the account and
  // always navigate to that version's home (Wave 7) — Teacher to
  // the Educator Portal, Student / Free to the main app — from
  // either surface. Staying put when already on the target route
  // is a no-op, not a reload. Until migration 0035 is applied live
  // the write reports needsMigration and the choice is kept on this
  // device only — the switch still works, it just does not follow
  // the account. The localStorage mirror is ALSO written when the
  // DB save succeeds, so the device fallback stays accurate; the
  // DB columns remain the source of truth (the profile wins on
  // read).
  async function persistSiteVersion(
    version: SiteVersion,
    unlocked: boolean,
  ): Promise<"saved" | "device-only" | "failed"> {
    if (!user) return "failed";
    const res = await updateProfileSiteVersion(user.id, version, unlocked);
    if (res.ok) {
      storeSiteVersionLocally(version);
      if (unlocked) storeToggleUnlockedLocally();
      return "saved";
    }
    if (res.needsMigration) {
      storeSiteVersionLocally(version);
      if (unlocked) storeToggleUnlockedLocally();
      return "device-only";
    }
    return "failed";
  }

  async function handleSwitchVersion(version: SiteVersion) {
    if (!user || versionSaving || version === displayVersion) return;
    // Wave 38 + Wave 39 Job B: only an account with a staff
    // source switches into Teacher (see portalAccountKind above).
    if (version === "teacher" && !canSwitchToTeacherVersion) {
      setVersionMessage("The Teacher version is for school staff accounts.");
      return;
    }
    setVersionSaving(true);
    setVersionMessage(null);
    const result = await persistSiteVersion(version, toggleUnlocked);
    setVersionSaving(false);
    if (result === "failed") {
      setVersionMessage(
        "Couldn't save that version yet — try again in a moment.",
      );
      return;
    }
    setCurrentVersion(version);
    setVersionUserId(user.id);
    onAuthChanged();
    if (result === "device-only") {
      setVersionMessage(
        `Switched to ${SITE_VERSION_LABELS[version]} — saved on this device only until a quick database update is applied.`,
      );
    }
    // Always land on the version's home, from either surface; a
    // same-route switch (student <-> free on "/") stays put.
    const target = routeAfterVersionSwitch(
      window.location.pathname,
      version,
    );
    if (target) window.location.assign(target);
  }

  // Site version code entry (Wave 6): one input for all four codes.
  // A version code switches straight to that version (and unlocks
  // the switcher); the unlock code only reveals the switcher.
  async function handleSubmitVersionCode() {
    if (!user || versionCodeBusy) return;
    const entered = resolveEnteredCode(versionCode);
    if (entered.kind === "invalid") {
      setVersionCodeMessage(
        "That code isn't recognised — check it and try again.",
      );
      return;
    }
    setVersionCodeBusy(true);
    setVersionCodeMessage(null);
    if (entered.kind === "unlock") {
      // Wave 22 Job C — the version is still unknown (profile
      // loading): there is nothing to persist yet.
      if (!displayVersion) {
        setVersionCodeBusy(false);
        setVersionCodeMessage(
          "Your account is still loading — try again in a moment.",
        );
        return;
      }
      const result = await persistSiteVersion(displayVersion, true);
      setVersionCodeBusy(false);
      if (result === "failed") {
        setVersionCodeMessage(
          "Couldn't unlock the switcher yet — try again in a moment.",
        );
        return;
      }
      setToggleUnlocked(true);
      setVersionCode("");
      setVersionCodeMessage(
        result === "device-only"
          ? "Switcher unlocked — saved on this device only until a quick database update is applied."
          : "Switcher unlocked — pick a version below.",
      );
      onAuthChanged();
      return;
    }
    // Wave 38 + Wave 39 Job B: a version code cannot switch a
    // student/learner (or pending/unsettled) account into Teacher.
    if (entered.version === "teacher" && !canSwitchToTeacherVersion) {
      setVersionCodeBusy(false);
      setVersionCodeMessage("The Teacher version is for school staff accounts.");
      return;
    }
    const result = await persistSiteVersion(entered.version, true);
    setVersionCodeBusy(false);
    if (result === "failed") {
      setVersionCodeMessage(
        "Couldn't switch versions yet — try again in a moment.",
      );
      return;
    }
    setToggleUnlocked(true);
    setCurrentVersion(entered.version);
    setVersionUserId(user.id);
    setVersionCode("");
    setVersionCodeMessage(
      result === "device-only"
        ? `Switched to ${SITE_VERSION_LABELS[entered.version]} — saved on this device only until a quick database update is applied.`
        : `Switched to ${SITE_VERSION_LABELS[entered.version]}.`,
    );
    onAuthChanged();
    // Always land on the version's home, from either surface; a
    // same-route switch (student <-> free on "/") stays put.
    const target = routeAfterVersionSwitch(
      window.location.pathname,
      entered.version,
    );
    if (target) window.location.assign(target);
  }

  // OAuth sign-in (Wave 8): only ever called for a provider whose
  // flag is on (the button is disabled otherwise). signInWithOAuth
  // hands off to the provider's own sign-in page; Supabase redirects
  // back to the site origin afterwards. If the provider turns out
  // not to be enabled in the Supabase dashboard after all, say so
  // honestly and stay on email sign-in — never proceed as if the
  // sign-in worked.
  async function handleOAuthSignIn(provider: OAuthProvider) {
    if (!sb || !configured || oauthBusy) return;
    if (!isOAuthProviderEnabled(provider)) return;
    // Wave 43 Job H — a code in the box is saved pending before
    // the provider redirect and carried in the redirect URL, so
    // it binds when the session returns. (Google itself stays
    // honestly not-connected until a parent sets it up; this is
    // the persistence half, never a faked sign-in.)
    if (signupCodeInput.trim()) savePendingFromCodeText(signupCodeInput);
    // Wave 50 — any pending connect code (from /connect?code=, or
    // a family/Scholar/school code typed in the box) is saved to
    // sessionStorage BEFORE the provider redirect, so it survives
    // the round trip to Google and auto-redeems on return
    // (applyAllPendingCodes). localStorage keeps its copy too.
    const pendingConnect = readPendingConnectCode();
    if (pendingConnect) {
      savePendingConnectCode(pendingConnect);
    } else if (signupCodeInput.trim()) {
      const detected = detectCodePrefix(signupCodeInput);
      if (detected.kind !== "unknown") savePendingConnectCode(detected.code);
    }
    const pendingClass = readPendingClassCode(scholarStorage());
    const pendingSignup = readPendingSignupCode(scholarStorage());
    const pendingForRedirect: PendingCode | null = pendingClass
      ? { kind: "class", code: pendingClass }
      : pendingSignup
        ? pendingSignup.kind === "role"
          ? {
              kind: "role",
              code: pendingSignup.code,
              role: pendingSignup.role ?? "student",
            }
          : { kind: pendingSignup.kind, code: pendingSignup.code }
        : null;
    setOAuthBusy(provider);
    setOAuthMessage(null);
    const { error } = await sb.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: pendingCodeRedirectUrl(
          window.location.origin,
          pendingForRedirect,
        ),
      },
    });
    setOAuthBusy(null);
    if (error) {
      const m = error.message.toLowerCase();
      if (
        m.includes("not enabled") ||
        m.includes("unsupported provider") ||
        m.includes("provider disabled")
      ) {
        setOAuthMessage(
          "That sign-in isn't connected yet — use email sign-in for now."
        );
      } else {
        setOAuthMessage(friendlyAuthError(error.message));
      }
      return;
    }
    // Success hands off to the provider (or back to the app via the
    // redirect) — nothing more to do here; the auth listener in
    // app/page.tsx picks up the session when it returns.
  }

  // Scholar access code (Wave 14 Job 1): redeem one code for this
  // signed-in account. The server is the authority — the RPC
  // (migration 0046) decides whether the code is unused, already
  // used, or unneeded (already Scholar / already School), and only
  // a successful redeem touches the plan. A final answer from the
  // server clears the pending copy (a bad code must not be retried
  // on every open); a network failure keeps it pending so the next
  // open tries again. Returns whether Scholar switched on.
  function scholarStorage(): ScholarCodeStorage {
    try {
      return typeof window === "undefined" ? null : window.localStorage;
    } catch {
      return null;
    }
  }

  async function redeemScholarCode(
    rawCode: string,
  ): Promise<{ ok: boolean; networkError: boolean }> {
    const code = normalizeScholarCode(rawCode);
    if (!isScholarCodeFormat(code)) {
      setScholarCodeMessage({
        ok: false,
        message:
          "That doesn't look like a Scholar code — codes look like SCHOLAR-ABCD-1234.",
      });
      return { ok: false, networkError: false };
    }
    if (scholarCodeBusy) return { ok: false, networkError: false };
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
        message?: string;
      } | null;
      const classified = classifyScholarRedeemResult(data ?? {});
      setScholarCodeMessage({
        ok: classified.ok,
        message:
          typeof data?.message === "string" && data.message
            ? data.message
            : classified.message,
      });
      // A final answer — success or a bad/used code — clears the
      // pending copy; the code is spent, unneeded, or invalid, and
      // retrying it on every open would only repeat the message.
      clearPendingScholarCode(scholarStorage());
      if (classified.ok) {
        setScholarCode("");
        onAuthChanged();
      }
      return { ok: classified.ok, networkError: false };
    } catch {
      setScholarCodeMessage({
        ok: false,
        message:
          "Couldn't reach the server — your code is saved and will be tried again when you open your account.",
      });
      return { ok: false, networkError: true };
    } finally {
      setScholarCodeBusy(false);
    }
  }

  // School role code (Wave 18 Job A): verify a school role code
  // for this already-onboarded account and apply the new role —
  // the wizard's own path (lib/roleCodeEntry.ts), so the
  // messaging matches the wizard exactly ("You're in! You're
  // set up as Teacher at Test School.") and the 0050 role-aware
  // RPC upgrades the existing membership row in place. On
  // success onAuthChanged() refreshes the onboarding role and
  // re-runs school detection, so the roster, class codes and
  // portal access follow the new role with no reload.
  // Shared verify/complete/join deps for school role codes —
  // used by the Account modal code entry and by the sign-up code
  // box binding a role immediately after account creation.
  function roleCodeDeps(forUserId: string | null) {
    return {
          verifyCode: async (code: string, verifyRole: OnboardingRole) => {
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
          completeOnboarding: async (body: { schoolId: string | null; role: OnboardingRole; code?: string; ownerBypass?: boolean }) => {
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
              // failure reason, mirroring the welcome popup:
              // "teacher-seat-cap" is a failed join (the helper
              // returns ok: false with the cap message), so the
              // modal shows it as an error instead of a green
              // "You're in!" with a roster note.
              membershipReason:
                typeof json?.membershipReason === "string" &&
                json.membershipReason !== ""
                  ? json.membershipReason
                  : undefined,
            };
          },
          joinSchool: async (schoolId: string, userId: string, joinRole: "student" | "teacher") => {
            const session = (await getSupabase()?.auth.getSession())?.data
              .session ?? null;
            if (!session?.user || session.user.id !== userId) return false;
            return (
              (await joinSchoolMembership(
                schoolId,
                session.user.id,
                joinRole,
                session.access_token
              )) !== null
            );
          },
          userId: forUserId,
        
    };
  }


  /** Wave 43 Job H — save a scanned/typed code pending BEFORE
   *  sign-in, so it survives the redirect and binds after. Format
   *  is checked here; validity is still the server's call at bind
   *  time, and an invalid code never binds. */
  function savePendingFromCodeText(text: string): boolean {
    const parsed = parsePendingCode(text);
    if (parsed.kind === "invalid") {
      setSignupCodeMessage({ ok: false, message: parsed.message });
      return false;
    }
    const saved =
      parsed.kind === "class"
        ? savePendingClassCode(scholarStorage(), parsed.code)
        : savePendingSignupCode(
            scholarStorage(),
            parsed.kind === "role"
              ? { code: parsed.code, kind: "role", role: parsed.role }
              : { code: parsed.code, kind: parsed.kind },
          );
    if (!saved) {
      setSignupCodeMessage({
        ok: false,
        message:
          "That code couldn't be saved on this device — sign in first, then enter it in Your Account.",
      });
      return false;
    }
    setSavedClassCode(parsed.kind === "class" ? parsed.code : null);
    setSignupCodeInput(parsed.code);
    setSignupCodeMessage({
      ok: true,
      message:
        "Code saved — sign in or create your account and it applies automatically.",
    });
    return true;
  }

  /** Remove every saved/pending code on this device so a fresh
   *  sign-up stays Free and no stale code binds or blocks it. */
  function clearAllSavedCodes() {
    clearPendingSignupCode(scholarStorage());
    clearPendingClassCode(scholarStorage());
    clearPendingScholarCode(scholarStorage());
    clearPendingConnectCodes();
    clearVerifiedTrialCodeLocally(scholarStorage());
    setSavedClassCode(null);
    setSignupCodeInput("");
    setScholarCode("");
    setSignupCodeMessage({ ok: true, message: "Saved code removed — your new account will start on the Free plan." });
  }

  /** Join the class a pending class code names, now signed in.
   *  The join route verifies membership + code server-side; its
   *  plain reason is shown and the pending copy cleared on any
   *  final answer, kept only on a network failure. */
  async function applyPendingClassCode(): Promise<{
    ok: boolean;
    message: string;
  } | null> {
    const code = readPendingClassCode(scholarStorage());
    if (!code) return null;
    try {
      const res = await authedFetch("/api/classes/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        className?: string;
        reason?: string;
        error?: string;
      } | null;
      const ok = res.ok && data?.ok === true;
      if (pendingAfterBindAttempt({ ok }) === "clear") {
        clearPendingClassCode(scholarStorage());
        setSavedClassCode(null);
      }
      return {
        ok,
        message: ok
          ? `You're in ${typeof data?.className === "string" && data.className ? data.className : code}!`
          : typeof data?.reason === "string" && data.reason
            ? data.reason
            : typeof data?.error === "string" && data.error
              ? data.error
              : "That class code couldn't be applied — check it with your teacher.",
      };
    } catch {
      return {
        ok: false,
        message:
          "Couldn't reach the server — your class code is saved and will be tried again when you open your account.",
      };
    }
  }

  /** Apply every pending code now that the account is signed in:
   *  Scholar, then school role/VIP (so a role code can grant the
   *  school membership a class join needs), then the class code.
   *  Deduped by a ref: the open-effect and the sign-in submit can
   *  both fire for the same sign-in. */
  async function applyAllPendingCodes(forUserId: string): Promise<void> {
    if (applyingPendingRef.current) return;
    applyingPendingRef.current = true;
    try {
      const outcomes: { ok: boolean; message: string }[] = [];
      const pendingScholar = readPendingScholarCode(scholarStorage());
      if (pendingScholar) await redeemScholarCode(pendingScholar);
      const pendingSignup = readPendingSignupCode(scholarStorage());
      if (pendingSignup) {
        if (pendingScholar && pendingSignup.kind === "scholar") {
          clearPendingSignupCode(scholarStorage());
        } else {
          outcomes.push(await applySignupCode(pendingSignup, forUserId));
        }
      }
      const pendingClassBefore = readPendingClassCode(scholarStorage());
      const classOutcome = await applyPendingClassCode();
      if (classOutcome) outcomes.push(classOutcome);
      // Wave 50 — pending connect code (/connect?code= QR, saved
      // in sessionStorage + localStorage before sign-in / the
      // OAuth redirect) redeems through the same /api/redeem-code
      // flow as the Redeem box. Skipped when the Scholar/sign-up
      // paths above already applied the very same code. The
      // session copy is cleared on any final server answer; only
      // a network failure keeps it (and the local copy) for the
      // next attempt, matching pendingAfterBindAttempt's rule.
      let connectRedirect: string | undefined;
      const pendingConnect = readPendingConnectCode();
      if (pendingConnect) {
        const alreadyApplied = [pendingScholar, pendingSignup?.code]
          .filter(Boolean)
          .some((c) => String(c).toUpperCase() === pendingConnect.toUpperCase());
        if (alreadyApplied) {
          clearPendingConnectCodes();
        } else {
          const result = await redeemConnectCode(pendingConnect);
          const networkError =
            !result.ok && result.message.startsWith("Couldn't reach the server");
          if (result.ok) {
            clearPendingConnectCodes();
            connectRedirect = result.redirect;
          } else if (!networkError) {
            clearPendingConnectCodeSession();
          }
          outcomes.push({ ok: result.ok, message: result.message });
        }
      }
      if (outcomes.length > 0) {
        // Clear a bound code from the box so a later sign-in in
        // this tab never re-applies a spent code.
        if (outcomes.every((o) => o.ok)) {
          const applied = new Set(
            [pendingSignup?.code, pendingClassBefore]
              .filter(Boolean)
              .map((c) => String(c).toUpperCase()),
          );
          setSignupCodeInput((prev) =>
            applied.has(prev.trim().toUpperCase()) ? "" : prev,
          );
        }
        setSignupCodeMessage({
          ok: outcomes.every((o) => o.ok),
          message: outcomes.map((o) => o.message).join(" "),
        });
        if (outcomes.some((o) => o.ok)) onAuthChanged();
      }
      // A redeemed connect code lands in its portal (parent /
      // family / school), same as redeeming it in the Redeem box.
      if (connectRedirect && connectRedirect !== "/") {
        const target = connectRedirect;
        window.setTimeout(() => { window.location.href = target; }, 900);
      }
    } finally {
      applyingPendingRef.current = false;
    }
  }

  /** Apply a sign-up code now that the account exists + is signed
   *  in: Scholar redeems, a school role code binds the role, a
   *  VIP pilot code is offered to the pilot endpoint (only a
   *  school admin can redeem it — its plain answer is shown).
   *  Returns the plain outcome message; clears the pending copy
   *  on any final answer so it is never retried forever. */
  async function applySignupCode(
    pending: PendingSignupCode,
    forUserId: string,
  ): Promise<{ ok: boolean; message: string }> {
    if (pending.kind === "scholar") {
      const redeemed = await redeemScholarCode(pending.code);
      if (!redeemed.networkError) clearPendingSignupCode(scholarStorage());
      return {
        ok: redeemed.ok,
        message: redeemed.ok
          ? "Welcome to Scholar — everything is unlimited now."
          : "Your Scholar code couldn't be applied — check it in Your Account.",
      };
    }
    if (pending.kind === "vip") {
      try {
        const session = (await getSupabase()?.auth.getSession())?.data.session ?? null;
        const res = await fetch("/api/school/pilot-redeem", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            code: pending.code,
            userId: forUserId,
            accessToken: session?.access_token,
          }),
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: unknown;
          message?: string;
        } | null;
        clearPendingSignupCode(scholarStorage());
        return {
          ok: data?.ok === true,
          message:
            typeof data?.message === "string" && data.message
              ? data.message
              : "That pilot code couldn't be redeemed just now.",
        };
      } catch {
        return {
          ok: false,
          message: "Couldn't reach the server — your code is saved and will be tried again when you open your account.",
        };
      }
    }
    const role = pending.role ?? "student";
    const result = await enterSchoolRoleCode(roleCodeDeps(forUserId), {
      code: pending.code,
      role,
    });
    // A final server answer clears the pending copy; a network
    // failure keeps it for the next attempt (Wave 43 Job H).
    if (
      pendingAfterBindAttempt({
        ok: result.ok,
        networkError: !result.ok && result.message === ROLE_CODE_NETWORK_MESSAGE,
      }) === "clear"
    ) {
      clearPendingSignupCode(scholarStorage());
    }
    if (!result.ok) return { ok: false, message: result.message };
    const label = ROLE_LABELS[result.role];
    const success =
      result.role === "teacher" && !result.ownerBypass && result.rosterOk
        ? pendingTeacherWaitingMessage(result.schoolName)
        : result.ownerBypass
          ? `You're in! Owner access unlocked — you're set up as ${label}.`
          : `You're in! You're set up as ${label} at ${result.schoolName ?? "your school"}.`;
    return {
      ok: true,
      message:
        result.rosterOk || !result.rosterNote
          ? success
          : `${success} ${result.rosterNote}`,
    };
  }

  async function handleEnterRoleCode() {
    if (roleCodeBusy) return;
    if (!roleCodeRole) {
      setRoleCodeMessage({
        ok: false,
        message:
          "Pick a role first — Student, Teacher, Administration, or Tech Department.",
      });
      return;
    }
    const role = roleCodeRole;
    setRoleCodeBusy(true);
    setRoleCodeMessage(null);
    try {
      const result = await enterSchoolRoleCode(
        roleCodeDeps(user?.id ?? null),
        { code: roleCode, role },
      );
      if (!result.ok) {
        setRoleCodeMessage({ ok: false, message: result.message });
        return;
      }
      const label = ROLE_LABELS[result.role];
      // Wave 35 Job B — a teacher join lands PENDING approval:
      // say so, instead of "You're in! set up as Teacher".
      const success =
        result.role === "teacher" && !result.ownerBypass && result.rosterOk
          ? pendingTeacherWaitingMessage(result.schoolName)
          : result.ownerBypass
            ? `You're in! Owner access unlocked — you're set up as ${label}.`
            : `You're in! You're set up as ${label} at ${result.schoolName ?? "your school"}.`;
      setRoleCodeMessage({
        ok: true,
        message:
          result.rosterOk || !result.rosterNote
            ? success
            : `${success} ${result.rosterNote}`,
      });
      setRoleCode("");
      onAuthChanged();
    } catch {
      setRoleCodeMessage({
        ok: false,
        message:
          "Couldn't reach the server — check your connection and try again.",
      });
    } finally {
      setRoleCodeBusy(false);
    }
  }

  // (Wave 15.1: the pending-Scholar-code effect that used to live
  // here moved above `if (!open) return null` — a hook below a
  // conditional early return crashes the modal on open. See above.)

  async function handleSubmit() {
    if (!sb || !configured) return;
    setMessage(null);
    if (!email.trim() || !password) {
      setMessage("Enter your email and password.");
      return;
    }
    if (password.length < 6) {
      setMessage("Your password needs at least 6 characters.");
      return;
    }
    setBusy(true);
    // Wave 29 Job A — the user id this modal session just created
    // (a session exists), if any. Reported to the caller after
    // onAuthChanged() so the home page can close the modal as soon
    // as the new account's wizard is pending. Stays null for a
    // sign-in, an already-registered email, and a
    // needs-confirmation signup (no session yet).
    let signedUpUserId: string | null = null;
    try {
      if (mode === "signup") {
        const cleanUsername = username.trim().toLowerCase();
        if (!isValidUsername(cleanUsername)) {
          setMessage(
            "Pick a username with 3–20 letters, numbers, or underscores."
          );
          setBusy(false);
          return;
        }
        // Name filter (Wave 38): username + display name, leet /
        // spacing bypasses included. Blocked attempts are flagged
        // for /admin/name-flags; the account is not created.
        const usernameCheck = checkNameAllowed(cleanUsername);
        if (!usernameCheck.ok) {
          reportBlockedNameAttempt({ name: cleanUsername, surface: "signup-username" });
          setMessage(usernameCheck.message);
          setBusy(false);
          return;
        }
        const displayCheck = checkNameAllowed(displayName.trim());
        if (!displayCheck.ok) {
          reportBlockedNameAttempt({ name: displayName.trim(), surface: "signup-display-name" });
          setMessage(displayCheck.message);
          setBusy(false);
          return;
        }
        // Sign-up codes (Wave 38, fixed Wave 39 Job C): EVERY code
        // that would be applied after creation — the sign-up code
        // box, the separate Scholar access-code box, and any
        // pending code saved on this device — is verified
        // server-side BEFORE the account exists, so an invalid
        // code creates no account and no wrong role/plan. (Wave 38
        // verified only role codes; a Scholar/VIP code was
        // format-checked alone and only failed after signUp().)
        // The check is read-only — it never consumes the code,
        // which still binds immediately after creation below. A
        // verified school code is saved as the verified-trial-code
        // handoff AND the pending sign-up code. Empty everywhere =
        // normal sign-up, unchanged.
        // Wave 43 Job H — a class code typed/scanned in the box
        // is saved pending and joins after creation; it is not a
        // sign-up code and never blocks account creation.
        if (isParentSignup && !isParentCodeFormat(parentCodeInput)) {
          setParentCodeMessage(
            "That doesn't look like a parent code — parent codes look like FAM-PAR-XXXX. Check the code, or untick “I am a Parent” to sign up as a student."
          );
          setBusy(false);
          return;
        }
        let signupInputForCollect = signupCodeInput;
        const typedPending = parsePendingCode(signupCodeInput);
        if (typedPending.kind === "class") {
          savePendingClassCode(scholarStorage(), typedPending.code);
          setSavedClassCode(typedPending.code);
          signupInputForCollect = "";
        } else if (
          savedClassCode &&
          signupCodeInput.trim().toUpperCase() === savedClassCode
        ) {
          signupInputForCollect = "";
        }
        const collected = collectSignupCodesToVerify({
          signupInput: signupInputForCollect,
          scholarInput: scholarCode,
          pendingSignupCode: readPendingSignupCode(scholarStorage()),
          pendingScholarCode: readPendingScholarCode(scholarStorage()),
        });
        const showCodeError = (source: SignupCodeSource, text: string) => {
          if (source === "scholar-box") {
            setScholarCodeMessage({ ok: false, message: text });
          } else {
            setSignupCodeMessage({ ok: false, message: text });
          }
          setMessage(text);
        };
        // A definitively-invalid SAVED code is cleared so the next
        // attempt is not blocked by a code the user cannot see in
        // either box; an entered code stays put to fix or clear.
        const clearSavedCode = (source: SignupCodeSource) => {
          if (source === "pending-signup") {
            clearPendingSignupCode(scholarStorage());
          } else if (source === "pending-scholar") {
            clearPendingScholarCode(scholarStorage());
          }
        };
        if (!collected.ok) {
          clearSavedCode(collected.source);
          showCodeError(collected.source, collected.message);
          setBusy(false);
          return;
        }
        let pendingSignup: PendingSignupCode | null = null;
        for (const { parsed, source } of collected.codes) {
          if (parsed.kind === "role") {
            let verify: RoleCodeVerifyResult;
            let verifyStatus = 0;
            try {
              const res = await fetch(signupCodeVerifyEndpoint(parsed), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ code: parsed.code, role: parsed.role }),
              });
              verifyStatus = res.status;
              verify =
                ((await res.json().catch(() => null)) as RoleCodeVerifyResult | null) ??
                { ok: false, reason: SIGNUP_CODE_CHECK_FAILED_MESSAGE };
            } catch {
              showCodeError(source, SIGNUP_CODE_CHECK_FAILED_MESSAGE);
              setBusy(false);
              return;
            }
            if (!verify.ok) {
              // 5xx = the check could not run (keep any saved
              // code for a retry); anything else is a verdict on
              // the code itself.
              if (verifyStatus < 500) clearSavedCode(source);
              showCodeError(source, verify.reason);
              setBusy(false);
              return;
            }
            saveVerifiedTrialCodeLocally(scholarStorage(), {
              code: parsed.code,
              role: parsed.role,
              schoolId: verify.schoolId,
              schoolName: verify.schoolName,
            });
            // First entered code wins the pending slot (the
            // Scholar box code also rides the pending-Scholar
            // path below, so both still bind).
            if (!pendingSignup && source !== "pending-signup" && source !== "pending-scholar") {
              pendingSignup = { code: parsed.code, kind: "role", role: parsed.role };
            }
          } else {
            let outcome;
            try {
              const res = await fetch(signupCodeVerifyEndpoint(parsed), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ code: parsed.code }),
              });
              outcome = classifySignupCodeVerifyResponse(
                await res.json().catch(() => null),
              );
            } catch {
              showCodeError(source, SIGNUP_CODE_CHECK_FAILED_MESSAGE);
              setBusy(false);
              return;
            }
            if (!outcome.ok) {
              if (!outcome.checkFailed) clearSavedCode(source);
              showCodeError(source, outcome.message);
              setBusy(false);
              return;
            }
            if (!pendingSignup && source !== "pending-signup" && source !== "pending-scholar") {
              pendingSignup = { code: parsed.code, kind: parsed.kind };
            }
          }
        }
        if (pendingSignup) {
          savePendingSignupCode(scholarStorage(), pendingSignup);
        }
        const taken = await getProfileByUsername(cleanUsername);
        if (taken) {
          setMessage("That username is already taken — try another one.");
          setBusy(false);
          return;
        }
        const name = displayName.trim() || cleanUsername;
        // Wave 14 Job 1: a Scholar code typed on this form is saved
        // pending BEFORE the account is created — when email
        // confirmation is on, sign-up returns no session, so the
        // code can only be redeemed after the user confirms and
        // signs in (the Account view retries it on open). The code
        // was verified above; save its normalised form so the
        // SCH-XXXX-XXXX short spelling survives too.
        const enteredScholar = collected.codes.find(
          (c) => c.source === "scholar-box" && c.parsed.kind === "scholar",
        );
        if (enteredScholar) {
          savePendingScholarCode(scholarStorage(), enteredScholar.parsed.code);
        }
        const { data, error } = await sb.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { username: cleanUsername, display_name: name, age_tier: ageTier },
          },
        });
        if (error) {
          // friendlyAuthError translates "User already registered"
          // (the error Supabase returns when Confirm-email is off)
          // into plain language — the raw message never tells the
          // student what to do next.
          setMessage(friendlyAuthError(error.message));
          setBusy(false);
          return;
        }
        const newUser = data.user;
        // Wave 13 Fix 3 (a.khanna@rivers.org, Dec 7): when
        // Confirm-email is on, signUp() for an email that already
        // belongs to a confirmed account returns NO error — it
        // returns an obfuscated fake user (empty identities, no
        // session) and sends NO confirmation email. The old code
        // treated any user without a session as a fresh account
        // ("check your email"), so the user waited forever for an
        // email that never comes. classifySignupResponse checks
        // the fake user FIRST — send them to sign-in instead.
        const signupClass = classifySignupResponse(newUser, !!data.session);
        if (signupClass === "already-registered") {
          setMessage(
            "An account with that email already exists — sign in instead."
          );
          setMode("signin");
          setBusy(false);
          return;
        }
        if (signupClass === "needs-confirmation") {
          // Email confirmation is on: there is no session yet, so the
          // profile insert below cannot pass row-level security (it
          // requires auth.uid() = user_id). Do not attempt the doomed
          // insert — the profile is created when the student signs in
          // after confirming (see lib/profileRepair.ts).
          setMessage(
            "Account created — check your email for a confirmation link, then sign in. Your profile is set up when you sign in."
          );
          setBusy(false);
          return;
        }
        // Wave 29 Job A — past the early returns, a session exists:
        // this is a fresh account signed in right away.
        if (data.session?.user) signedUpUserId = data.session.user.id;
        if (newUser) {
          // The live profiles table has an `id` PK (default
          // gen_random_uuid) with a foreign key to auth.users, which
          // migration 0001 never defined — an insert that leaves `id`
          // unset gets a random default and fails with 23503. Set it
          // to the auth user id, the same value as `user_id`.
          const profileRow = {
            id: newUser.id,
            user_id: newUser.id,
            username: cleanUsername,
            display_name: name,
            age_tier: ageTier,
          };
          let { error: profileError } = await sb
            .from("profiles")
            .insert(profileRow);
          if (profileError && /age_tier/i.test(profileError.message ?? "")) {
            // age_tier is migration 0020: until it is applied live the
            // column does not exist — retry without it so the profile
            // still gets created now (the tier is repaired on next
            // sign-in from the auth metadata above).
            const { age_tier: _dropped, ...withoutTier } = profileRow;
            ({ error: profileError } = await sb
              .from("profiles")
              .insert(withoutTier));
          }
          if (profileError) {
            // The account IS signed in (there is a session) — do not
            // strand the student on this screen. The profile is
            // repaired on the next sign-in; friends just cannot find
            // the account until then.
            setMessage(
              "Account created and you are signed in — your profile will finish setting up when you sign in again."
            );
          // No redirect is added after a successful sign-up: a new
          // profile defaults to onboarding_completed=false
          // (migration 0037), so the onboarding gate in app/page.tsx
          // shows the wizard next — that is Step 2 of the
          // sign-up/onboarding rewrite (Wave 8).
          } else {
            setMessage(
              "Account created — you are signed in. Welcome to StudySMART!"
            );
          }
        } else {
          setMessage(
            "Account created — you are signed in. Welcome to StudySMART!"
          );
        }
      } else {
        const { data, error } = await sb.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) {
          setMessage(friendlyAuthError(error.message));
          setBusy(false);
          return;
        }
        setMessage("Signed in — welcome back!");
        // Wave 43 Job H — a code scanned/typed before sign-in
        // binds now, through the same server verification as a
        // code entered signed-in. The open-effect would also
        // catch it; the ref dedupes the two.
        if (signupCodeInput.trim()) savePendingFromCodeText(signupCodeInput);
        if (data.user) await applyAllPendingCodes(data.user.id);
      }
      // Wave 14 Job 1: a Scholar code saved at sign-up (the code
      // was typed before the account existed) applies now that
      // the account is signed in. A successful redeem replaces
      // the welcome message with the Scholar welcome; a failed
      // redeem leaves the pending code for the Account view, which
      // retries it on open and shows the server's reason there.
      if (mode === "signup") {
        const pending = readPendingScholarCode(scholarStorage());
        if (pending) {
          const redeemed = await redeemScholarCode(pending);
          if (redeemed.ok) {
            setMessage(
              "Account created — welcome to Scholar! Everything is unlimited now."
            );
          }
        }
        // Bind the sign-up code immediately (Wave 38): role codes
        // set the role/membership now, not in a later wizard step.
        let pendingSignup = readPendingSignupCode(scholarStorage());
        if (pending && pendingSignup?.kind === "scholar") {
          // Same code already redeemed via the Scholar pending path.
          clearPendingSignupCode(scholarStorage());
          pendingSignup = null;
        }
        if (pendingSignup && signedUpUserId) {
          const outcome = await applySignupCode(pendingSignup, signedUpUserId);
          setSignupCodeMessage(outcome);
          if (outcome.ok) {
            setMessage(`Account created — ${outcome.message}`);
          } else {
            setMessage(
              `Account created and you are signed in. ${outcome.message}`,
            );
          }
        }
        // Wave 43 Job H — a pending class code joins now too.
        if (signedUpUserId) {
          const pendingClassBefore = readPendingClassCode(scholarStorage());
      const classOutcome = await applyPendingClassCode();
          if (classOutcome) setSignupCodeMessage(classOutcome);
        }
      }
      // Wave 45 Part 5 — parent signup: redeem the FAM-PAR code
      // against the fresh session (Worker A's /api/redeem-code),
      // then go straight to the Parent Portal. A failed redeem
      // keeps the account and says so plainly — never a fake link.
      if (mode === "signup" && isParentSignup && signedUpUserId) {
        try {
          const res = await authedFetch("/api/redeem-code", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code: normalizeFamilyCode(parentCodeInput) }),
          });
          const data = await res.json().catch(() => null);
          if (res.ok && data?.ok !== false) {
            window.location.href = "/parent-portal";
            return;
          }
          setParentCodeMessage(
            data?.message ??
              "Your account was created, but that parent code could not be applied — check it and try again from the Parent Portal link, or ask the family owner for a fresh code."
          );
        } catch {
          setParentCodeMessage(
            "Your account was created, but we could not reach the server to apply your parent code — sign in and try the code again."
          );
        }
      }
      onAuthChanged();
      // Wave 29 Job A — report the just-created account (if this
      // was a signup with a session) AFTER the auth refresh, so
      // the home page's wizard gate can use its just-created
      // bypass. Wave 36 Job B — this never closes the modal; the
      // wizard mounts only after the user closes it. Sign-ins
      // never report anything here.
      if (signedUpUserId) onSignUpSuccess?.(signedUpUserId);
      // NO auto-close here, ever (Wave 19 Job C removed the old
      // 900ms timer; Wave 36 Job B removed every remaining
      // auto-close / redirect-on-close path in app/page.tsx
      // after fresh signup78/79 still self-closed and closing
      // the auto-opened post-sign-in modal still redirected
      // A/B). The modal stays open until the user closes it (X,
      // backdrop tap, or Sign out), and closing it never
      // navigates. The post-sign-in flow is sequenced after
      // that close: the onboarding wizard (incomplete setup) or
      // the Free welcome popup mounts once the modal is closed,
      // and an approved teacher/admin reaches their portal by
      // clicking its link in this modal.
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/50 p-4 backdrop-blur-sm sm:items-center"
      onClick={onClose}
    >
      <div
        className="card my-auto max-h-[90dvh] w-full max-w-md overflow-y-auto p-6 shadow-lift animate-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
            <User className="h-5 w-5 text-brand-600" /> Your Account
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-2 text-ink-400 hover:bg-ink-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!configured && (
          <p className="feedback-neutral mt-4">
            Accounts are not set up yet — the StudySMART Supabase project
            still needs to be connected. You can still generate study guides
            without an account.
          </p>
        )}

        {configured && user && signupCodeMessage && (
          <p className={joinMessageClassName(signupCodeMessage.ok)}>
            {signupCodeMessage.message}
          </p>
        )}
        {configured && user && (
          <div className="mt-4 space-y-3">
            <div className="flex items-center gap-3">
              <Avatar
                displayName={profile?.display_name ?? user.email}
                avatarChoice={profile?.avatar_choice ?? null}
                photoUrl={profile?.avatar_url ?? null}
                size={40}
              />
              <p className="text-sm leading-relaxed text-ink-600">
                Signed in as{" "}
                <strong>{profile?.display_name ?? user.email}</strong>
                {profile?.username ? ` (@${profile.username})` : ""}
              </p>
            </div>
            <p className="text-xs leading-relaxed text-ink-400">
              Your email is never shown to anyone. Other people only see your
              username and display name.
            </p>
            <AccountQuickLinks onClose={onClose} hasClassroom={Boolean(schoolPlanName)} />
            <ReferralPanel />
            {pendingTeacher && (
              <p
                role="status"
                className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium leading-relaxed text-amber-900 dark:border-amber-500/40 dark:bg-amber-950 dark:text-amber-100"
              >
                {pendingTeacherWaitingMessage(pendingSchoolName)}
              </p>
            )}
            {/* Custom avatar (Dec 5): pick a built-in character — it
                shows next to your name for friends, in group chats,
                and in Battle Arena. No photo upload. Tapping a choice
                saves it right away. */}
            <div id="account-avatar" ref={avatarBlockRef}>
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-ink-400">
                Your avatar
              </p>
              <div className="mt-1.5 grid grid-cols-7 gap-2">
                {AVATAR_CHOICES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => void handlePickAvatar(c.id)}
                    disabled={avatarSaving}
                    aria-pressed={avatarChoice === c.id}
                    aria-label={`Pick the ${c.label} avatar`}
                    title={c.label}
                    className={`rounded-full p-0.5 transition ${
                      avatarChoice === c.id
                        ? "ring-2 ring-brand-500 ring-offset-2"
                        : "hover:ring-2 hover:ring-ink-200 hover:ring-offset-2"
                    } disabled:opacity-60`}
                  >
                    <Avatar
                      displayName={c.label}
                      avatarChoice={c.id}
                      size={36}
                    />
                  </button>
                ))}
              </div>
              {avatarMessage && (
                <p className="feedback-neutral mt-2">{avatarMessage}</p>
              )}
            </div>
            {/* Teacher / Classroom switcher (Dec 3 nav restructure):
                the same account can switch between the Teacher Portal
                (live classroom controls, assignments, Study Mode) and
                the Classroom / Schools page. Wave 30/31/32 gated the
                Teacher Portal link itself (shouldShowTeacherPortalLink
                above); Wave 39 Job B gates the WHOLE section: it
                renders only when a staff portal link is actually on
                offer (showTeacherClassroomSection), so a student /
                learner account — including the fresh account with no
                membership or onboarding role, which the Dec 11 preview
                check caught seeing this heading plus a lone Classroom
                button — sees no Teacher/Classroom section at all. The
                portals' own role gates remain the real enforcement. */}
            {showTeacherClassroomSection && (
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-ink-400">
                  Teacher / Classroom
                </p>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {showTeacherPortalLink && (
                    <a href="/school-admin" className="btn-secondary btn-sm">
                      <ShieldCheck className="h-4 w-4" /> Teacher Portal
                    </a>
                  )}
                  {/* Wave 33 Job F — Executive / Tech portals, same
                      section, same approved-membership gate
                      (portalLinks above): an admin reaches both
                      portals from the Hub without knowing the URLs,
                      tech staff reach the Tech portal, and teachers /
                      students see neither link at all. */}
                  {portalLinks.executive && (
                    <a
                      href="/school-admin/executive"
                      className="btn-secondary btn-sm"
                    >
                      <ShieldCheck className="h-4 w-4" /> Executive portal
                    </a>
                  )}
                  {portalLinks.tech && (
                    <a href="/school-admin/tech" className="btn-secondary btn-sm">
                      <Wrench className="h-4 w-4" /> Tech portal
                    </a>
                  )}
                  {showFounderAdminLink && (
                    <a href="/admin/outreach" className="btn-secondary btn-sm">
                      <Mail className="h-4 w-4" /> Founder Outreach
                    </a>
                  )}
                  <a href="/schools" className="btn-secondary btn-sm">
                    <User className="h-4 w-4" /> Classroom
                  </a>
                </div>
              </div>
            )}
            {/* Site version (Wave 6, Dec 5): Student / Teacher / Free.
                The switcher is locked until a code is entered — the
                unlock code reveals it, and a version code switches
                straight to that version. Teacher opens the Educator
                Portal (/school-admin); Student and Free are this
                app, Free on the Free plan. The codes are a
                convenience gate, not real authentication — teacher
                access is still governed by school membership/roles. */}
            <div id="account-version">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-ink-400">
                Site version
              </p>
              {/* Wave 22 Job C — while the version is unknown
                  (displayVersion null: the profile/role is still
                  loading), show a neutral loading line, never a
                  guessed version. Wave 29 Job B — the line reads
                  the render-time derivation, not `currentVersion`
                  state: state from a previous open / previous
                  account rendered for one paint before the open
                  effect re-ran, and that was the Student flash. */}
              {displayVersion === null ? (
                <p className="mt-1 text-xs leading-relaxed text-ink-500">
                  Loading your version…
                </p>
              ) : pendingTeacher ? (
                <p className="mt-1 text-xs leading-relaxed text-ink-500">
                  Teacher access is waiting for approval — you are on
                  the standard version until a School Admin approves
                  your request.
                </p>
              ) : (
                <p className="mt-1 text-xs leading-relaxed text-ink-500">
                  You are on the{" "}
                  <strong>{SITE_VERSION_LABELS[displayVersion]}</strong>{" "}
                  version.{" "}
                  {SITE_VERSION_DESCRIPTIONS[displayVersion]}
                </p>
              )}
              {toggleUnlocked ? (
                <>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {visibleVersionSwitchOptions(SITE_VERSIONS, portalAccountSignals).map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => void handleSwitchVersion(v)}
                        disabled={
                          versionSaving ||
                          displayVersion === null ||
                          v === displayVersion
                        }
                        aria-pressed={v === displayVersion}
                        className={
                          v === displayVersion
                            ? "btn-primary btn-sm"
                            : "btn-secondary btn-sm"
                        }
                      >
                        {SITE_VERSION_LABELS[v]}
                      </button>
                    ))}
                  </div>
                  {versionMessage && (
                    <p className="feedback-neutral mt-2">{versionMessage}</p>
                  )}
                </>
              ) : (
                <>
                  <p className="mt-1 text-xs leading-relaxed text-ink-500">
                    Have a version code or the switcher unlock code? Enter
                    it here — a version code switches you straight to
                    that version.
                  </p>
                  <div className="mt-2 flex gap-2">
                    <input
                      id="auth-version-code"
                      value={versionCode}
                      onChange={(e) => setVersionCode(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handleSubmitVersionCode();
                      }}
                      placeholder="WORD-WORD-1234"
                      autoCapitalize="characters"
                      autoComplete="off"
                      className="input flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSubmitVersionCode()}
                      disabled={versionCodeBusy || !versionCode.trim()}
                      className="btn-secondary btn-sm shrink-0"
                    >
                      {versionCodeBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : null}
                      Use code
                    </button>
                  </div>
                  {versionCodeMessage && (
                    <p className="feedback-neutral mt-2">
                      {versionCodeMessage}
                    </p>
                  )}
                </>
              )}
            </div>
            {/* Message emails (Wave 28 Job C): the per-user toggle for
                forwarding group-chat messages to the account email
                (profiles.email_forward_messages, migration 0052,
                default ON). Directly under Site version, in the
                signed-in account view. The status line below it only
                appears when GET /api/messages/forward-status answers
                mailConfigured: false — it never claims an email was
                sent, and when the endpoint is missing the line stays
                hidden entirely. */}
            <div id="account-message-emails">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-ink-400">
                Message emails
              </p>
              <label className="mt-1.5 flex cursor-pointer items-start gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  checked={emailForward}
                  disabled={emailForwardSaving}
                  onChange={() => void handleToggleEmailForward(!emailForward)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-brand-600"
                />
                Email me when someone messages me
              </label>
              <p className="mt-1 text-xs leading-relaxed text-ink-500">
                When on, StudySMART emails you at your account email
                about messages you RECEIVE — &apos;[Name] said …&apos;
                when a friend messages you. It does not affect
                messages you send. Turn it off to stop these emails.
              </p>
              {mailForwardConfigured === false && (
                <p className="mt-1 text-xs leading-relaxed text-ink-500">
                  Email forwarding is waiting for setup — your messages
                  are saved and will be forwarded once the app&apos;s
                  mail sender is connected.
                </p>
              )}
              {emailForwardMessage && (
                <p className="feedback-neutral mt-2">{emailForwardMessage}</p>
              )}
            </div>
            {/* Plan & billing (Dec 5, plans job; full Stripe spec):
                Scholar upgrade goes straight to Stripe Checkout, and
                subscribers manage or cancel from Stripe's Customer
                Billing Portal. Both buttons report honestly when
                checkout / the portal isn't connected yet. */}
            <div id="account-plan" ref={planBlockRef}>
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-ink-400">
                Plan &amp; billing
              </p>
              {/* Wave 15 Job 1: the unregistered-school banner — the
                  user's school-style email has no active School Plan
                  behind it, so this account is on Free. Exact
                  wording from the spec; the link goes to the school
                  partner page to share with a teacher/principal. */}
              {showUnregisteredSchoolBanner && (
                <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-relaxed text-amber-900">
                  {UNREGISTERED_SCHOOL_BANNER}{" "}
                  <a
                    href="/schools-partner"
                    className="font-semibold underline"
                  >
                    Share the school partner link
                  </a>
                </p>
              )}
              {/* Wave 27 Job C — a School Plan account (an approved
                  membership at the named school) is NOT a Free
                  account: the old copy below presented every
                  account as Free, so the Dec 9 re-test's School
                  Admin saw "Free" in Plan & billing despite
                  holding an approved School Admin membership.
                  The School Plan line names the school; Scholar
                  stays offered below as a separate individual
                  upgrade. When no school covers the account the
                  Free copy is the honest one. Wave 29 Job B —
                  the Free copy is gated on the plan source having
                  settled (planDisplay): `schoolPlanName` being
                  merely absent also meant detection was still in
                  flight, so the Free copy flashed before the
                  School Plan line landed. While loading, a
                  loading line — never a Free claim. */}
              {planDisplay === "loading" ? (
                <p className="mt-1 text-xs leading-relaxed text-ink-500">
                  Loading your plan…
                </p>
              ) : planDisplay === "school" ? (
                <p className="mt-1 text-xs leading-relaxed text-ink-500">
                  School Plan — {schoolPlanName}: your school covers
                  StudySMART, so school features are included.
                  Scholar (${SCHOLAR_PRICE_MONTHLY}/month) is a
                  separate individual upgrade that makes everything
                  unlimited.
                </p>
              ) : (
                <p className="mt-1 text-xs leading-relaxed text-ink-500">
                  Free gives you 2 study guides a week, 4 homework problems a
                  day, and 10 Battle Arena games a week. Scholar ($5.99/month)
                  makes everything unlimited.
                </p>
              )}
              <div className="mt-2 flex flex-wrap items-start gap-2">
                <a href="/upgrade-scholar" className="btn-primary btn-sm">Explore Scholar Benefits &amp; Upgrade →</a>
                <ScholarCheckoutButton />
                <ManageSubscriptionButton />
              </div>
              {/* Scholar access code (Wave 14 Job 1): one code
                  upgrades this account to Scholar — including a
                  code from a Scholar purchase (shown on the
                  /scholar success page) and the owner's code. A
                  code typed at sign-up is redeemed automatically
                  when this panel opens (see the pending-code
                  effect); this input is for a code entered later.
                  The server decides — an already-used code, or a
                  code this account does not need, is reported
                  honestly and never consumed. */}
              <div className="mt-3">
                <label
                  className="text-sm font-bold"
                  htmlFor="auth-scholar-code"
                >
                  Have a Scholar access code?
                </label>
                <div className="mt-1 flex gap-2">
                  <input
                    id="auth-scholar-code"
                    value={scholarCode}
                    onChange={(e) => {
                      setScholarCode(e.target.value);
                      if (!e.target.value.trim()) clearPendingScholarCode(scholarStorage());
                    }}
                    placeholder="SCHOLAR-XXXX-XXXX"
                    autoCapitalize="characters"
                    autoComplete="off"
                    className="input min-w-0 flex-1 uppercase"
                  />
                  <button
                    type="button"
                    onClick={() => void redeemScholarCode(scholarCode)}
                    disabled={scholarCodeBusy || !scholarCode.trim()}
                    className="btn-secondary btn-sm shrink-0"
                  >
                    {scholarCodeBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : null}
                    Use code
                  </button>
                </div>
                <p className="mt-1 text-xs text-ink-400">
                  One code upgrades one account to Scholar.
                </p>
                {scholarCodeMessage && (
                  <p className={joinMessageClassName(scholarCodeMessage.ok)}>
                    {scholarCodeMessage.message}
                  </p>
                )}
              </div>
              {/* School role code (Wave 18 Job A): the in-app
                  entry point for an already-onboarded account to
                  re-verify a school role code — the wizard only
                  fires for incomplete onboarding, so without this
                  a student who later gets a teacher code could
                  never become a Teacher. Entering a code sets
                  this account's school role (a teacher code makes
                  a student a Teacher, with the roster and class
                  codes). Same verify → complete path as the
                  wizard; the 0050 role-aware RPC upgrades the
                  existing membership row in place. */}
              <div className="mt-3">
                <label
                  className="text-sm font-bold"
                  htmlFor="auth-role-code-role"
                >
                  Have a school role code?
                </label>
                <p className="mt-1 text-xs leading-relaxed text-ink-500">
                  A school code sets your role at your school — for
                  example, a student with a teacher code becomes a
                  Teacher, with the roster and class codes.
                </p>
                <select
                  id="auth-role-code-role"
                  value={roleCodeRole}
                  onChange={(e) =>
                    setRoleCodeRole(e.target.value as OnboardingRole | "")
                  }
                  className="input mt-2"
                >
                  <option value="">Choose your role</option>
                  {(
                    [
                      "student",
                      "teacher",
                      "administration",
                      "tech_department",
                    ] as OnboardingRole[]
                  ).map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
                <div className="mt-2 flex gap-2">
                  <input
                    id="auth-role-code"
                    value={roleCode}
                    onChange={(e) => setRoleCode(e.target.value)}
                    placeholder={
                      roleCodeRole
                        ? ROLE_CODE_EXAMPLES[roleCodeRole]
                        : "Enter your school role code"
                    }
                    autoCapitalize="characters"
                    autoComplete="off"
                    className="input min-w-0 flex-1 uppercase"
                  />
                  <button
                    type="button"
                    onClick={() => void handleEnterRoleCode()}
                    disabled={
                      roleCodeBusy || !roleCodeRole || !roleCode.trim()
                    }
                    className="btn-secondary btn-sm shrink-0"
                  >
                    {roleCodeBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : null}
                    Use code
                  </button>
                </div>
                <p className="mt-1 text-xs text-ink-400">
                  Codes are case-insensitive — your school gives you the code.
                </p>
                {roleCodeMessage && (
                  <p
                    role={roleCodeMessage.ok ? undefined : "alert"}
                    className={joinMessageClassName(roleCodeMessage.ok)}
                  >
                    {roleCodeMessage.message}
                  </p>
                )}
              </div>
            </div>
            {/* AI health (Dec 5, per-section AIs): the desktop "You"
                dropdown no longer exists (Job B's nav restructure),
                so the health view lives here in the signed-in
                account panel, collapsed by default — the 48-row
                table would dominate the max-w-md modal. */}
            <details
              id="account-ai-health"
              ref={aiHealthRef}
              className="rounded-xl border border-ink-200 p-3"
            >
              <summary className="cursor-pointer text-sm font-bold">
                AI services health
              </summary>
              <div className="mt-2">
                <AiHealthStatus />
              </div>
            </details>
            {/* Age & grade level (Batch 4, B8): editable here any time.
                School Plan accounts may also have it auto-detected from
                the school's grade range — a manual choice here wins. */}
            <div id="account-grade" ref={gradeBlockRef}>
              <label className="text-sm font-bold" htmlFor="auth-age-tier">
                Your grade level
              </label>
              <select
                id="auth-age-tier"
                value={ageTier}
                onChange={(e) => setAgeTier(e.target.value as AgeTierId)}
                className="input mt-1"
              >
                {AGE_TIERS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label} — Grades {t.grades} ({t.ages})
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-ink-400">
                This changes how StudySMART explains things, the examples
                it uses, and how strict its content checks are.
              </p>
              <button
                type="button"
                onClick={handleSaveAgeTier}
                disabled={tierSaving || ageTier === ageTierById(profile?.age_tier).id}
                className="btn-secondary btn-sm mt-2"
              >
                {tierSaving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                Save grade level
              </button>
              {tierMessage && (
                <p className="feedback-neutral mt-2">{tierMessage}</p>
              )}
            </div>
            {/* Send to StudySMART bookmarklet (Wave 15 Job 4): the same
                draggable pill as the Study Hub, here in Profile
                Settings so it can be set up without scrolling the Hub. */}
            <div id="account-bookmarklet">
              <BookmarkletPanel />
            </div>
            {/* Wave 45: universal Redeem box in Profile Settings
                (family / Scholar / school codes). */}
            <div id="account-redeem"><RedeemCodeBox compact /></div>
            {/* Wave 45 Part 5 — student Share-a-Code (family children
                only; renders nothing for anyone else). */}
            <ShareACodeButton userId={user?.id ?? null} />
            {/* Leave a Review (Wave 38 Job B): a subtle manual link
                in Profile Settings, always available — the
                automatic milestone popup asks only once, ever. */}
            <p className="text-sm text-ink-500">
              Enjoying StudySMART?{" "}
              <button
                type="button"
                onClick={() => setLeaveReviewOpen(true)}
                className="font-semibold text-ink-600 underline decoration-amber-400 decoration-2 underline-offset-4 transition hover:text-ink-900"
              >
                Leave a Review
              </button>
            </p>
            {/* Wave 98 — Help Center entry from Settings. */}
            <p className="text-sm text-ink-500">
              Need help with something?{" "}
              <a
                href="/help-center"
                className="font-semibold text-ink-600 underline decoration-brand-400 decoration-2 underline-offset-4 transition hover:text-ink-900"
              >
                Open the Help Center
              </a>
            </p>
            <LeaveReviewModal
              open={leaveReviewOpen}
              onClose={() => setLeaveReviewOpen(false)}
              userId={user?.id ?? null}
            />
            <button
              type="button"
              onClick={handleSignOut}
              disabled={busy}
              className="btn-secondary"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="h-4 w-4" />
              )}
              Sign out
            </button>
          </div>
        )}

        {configured && !user && (
          <div className="mt-4 space-y-3">
            <div className="flex gap-1.5 rounded-xl bg-ink-100/70 p-1">
              {(["signin", "signup"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMode(m);
                    setMessage(null);
                    setOAuthMessage(null);
                  }}
                  className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold transition ${
                    mode === m
                      ? "bg-white text-brand-700 shadow-soft"
                      : "text-ink-500"
                  }`}
                >
                  {m === "signin" ? "Sign in" : "Sign up"}
                </button>
              ))}
            </div>
            {/* OAuth sign-in (Wave 8, prominent Google Wave 15 Job 1):
                Google / Apple / Microsoft via Supabase Auth, above
                the email/password form in both modes. Google is the
                prominent official-style button at the TOP — white,
                with the Google "G" — because it is the sign-in most
                students already have; Apple / Microsoft stay as
                smaller secondary buttons below it. A provider whose
                flag is off renders visibly disabled with "not
                connected yet" — it never pretends to sign in. Email
                sign-in below always works. */}
            <div className="space-y-2">
              {(() => {
                const google = OAUTH_PROVIDERS.find((p) => p.id === "google");
                const googleEnabled = google
                  ? isOAuthProviderEnabled("google")
                  : false;
                return (
                  <button
                    type="button"
                    onClick={() => void handleOAuthSignIn("google")}
                    disabled={!googleEnabled || busy || oauthBusy !== null}
                    className="flex w-full items-center justify-center gap-3 rounded-xl border border-ink-300 bg-white px-4 py-2.5 text-sm font-semibold text-ink-800 shadow-soft transition hover:bg-ink-50 disabled:opacity-60"
                  >
                    {oauthBusy === "google" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <GoogleMark />
                    )}
                    {googleEnabled
                      ? "Continue with Google"
                      : "Continue with Google — not connected yet"}
                  </button>
                );
              })()}
              {OAUTH_PROVIDERS.filter((p) => p.id !== "google").map((p) => {
                const enabled = isOAuthProviderEnabled(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => void handleOAuthSignIn(p.id)}
                    disabled={!enabled || busy || oauthBusy !== null}
                    className="btn-secondary w-full justify-center"
                  >
                    {oauthBusy === p.id && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    {enabled ? p.label : `${p.label} — not connected yet`}
                  </button>
                );
              })}
              {!isOAuthProviderEnabled("google") && (
                <p className="text-xs leading-relaxed text-ink-400">
                  Google sign-in needs to be connected in Supabase first —
                  ask a parent or admin to set it up. Email sign-in works
                  now.
                </p>
              )}
              {OAUTH_PROVIDERS.some(
                (p) => p.id !== "google" && !isOAuthProviderEnabled(p.id)
              ) && (
                <p className="text-xs leading-relaxed text-ink-400">
                  Apple / Microsoft sign-in needs to be connected in
                  Supabase first — ask a parent or admin to set it up.
                </p>
              )}
              {oauthMessage && (
                <p className="feedback-neutral">{oauthMessage}</p>
              )}
            </div>
            <div className="flex items-center gap-3 text-xs font-semibold text-ink-400">
              <span className="h-px flex-1 bg-ink-100" />
              or use email
              <span className="h-px flex-1 bg-ink-100" />
            </div>
            {mode === "signup" && (
              <>
                {/* Wave 12 Fix 4: role preselected by a /?role=
                    trial deep link — shown so the visitor sees
                    their role is set. Display only; the account
                    itself is created the same way, and the wizard
                    jumps to this role's code step after sign-up. */}
                {initialRole && (
                  <p className="rounded-xl border border-ink-100 bg-ink-100/50 px-3 py-2 text-sm leading-relaxed">
                    {verifiedTrialCode?.role === initialRole ? (
                      <>
                        You&apos;re signing up as a{" "}
                        <strong>{roleCodeLabel(initialRole)}</strong> — your
                        school code
                        {verifiedTrialCode.schoolName
                          ? ` for ${verifiedTrialCode.schoolName}`
                          : ""}{" "}
                        is already checked, so setup finishes right after
                        you create your account.
                      </>
                    ) : (
                      <>
                        You&apos;re signing up as a{" "}
                        <strong>{roleCodeLabel(initialRole)}</strong> — after
                        creating your account, you&apos;ll enter the school
                        code your school was emailed for that role.
                      </>
                    )}
                  </p>
                )}
                <div>
                  <label className="text-sm font-bold" htmlFor="auth-username">
                    Username
                  </label>
                  <input
                    id="auth-username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="your_username"
                    className="input mt-1"
                  />
                  <p className="mt-1 text-xs text-ink-400">
                    3–20 letters, numbers, or underscores. This is how friends
                    find you — it is public.
                  </p>
                </div>
                <div>
                  <label
                    className="text-sm font-bold"
                    htmlFor="auth-display-name"
                  >
                    Display name (optional)
                  </label>
                  <input
                    id="auth-display-name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Defaults to your username"
                    className="input mt-1"
                  />
                </div>
                <div>
                  <label className="text-sm font-bold" htmlFor="auth-age-tier-signup">
                    Your grade level
                  </label>
                  <select
                    id="auth-age-tier-signup"
                    value={ageTier}
                    onChange={(e) => setAgeTier(e.target.value as AgeTierId)}
                    className="input mt-1"
                  >
                    {AGE_TIERS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label} — Grades {t.grades} ({t.ages})
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-ink-400">
                    StudySMART explains things, picks examples, and checks
                    content for your level. You can change this any time in
                    your account.
                  </p>
                </div>
              </>
            )}
            <div>
              <label className="text-sm font-bold" htmlFor="auth-email">
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="input mt-1"
              />
              <p className="mt-1 text-xs text-ink-400">
                Only used to sign you in. It is never shown to anyone.
              </p>
            </div>
            <div>
              <label className="text-sm font-bold" htmlFor="auth-password">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="input mt-1"
              />
            </div>
            {message && <p className="feedback-neutral">{message}</p>}
            <button
              type="button"
              onClick={handleSubmit}
              disabled={busy}
              className="btn-primary w-full justify-center"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {mode === "signin" ? "Sign in" : "Create account"}
            </button>
            {/* Same privacy promise as the welcome popup — shown only
                on sign-up, at the moment the account is created. */}
            {mode === "signup" && (
              <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-ink-500">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                {PRIVACY_REASSURANCE}
              </p>
            )}
            {/* Code box (Wave 38 Job C, both modes since Wave 43
                Job H): scan/type a class, school, teacher, or
                Scholar code before sign-in; it is saved pending
                and binds automatically once signed in. Below the
                form, never inside it — an account is always free,
                with or without a code. */}
            <div className="rounded-xl border border-brand-100 bg-brand-50/50 p-3">
                <label
                  className="block text-sm font-bold"
                  htmlFor="auth-signup-code"
                >
                  Have a Class, School, Teacher, or Scholar Code?
                </label>
                <div className="mt-1 flex gap-2">
                  <input
                    id="auth-signup-code"
                    value={signupCodeInput}
                    onChange={(e) => {
                      setSignupCodeInput(e.target.value);
                      if (!e.target.value.trim()) clearAllSavedCodes();
                    }}
                    placeholder="ALGEBRA-P2, MENLO-TEACHER-4821 or SCHOLAR-ABCD-1234"
                    autoCapitalize="characters"
                    autoComplete="off"
                    className="input min-w-0 flex-1 uppercase"
                  />
                  <button
                    type="button"
                    onClick={() => setQrScannerOpen(true)}
                    className="btn-secondary btn-sm shrink-0"
                  >
                    Scan QR Code
                  </button>
                </div>
                <p className="mt-1 text-xs text-ink-400">
                  Optional. Scan or type your code before you sign in —
                  it is saved on this device and applied automatically
                  as soon as you are signed in: a class code joins your
                  class, a school code sets your role, a Scholar code
                  switches on Scholar. No code? Leave it blank.
                </p>
                <button
                  type="button"
                  onClick={() => savePendingFromCodeText(signupCodeInput)}
                  disabled={!signupCodeInput.trim()}
                  className="btn-secondary btn-sm mt-2"
                >
                  Save code for sign-in
                </button>
                {(signupCodeInput.trim() || savedClassCode) && (
                  <button
                    type="button"
                    onClick={clearAllSavedCodes}
                    className="btn-secondary btn-sm ml-2 mt-2"
                  >
                    Remove saved code
                  </button>
                )}
              {signupCodeMessage && (
                <p className={joinMessageClassName(signupCodeMessage.ok)}>
                  {signupCodeMessage.message}
                </p>
              )}
            </div>
            {mode === "signup" && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-bold text-emerald-900">
                  <input
                    type="checkbox"
                    checked={isParentSignup}
                    onChange={(e) => setIsParentSignup(e.target.checked)}
                    className="h-5 w-5 accent-emerald-600"
                  />
                  I am a Parent
                </label>
                {isParentSignup && (
                  <>
                    <label
                      className="mt-1 block text-sm font-bold"
                      htmlFor="auth-parent-code"
                    >
                      Your parent code
                    </label>
                    <input
                      id="auth-parent-code"
                      value={parentCodeInput}
                      onChange={(e) => setParentCodeInput(e.target.value)}
                      placeholder="FAM-PAR-XXXX"
                      autoCapitalize="characters"
                      autoComplete="off"
                      className="input mt-1 uppercase"
                    />
                    <p className="mt-1 text-xs text-ink-500">
                      From your family plan. Create your account above and we
                      will check the code and take you straight to the Parent
                      Portal — your child&apos;s activity, permissions and
                      family codes live there.
                    </p>
                    {parentCodeMessage && (
                      <p className="mt-2 text-sm font-semibold text-rose-700">
                        {parentCodeMessage}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
            {mode === "signup" && (
              <div className="rounded-xl border border-ink-100 bg-ink-100/50 p-3">
                <p className="text-sm font-bold">
                  Not part of a school but still want the premium
                  features? Upgrade to Scholar
                </p>
                <p className="mt-1 text-xs leading-relaxed text-ink-500">
                  Scholar is ${SCHOLAR_PRICE_MONTHLY}/month — unlimited
                  study guides, homework help, and Battle Arena games.{" "}
                  <a
                    href="/scholar"
                    className="font-semibold text-brand-600 hover:underline"
                  >
                    See everything Scholar includes →
                  </a>
                </p>
                <label
                  className="mt-2 block text-sm font-bold"
                  htmlFor="auth-scholar-code-signup"
                >
                  Have a Scholar access code?
                </label>
                <div className="mt-1 flex gap-2">
                  <input
                    id="auth-scholar-code-signup"
                    value={scholarCode}
                    onChange={(e) => setScholarCode(e.target.value)}
                    placeholder="SCHOLAR-XXXX-XXXX"
                    autoCapitalize="characters"
                    autoComplete="off"
                    className="input min-w-0 flex-1 uppercase"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!isScholarCodeFormat(scholarCode)) {
                        setScholarCodeMessage({
                          ok: false,
                          message:
                            "That doesn't look like a Scholar code — codes look like SCHOLAR-ABCD-1234.",
                        });
                        return;
                      }
                      if (savePendingScholarCode(scholarStorage(), scholarCode)) {
                        setScholarCodeMessage({
                          ok: true,
                          message:
                            "Saved — it will be checked before your account is created, and Scholar switches on as soon as you're signed in.",
                        });
                      } else {
                        setScholarCodeMessage({
                          ok: false,
                          message:
                            "That code couldn't be saved on this device — create your account first, then enter it in Your Account.",
                        });
                      }
                    }}
                    disabled={!scholarCode.trim()}
                    className="btn-secondary btn-sm shrink-0"
                  >
                    Save code
                  </button>
                </div>
                <p className="mt-1 text-xs text-ink-400">
                  One code upgrades one account to Scholar. No code?
                  No problem — your account starts on the Free plan.
                </p>
                {scholarCodeMessage && (
                  <p className={joinMessageClassName(scholarCodeMessage.ok)}>
                    {scholarCodeMessage.message}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Style picker lives in Account too — it is per-device, and it
            syncs to the account when signed in. */}
        {qrScannerOpen && (
          <QrCodeScanner
            onResult={(code) => {
              setQrScannerOpen(false);
              savePendingFromCodeText(code);
            }}
            onClose={() => setQrScannerOpen(false)}
          />
        )}
        <div className="mt-5 border-t border-ink-100 pt-4">
          <ThemePicker
            variant="panel"
            style={style}
            onStyleChange={onStyleChange}
            userId={user?.id ?? null}
          />
        </div>
      </div>
    </div>
  );
}
