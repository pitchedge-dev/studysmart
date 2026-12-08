"use client";

import { initialsFor } from "@/lib/friends";
import {
  resolveAvatarChoice,
  type AvatarChoice,
} from "@/lib/avatar";

/**
 * One shared avatar render, used everywhere a face shows: Friends,
 * group chats, Battle Arena, send-to-friend chips, and the account
 * modal. A valid stored choice renders its inline SVG; anything else
 * (no choice yet, or a value that predates the allowlist) falls back
 * to the display-name initials in the same circle, so existing users
 * keep seeing exactly what they saw before until they pick one.
 */

function AvatarSvg({ choice, size }: { choice: AvatarChoice; size: number }) {
  const eyeFill = "#1F2937";
  const eyeY = 32;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={`${choice.label} avatar`}
      className="block shrink-0 rounded-full"
    >
      <circle cx="32" cy="32" r="32" fill={choice.bg} />
      {choice.extra === "mane" && (
        <circle cx="32" cy="34" r="24" fill={choice.earColor} />
      )}
      {choice.ears === "pointy" && (
        <>
          <polygon points="13,22 19,3 27,20" fill={choice.earColor} />
          <polygon points="37,20 45,3 51,22" fill={choice.earColor} />
        </>
      )}
      {choice.ears === "round" && (
        <>
          <circle cx="15" cy="17" r="7" fill={choice.earColor} />
          <circle cx="49" cy="17" r="7" fill={choice.earColor} />
          <circle cx="15" cy="17" r="3.5" fill={choice.face} />
          <circle cx="49" cy="17" r="3.5" fill={choice.face} />
        </>
      )}
      {choice.ears === "floppy" && (
        <>
          <ellipse
            cx="13"
            cy="34"
            rx="5"
            ry="11"
            fill={choice.earColor}
            transform="rotate(-15 13 34)"
          />
          <ellipse
            cx="51"
            cy="34"
            rx="5"
            ry="11"
            fill={choice.earColor}
            transform="rotate(15 51 34)"
          />
        </>
      )}
      {choice.extra === "antenna" && (
        <>
          <line x1="32" y1="17" x2="32" y2="6" stroke="#475569" strokeWidth="2.5" />
          <circle cx="32" cy="5" r="3" fill="#F59E0B" />
        </>
      )}
      {choice.extra === "horn" && (
        <polygon points="32,1 28,17 36,17" fill="#FBBF24" />
      )}
      <circle cx="32" cy="36" r="20" fill={choice.face} />
      {choice.extra === "stripes" && (
        <g stroke="#7C2D12" strokeWidth="2" strokeLinecap="round">
          <line x1="26" y1="20" x2="28" y2="26" />
          <line x1="32" y1="18" x2="32" y2="25" />
          <line x1="38" y1="20" x2="36" y2="26" />
        </g>
      )}
      {choice.extra === "mask" && (
        <>
          <ellipse cx="24" cy={eyeY} rx="5.5" ry="7" fill="#111827" transform="rotate(-15 24 32)" />
          <ellipse cx="40" cy={eyeY} rx="5.5" ry="7" fill="#111827" transform="rotate(15 40 32)" />
        </>
      )}
      {choice.muzzle && (
        <ellipse cx="32" cy="44" rx="10" ry="7" fill={choice.muzzle} />
      )}
      {choice.bigEyes ? (
        <>
          <ellipse cx="24" cy={eyeY} rx="4.5" ry="6.5" fill={choice.extra === "mask" ? "#FFFFFF" : eyeFill} />
          <ellipse cx="40" cy={eyeY} rx="4.5" ry="6.5" fill={choice.extra === "mask" ? "#FFFFFF" : eyeFill} />
        </>
      ) : (
        <>
          <circle cx="24" cy={eyeY} r="3" fill={choice.extra === "mask" ? "#FFFFFF" : eyeFill} />
          <circle cx="40" cy={eyeY} r="3" fill={choice.extra === "mask" ? "#FFFFFF" : eyeFill} />
        </>
      )}
      {choice.nose &&
        (choice.beak ? (
          <polygon points="28,42 36,42 32,47" fill={choice.nose} />
        ) : (
          <ellipse cx="32" cy="41" rx="3.5" ry="2.5" fill={choice.nose} />
        ))}
      {(choice.mouth ?? "smile") === "smile" && (
        <path
          d="M26,47 Q32,51 38,47"
          stroke={eyeFill}
          strokeWidth="2"
          strokeLinecap="round"
          fill="none"
        />
      )}
      {choice.mouth === "grill" && (
        <rect x="26" y="45" width="12" height="4" rx="2" fill="#475569" />
      )}
    </svg>
  );
}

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
  return <AvatarSvg choice={choice} size={size} />;
}
