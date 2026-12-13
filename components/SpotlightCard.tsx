"use client";
import { useRef, type ReactNode, type MouseEvent } from "react";
/** Small bento card: spotlight border via --mouse-x/--mouse-y, tilt capped
 *  at 1.5deg, onMouseLeave always resets transform (never stuck tilted).
 *  NEVER use for large containers (guides/worksheets/quizzes/tables). */
export default function SpotlightCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: MouseEvent) => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mouse-x", `${e.clientX - r.left}px`);
    el.style.setProperty("--mouse-y", `${e.clientY - r.top}px`);
    const rx = Math.max(-1.5, Math.min(1.5, ((e.clientY - r.top) / r.height - 0.5) * -3));
    const ry = Math.max(-1.5, Math.min(1.5, ((e.clientX - r.left) / r.width - 0.5) * 3));
    el.style.transform = `perspective(1000px) rotateX(${rx}deg) rotateY(${ry}deg) translateY(-2px)`;
  };
  const leave = () => { const el = ref.current; if (el) el.style.transform = "perspective(1000px) rotateX(0deg) rotateY(0deg) translateY(0px)"; };
  return <div ref={ref} onMouseMove={move} onMouseLeave={leave}
    className={`bento bento-tilt ${className}`}>{children}</div>;
}
