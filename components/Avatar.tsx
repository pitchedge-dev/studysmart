"use client";

import { initialsFor } from "@/lib/friends";
import { resolveAvatarChoice } from "@/lib/avatar";
import PetPortrait from "@/components/PetPortrait";

/**
 * One shared avatar render, used everywhere a face shows: Friends,
 * group chats, Battle Arena, send-to-friend chips, and the account
 * modal. A valid stored choice is the user's PET (Wave 89): it
 * renders a snapshot of the real 3D habitat model — the same pet
 * as the egg, the habitat and the logo. Anything else
 * (no choice yet, or a value that predates the allowlist) falls back
 * to the display-name initials in the same circle, so existing users
 * keep seeing exactly what they saw before until they pick one.
 */

export default function Avatar({
  displayName,
  avatarChoice,
  photoUrl,
  size = 36,
}: {
  displayName: string | null | undefined;
  /** Stored profiles.avatar_choice value (or null/undefined). */
  avatarChoice?: string | null;
  /** Google profile photo URL (profiles.avatar_url, Wave 15 Job 1).
   *  Shown only when no built-in avatar_choice is picked — a picked
   *  character always wins over the photo. */
  photoUrl?: string | null;
  /** Diameter in px. */
  size?: number;
}) {
  const choice = resolveAvatarChoice(avatarChoice);
  if (!choice && photoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={photoUrl}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="block shrink-0 rounded-full object-cover"
      />
    );
  }
  if (!choice) {
    return (
      <span
        aria-hidden
        style={{
          width: size,
          height: size,
          fontSize: Math.max(10, Math.round(size * 0.36)),
        }}
        className="flex shrink-0 items-center justify-center rounded-full bg-brand-100 font-extrabold text-brand-700"
      >
        {initialsFor(displayName)}
      </span>
    );
  }
  return <PetPortrait speciesId={choice.id} size={size} label={choice.label} />;
}
