/** @type {import('tailwindcss').Config} */
// Brand / accent / ink are CSS variables (see app/globals.css), set per
// site style (data-style on <html>) and per light/dark mode. Wiring the
// Tailwind scales to the variables makes every existing brand-*/accent-*/
// ink-* class follow the active style automatically.
const withAlpha = (name) => ({ opacityValue }) =>
  opacityValue === undefined
    ? `rgb(var(--${name}))`
    : `rgb(var(--${name}) / ${opacityValue})`;

const scale = (prefix, stops) =>
  Object.fromEntries(stops.map((s) => [s, withAlpha(`${prefix}-${s}`)]));

module.exports = {
  darkMode: "class",
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: scale("brand", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        accent: scale("accent", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        ink: scale("ink", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        // Wave 96: hardcoded brand-ish palettes follow the chosen
        // theme too (Aarav: colors must apply EVERYWHERE). Semantic
        // palettes (emerald/amber/rose/red = success/warn/error)
        // deliberately keep their meaning.
        indigo: scale("brand", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        violet: scale("brand", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        purple: scale("brand", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        fuchsia: scale("brand", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        pink: scale("brand", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        teal: scale("accent", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        cyan: scale("accent", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        sky: scale("accent", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        blue: scale("accent", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        slate: scale("ink", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        gray: scale("ink", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        zinc: scale("ink", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        stone: scale("ink", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        neutral: scale("ink", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
      },
      fontFamily: {
        display: ["Plus Jakarta Sans","Inter","sans-serif"], mono: ["JetBrains Mono","monospace"], sans: [
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
      },
      boxShadow: {
        // Wave 106: Material 3 elevation ladder, adapted — tone and
        // hairline borders do the separating, shadows stay soft and
        // only floating things (menus, dock, dialogs) lift.
        soft: "0 1px 2px rgba(23,21,43,0.04), 0 4px 16px -8px rgba(23,21,43,0.10)",
        lift: "0 2px 6px rgba(23,21,43,0.05), 0 12px 32px -16px rgba(23,21,43,0.16)",
        glow: "0 1px 2px rgba(23,21,43,0.06), 0 8px 20px -10px rgb(var(--brand-600) / 0.35)",
        card: "0 1px 2px rgba(23,21,43,0.04)",
      },
      borderRadius: {
        // Wave 106 shape scale (M3/Duolingo adapted): chips 8,
        // buttons/inputs 12, cards 16, large surfaces 20, dialogs 28.
        "4xl": "1.75rem",
      },
      keyframes: {
        "fade-up": {
          "0%": { opacity: "0", transform: "translateY(12px)" },
          "100%": { opacity: "1", transform: "none" },
        },
        pop: {
          "0%": { opacity: "0", transform: "scale(0.96)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        float: {
          "0%, 100%": { transform: "translateY(0)" },
          "50%": { transform: "translateY(-6px)" },
        },
        shimmer: {
          "0%": { backgroundPosition: "-200% 0" },
          "100%": { backgroundPosition: "200% 0" },
        },
        /* Bookmarklet drag guide (Wave 15 Job 4): the ghost pill
           floats up into the mock bookmarks bar, then fades back
           down to where it started. */
        "bookmarklet-drag": {
          "0%": { transform: "translate(0, 0)", opacity: "1" },
          "45%": { transform: "translate(0, -58px)", opacity: "1" },
          "55%": { transform: "translate(0, -58px)", opacity: "0.25" },
          "70%": { transform: "translate(0, 0)", opacity: "0.25" },
          "100%": { transform: "translate(0, 0)", opacity: "1" },
        },
        "bookmarklet-progress": {
          "0%": { width: "100%" },
          "100%": { width: "0%" },
        },
        /* Explainer live-player glow sweep (Wave 19 Job D): the
           accent glow travels left to right across the scene,
           looping every 2.4s — the same timing as the download
           canvas's accent sweep (lib/videoExplainer.ts accentX),
           so the player and the download move together. */
        "explainer-sweep": {
          "0%": { left: "-320px" },
          "100%": { left: "100%" },
        },
      },
      animation: {
        "fade-up": "fade-up 240ms cubic-bezier(0.16, 1, 0.3, 1) both",
        pop: "pop 0.25s cubic-bezier(0.22, 1, 0.36, 1) both",
        float: "float 5s ease-in-out infinite",
        shimmer:
          "shimmer 1.8s linear infinite",
        "bookmarklet-drag": "bookmarklet-drag 2.5s ease-in-out infinite",
        "bookmarklet-progress": "bookmarklet-progress 10s linear forwards",
        "explainer-sweep": "explainer-sweep 2.4s linear infinite",
      },
    },
  },
  plugins: [],
};
