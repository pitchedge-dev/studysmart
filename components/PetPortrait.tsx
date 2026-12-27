"use client";

import { useEffect, useState } from "react";
import { avatarChoiceById } from "@/lib/avatar";
import { cachedPetPortrait, petPortrait } from "@/lib/petPortrait";

/**
 * The pet's portrait: a snapshot of its real 3D model (Wave 89),
 * on a soft sky disc. Used by the chooser, header/logo, profile,
 * Arena, Friends — everywhere the pet shows. While the snapshot
 * renders (first time only, then cached) a plain sky disc shows;
 * never a cartoon face.
 */
export default function PetPortrait({
  speciesId,
  size = 52,
  label,
}: {
  speciesId: string;
  size?: number;
  label?: string;
}) {
  const [url, setUrl] = useState<string | null>(() =>
    cachedPetPortrait(speciesId)
  );
  useEffect(() => {
    let alive = true;
    setUrl(cachedPetPortrait(speciesId));
    void petPortrait(speciesId).then((u) => {
      if (alive && u) setUrl(u);
    });
    return () => {
      alive = false;
    };
  }, [speciesId]);

  const choice = avatarChoiceById(speciesId);
  const name = label ?? choice?.label ?? "Pet";
  return (
    <span
      role="img"
      aria-label={`${name} — your 3D pet`}
      className="relative block shrink-0 overflow-hidden rounded-full ring-1 ring-black/5"
      style={{
        width: size,
        height: size,
        background:
          "radial-gradient(circle at 50% 30%, #e8f7ff 0%, #bfeaff 55%, #7ed6ff 100%)",
      }}
    >
      {url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt=""
          width={size}
          height={size}
          draggable={false}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
    </span>
  );
}
