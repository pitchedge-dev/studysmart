"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import PersonalizationQuiz from "./PersonalizationQuiz";
import {
  PERSONALIZATION_OPEN_EVENT,
  shouldOfferPersonalization,
  type Personalization,
} from "@/lib/personalization";
import {
  loadPersonalizationFromAccount,
  loadPersonalizationLocal,
  newestPersonalization,
  personalizationDismissals,
  recordPersonalizationDismissal,
  savePersonalization,
} from "@/lib/personalizationStore";
import {
  claimAutoPopup,
  notePopupClosed,
  registerPopupIntent,
} from "@/lib/popupCoordinator";

/**
 * Wave 66 — mounts the personalization quiz exactly once in the
 * page and decides when it may appear:
 * - new accounts: right after signup, once the welcome
 *   walkthrough (and any other popup) has closed;
 * - current accounts who never did it: offered the same way
 *   (Aarav: popups apply to current customers too), capped at
 *   2 dismissals, then never auto-offered again;
 * - redo/change: account quick links dispatch
 *   PERSONALIZATION_OPEN_EVENT.
 * One popup at a time: the page passes `blocked` while welcome /
 * auth / feedback / onboarding wizard / a test result is up, and
 * the host additionally refuses to open over any other modal
 * already in the DOM (e.g. the Wave 60 newsletter popup).
 */
export default function PersonalizationHost({ userId, blocked, onPersonalization }: {
  userId: string | null;
  blocked: boolean;
  onPersonalization: (p: Personalization | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [answers, setAnswers] = useState<Personalization | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null | undefined>(undefined);
  const offeredThisSession = useRef(false);
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;

  // Load local answers instantly, then the account copy (newest wins).
  useEffect(() => {
    let cancelled = false;
    const local = loadPersonalizationLocal();
    setAnswers(local);
    onPersonalization(local);
    loadPersonalizationFromAccount(userId).then((account) => {
      if (cancelled) return;
      const newest = newestPersonalization(local, account);
      setAnswers(newest);
      onPersonalization(newest);
      setLoadedFor(userId);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Auto-offer: signed in, no answers, dismissals left, nothing
  // else open. Re-checks on a short timer so it lands right
  // after the welcome walkthrough closes, never on top of it.
  useEffect(() => {
    if (loadedFor === undefined || loadedFor !== userId) return;
    if (open || offeredThisSession.current) return;
    const timer = window.setInterval(() => {
      if (offeredThisSession.current) return;
      const otherModal = document.querySelector('[aria-modal="true"]');
      if (shouldOfferPersonalization({
        signedIn: userId !== null,
        hasAnswers: answers !== null,
        dismissals: personalizationDismissals(userId),
        blocked: blockedRef.current || otherModal !== null,
      })) {
        // Wave 72: coordinator slot first (5-min spacing, signup
        // grace — a brand-new account is not ambushed by the
        // quiz seconds after signup). Denied = retry next tick.
        registerPopupIntent("personalization-quiz");
        if (!claimAutoPopup("personalization-quiz").granted) return;
        offeredThisSession.current = true;
        setOpen(true);
      }
    }, 900);
    return () => window.clearInterval(timer);
  }, [loadedFor, userId, answers, open ]);

  // Redo from account quick links — user-invoked, always allowed
  // (records its slot so auto popups space after it).
  useEffect(() => {
    const onOpen = () => {
      claimAutoPopup("personalization-quiz", { userInvoked: true });
      setOpen(true);
    };
    window.addEventListener(PERSONALIZATION_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(PERSONALIZATION_OPEN_EVENT, onOpen);
  }, []);

  const handleDone = useCallback((p: Personalization) => {
    setAnswers(p);
    onPersonalization(p);
    setOpen(false);
    notePopupClosed("personalization-quiz");
    void savePersonalization(userId, p);
  }, [userId, onPersonalization ]);

  const handleDismiss = useCallback(() => {
    setOpen(false);
    notePopupClosed("personalization-quiz");
    // Only count dismissals of the auto-offer, not closing a redo.
    if (!answers) recordPersonalizationDismissal(userId);
  }, [answers, userId ]);

  return (
    <PersonalizationQuiz
      open={open}
      initial={answers}
      onDone={handleDone}
      onDismiss={handleDismiss}
    />
  );
}
