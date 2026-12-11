import type { Metadata } from "next";
import type { ReactNode } from "react";

/** Founder-only manager — never indexed, never linked publicly. */
export const metadata: Metadata = {
  title: "StudySMART — Founder Code & QR Manager",
  robots: "noindex, nofollow",
};

export default function AdminCodesLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
