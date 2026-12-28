/** Wave 115 — My Pet logo: a paw cradled in a house-roof arc with a
 *  heart pad. Distinct from generic paw icons; reads at 20px. */
export default function PetMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true" role="img">
      <path d="M7 21.5 24 7l17 14.5" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" opacity="0.55" />
      <ellipse cx="14.5" cy="23" rx="3.6" ry="4.6" transform="rotate(-18 14.5 23)" fill="currentColor" />
      <ellipse cx="33.5" cy="23" rx="3.6" ry="4.6" transform="rotate(18 33.5 23)" fill="currentColor" />
      <ellipse cx="20" cy="18.5" rx="3.4" ry="4.4" transform="rotate(-6 20 18.5)" fill="currentColor" />
      <ellipse cx="28" cy="18.5" rx="3.4" ry="4.4" transform="rotate(6 28 18.5)" fill="currentColor" />
      <path d="M24 40.5c-5.8 0-10-3.4-10-7.8 0-3 2.2-5.2 5-5.2 2 0 3.6 1 5 2.6 1.4-1.6 3-2.6 5-2.6 2.8 0 5 2.2 5 5.2 0 4.4-4.2 7.8-10 7.8Z" fill="currentColor" />
    </svg>
  );
}
