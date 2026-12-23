/**
 * Custom avatars — built-in choices only, no photo upload.
 *
 * Twenty-five stylised faces, each a stable string id rendered as an
 * inline SVG by components/Avatar.tsx. Nothing here needs the network
 * and nothing here touches the database: the choice is stored on
 * profiles.avatar_choice (migration 0034) and the app layer only ever
 * stores one of these ids (or null = no choice, initials fallback).
 * Anything else — a typo, a different case, whitespace, an arbitrary
 * string — is rejected by isValidAvatarChoice before any write.
 */

export type AvatarEarStyle = "pointy" | "round" | "floppy" | "none";
export type AvatarExtra =
  | "mane"
  | "stripes"
  | "horn"
  | "antenna"
  | "mask"
  | "none";
export type AvatarMouth = "smile" | "grill" | "none";

export type AvatarChoice = {
  /** Stable id — the value stored in profiles.avatar_choice. */
  id: string;
  /** Plain-language label, shown in the picker. */
  label: string;
  /** Circle behind the face. */
  bg: string;
  /** Face fill. */
  face: string;
  /** Ear fill (also the lion's mane fill). */
  earColor: string;
  ears: AvatarEarStyle;
  /** Lighter patch around the nose/mouth, or null for none. */
  muzzle: string | null;
  extra: AvatarExtra;
  /** Nose fill, or null for no nose. */
  nose: string | null;
  /** Beak instead of a round nose (penguin). */
  beak?: boolean;
  /** Big oval eyes (alien, frog). */
  bigEyes?: boolean;
  mouth?: AvatarMouth;
};

export const AVATAR_CHOICES: readonly AvatarChoice[] = [
  {
    id: "fox",
    label: "Fox",
    bg: "#FFEDD5",
    face: "#EA580C",
    earColor: "#7C2D12",
    ears: "pointy",
    muzzle: "#FFF7ED",
    extra: "none",
    nose: "#7C2D12",
  },
  {
    id: "panda",
    label: "Panda",
    bg: "#E5E7EB",
    face: "#FFFFFF",
    earColor: "#111827",
    ears: "round",
    muzzle: null,
    extra: "mask",
    nose: "#111827",
  },
  {
    id: "robot",
    label: "Robot",
    bg: "#DBEAFE",
    face: "#94A3B8",
    earColor: "#475569",
    ears: "none",
    muzzle: null,
    extra: "antenna",
    nose: null,
    mouth: "grill",
  },
  {
    id: "cat",
    label: "Cat",
    bg: "#FCE7F3",
    face: "#F59E0B",
    earColor: "#B45309",
    ears: "pointy",
    muzzle: "#FFFBEB",
    extra: "none",
    nose: "#DB2777",
  },
  {
    id: "dog",
    label: "Dog",
    bg: "#FED7AA",
    face: "#B45309",
    earColor: "#78350F",
    ears: "floppy",
    muzzle: "#FEF3C7",
    extra: "none",
    nose: "#292524",
  },
  {
    id: "penguin",
    label: "Penguin",
    bg: "#BFDBFE",
    face: "#1E293B",
    earColor: "#1E293B",
    ears: "none",
    muzzle: "#F8FAFC",
    extra: "none",
    nose: "#F59E0B",
    beak: true,
    mouth: "none",
  },
  {
    id: "frog",
    label: "Frog",
    bg: "#BBF7D0",
    face: "#22C55E",
    earColor: "#16A34A",
    ears: "round",
    muzzle: null,
    extra: "none",
    nose: null,
    bigEyes: true,
    mouth: "smile",
  },
  {
    id: "lion",
    label: "Lion",
    bg: "#FEF3C7",
    face: "#F59E0B",
    earColor: "#B45309",
    ears: "round",
    muzzle: "#FEF3C7",
    extra: "mane",
    nose: "#92400E",
  },
  {
    id: "owl",
    label: "Owl",
    bg: "#DDD6FE",
    face: "#A16207",
    earColor: "#713F12",
    ears: "pointy",
    muzzle: "#FEF3C7",
    extra: "none",
    nose: "#F59E0B",
  },
  {
    id: "koala",
    label: "Koala",
    bg: "#E0E7FF",
    face: "#9CA3AF",
    earColor: "#6B7280",
    ears: "round",
    muzzle: "#E5E7EB",
    extra: "none",
    nose: "#1F2937",
  },
  {
    id: "tiger",
    label: "Tiger",
    bg: "#FFE4E6",
    face: "#F97316",
    earColor: "#C2410C",
    ears: "round",
    muzzle: "#FFF7ED",
    extra: "stripes",
    nose: "#7C2D12",
  },
  {
    id: "monkey",
    label: "Monkey",
    bg: "#FDE68A",
    face: "#92400E",
    earColor: "#451A03",
    ears: "round",
    muzzle: "#E7C39A",
    extra: "none",
    nose: "#451A03",
  },
  {
    id: "alien",
    label: "Alien",
    bg: "#D9F99D",
    face: "#84CC16",
    earColor: "#4D7C0F",
    ears: "none",
    muzzle: null,
    extra: "antenna",
    nose: null,
    bigEyes: true,
    mouth: "smile",
  },
  {
    id: "unicorn",
    label: "Unicorn",
    bg: "#F5D0FE",
    face: "#FFFFFF",
    earColor: "#DB2777",
    ears: "pointy",
    muzzle: "#FDF2F8",
    extra: "horn",
    nose: "#DB2777",
  },

  { id: "bear", label: "Bear", bg: "#FEF3C7", face: "#92400E", earColor: "#451A03", ears: "round", muzzle: "#FDE68A", extra: "none", nose: "#451A03" },
  { id: "rabbit", label: "Rabbit", bg: "#FCE7F3", face: "#F9A8D4", earColor: "#EC4899", ears: "pointy", muzzle: "#FFF1F2", extra: "none", nose: "#DB2777" },
  { id: "turtle", label: "Turtle", bg: "#DCFCE7", face: "#4ADE80", earColor: "#166534", ears: "none", muzzle: "#BBF7D0", extra: "none", nose: "#166534" },
  { id: "elephant", label: "Elephant", bg: "#E0E7FF", face: "#94A3B8", earColor: "#64748B", ears: "floppy", muzzle: "#CBD5E1", extra: "none", nose: "#475569" },
  { id: "giraffe", label: "Giraffe", bg: "#FEF9C3", face: "#FACC15", earColor: "#A16207", ears: "round", muzzle: "#FEF08A", extra: "none", nose: "#854D0E" },
  { id: "zebra", label: "Zebra", bg: "#F3F4F6", face: "#F9FAFB", earColor: "#111827", ears: "pointy", muzzle: "#E5E7EB", extra: "stripes", nose: "#111827" },
  { id: "hippo", label: "Hippo", bg: "#EDE9FE", face: "#A78BFA", earColor: "#6D28D9", ears: "round", muzzle: "#DDD6FE", extra: "none", nose: "#5B21B6" },
  { id: "deer", label: "Deer", bg: "#FFEDD5", face: "#D97706", earColor: "#92400E", ears: "pointy", muzzle: "#FEF3C7", extra: "none", nose: "#78350F" },
  { id: "raccoon", label: "Raccoon", bg: "#E5E7EB", face: "#9CA3AF", earColor: "#374151", ears: "pointy", muzzle: "#F3F4F6", extra: "mask", nose: "#111827" },
  { id: "sheep", label: "Sheep", bg: "#F0FDF4", face: "#FDE68A", earColor: "#F9FAFB", ears: "floppy", muzzle: "#FFFBEB", extra: "mane", nose: "#92400E" },
  { id: "hamster", label: "Hamster", bg: "#FFF7ED", face: "#FDBA74", earColor: "#EA580C", ears: "round", muzzle: "#FFEDD5", extra: "none", nose: "#C2410C" },
];

/** The shipped ids, in picker order. */
export const AVATAR_IDS: readonly string[] = AVATAR_CHOICES.map((c) => c.id);

/** Exact-match allowlist check. Ids are lowercase with no spaces, so
 *  "Fox", "FOX", " fox" and "fox " are all rejected — only the exact
 *  shipped id is ever stored. */
export function isValidAvatarChoice(value: unknown): value is string {
  return typeof value === "string" && (AVATAR_IDS as readonly string[]).includes(value);
}

/** The choice for an id, or null when the value is not a shipped id. */
export function avatarChoiceById(id: unknown): AvatarChoice | null {
  if (!isValidAvatarChoice(id)) return null;
  return AVATAR_CHOICES.find((c) => c.id === id) ?? null;
}

/**
 * Resolve a stored value to a choice to render. Returns null for
 * anything missing or invalid — null, undefined, an arbitrary string
 * — and the caller falls back to display-name initials. That is the
 * render fallback: no valid choice, no avatar.
 */
export function resolveAvatarChoice(value: unknown): AvatarChoice | null {
  return avatarChoiceById(value);
}