"use client";

import { useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import {
  REVIEW_MILESTONE_EVENT,
  fetchMyReviewState,
  isReviewMilestone,
  localReviewStorage,
  mergeReviewPromptState,
  readReviewPromptState,
  recordReviewPromptState,
  shouldShowReviewPrompt,
  writeReviewPromptState,
  type ReviewMilestone,
} from "@/lib/reviews";
import LeaveReviewModal from "./LeaveReviewModal";
import { claimAutoPopup, notePopupClosed } from "@/lib/popupCoordinator";

/**
 * ReviewPromptHost (Wave 38 Job B) — listens for milestone moments
 * (lib/reviews.ts announceReviewMilestone: Graded Final Test
 * submitted, 60-Second Brain Dump saved, Music Studio 85+/100,
 * teacher's first Study Kit / Study Mode session) and opens the
 * Leave a Review popup ONCE per account, ever.
 *
 * The guards, in order:
 *   - signed out → never (reviews need a verified account);
 *   - already reviewed / already shown / "Don't ask again" in
 *     EITHER the per-account localStorage state OR the server row
 *     → never again, on any device;
 *   - a short delay after the milestone so the results screen is
 *     seen first, then a re-check of every gate at fire time;
 *   - another dialog already open, or the tab hidden → stand down
 *     WITHOUT stamping, so the one show is never burned unseen;
 *   - the stamp (local + server) is written the moment the popup
 *     actually opens, never when it is merely scheduled.
 *
 * Milestones are only announced after an activity finishes, so
 * this can never interrupt active studying or a test.
 */

const PROMPT_DELAY_MS = 2500;

export default function ReviewPromptHost() {
  const [openMilestone, setOpenMilestone] = useState<ReviewMilestone | null>(
    null
  );
  const [userId, setUserId] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const openRef = useRef(false);
  openRef.current = openMilestone !== null;

  useEffect(() => {
    const onMilestone = (event: Event) => {
      const milestone = (event as CustomEvent<{ milestone?: unknown }>).detail
        ?.milestone;
      if (!isReviewMilestone(milestone) || openRef.current) return;
      if (timerRef.current !== null) return; // one pending prompt at a time

      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        void (async () => {
          // Never over another dialog, never into a hidden tab —
          // and never stamp a show nobody saw.
          if (document.visibilityState === "hidden") return;
          if (document.querySelector('[role="dialog"]')) return;

          const sb = getSupabase();
          const session = sb
            ? (await sb.auth.getSession()).data.session
            : null;
          const accountId = session?.user?.id ?? null;
          if (!accountId) return;

          const storage = localReviewStorage();
          const local = readReviewPromptState(storage, accountId);
          // Fast local silence check before any network read.
          if (
            !shouldShowReviewPrompt({
              signedIn: true,
              milestone,
              state: local,
            })
          ) {
            return;
          }
          const server = await fetchMyReviewState();
          const merged = mergeReviewPromptState(local, {
            ...server.promptState,
            reviewed: server.promptState.reviewed || server.hasReviewed,
          });
          // Persist the merged truth locally so the next milestone
          // is silenced instantly, even offline.
          writeReviewPromptState(storage, accountId, merged);
          if (
            !shouldShowReviewPrompt({
              signedIn: server.signedIn,
              milestone,
              state: merged,
            })
          ) {
            return;
          }
          if (openRef.current) return;
          if (document.querySelector('[role="dialog"]')) return;
          // Wave 96: review popup goes through pacing too. Denied
          // (spacing/grace) = retry later WITHOUT stamping.
          const claim = claimAutoPopup("review");
          if (!claim.granted) {
            if (timerRef.current === null) {
              timerRef.current = window.setTimeout(() => {
                timerRef.current = null;
                window.dispatchEvent(new CustomEvent(REVIEW_MILESTONE_EVENT, { detail: { milestone } }));
              }, Math.min(Math.max(claim.retryAfterMs, 15_000), 300_000));
            }
            return;
          }

          // Stamp on show: this is the account's one automatic ask.
          writeReviewPromptState(storage, accountId, {
            ...merged,
            shownAt: new Date().toISOString(),
          });
          recordReviewPromptState({ shown: true, milestone });
          setUserId(accountId);
          setOpenMilestone(milestone);
        })();
      }, PROMPT_DELAY_MS);
    };

    window.addEventListener(REVIEW_MILESTONE_EVENT, onMilestone);
    return () => {
      window.removeEventListener(REVIEW_MILESTONE_EVENT, onMilestone);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <LeaveReviewModal
      open={openMilestone !== null}
      onClose={() => { notePopupClosed("review"); setOpenMilestone(null); }}
      milestone={openMilestone}
      showDontAskAgain
      userId={userId}
      onDontAskAgain={() => {
        const storage = localReviewStorage();
        writeReviewPromptState(storage, userId, {
          ...readReviewPromptState(storage, userId),
          dontAskAgain: true,
        });
        recordReviewPromptState({
          dontAskAgain: true,
          milestone: openMilestone,
        });
      }}
    />
  );
}
