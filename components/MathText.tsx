/**
 * Homework Helper — render a chat message with formatted maths
 * (Wave 33 Job E). The models answer in raw LaTeX ("$5 \times 5$",
 * "\9 \times 6") and the app has no maths renderer, so messages
 * used to show the raw LaTeX. This renders the converted maths
 * (lib/homeworkMath.ts) instead: maths spans read semibold, prose
 * stays plain, and the parent bubble's whitespace-pre-wrap still
 * governs line breaks. No new dependency — the conversion is a
 * small dependency-free parser in lib/homeworkMath.ts.
 */
import { formatMathText } from "@/lib/homeworkMath";

export default function MathText({ text }: { text: string }) {
  const segments = formatMathText(text);
  return (
    <>
      {segments.map((seg, i) =>
        seg.kind === "math" ? (
          <span key={i} className="font-semibold">
            {seg.text}
          </span>
        ) : (
          <span key={i}>{seg.text}</span>
        )
      )}
    </>
  );
}
