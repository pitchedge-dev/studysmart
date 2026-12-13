import type { Metadata } from "next";
import type { ReactNode } from "react";
import AdminGuard from "@/components/AdminGuard";

/** Wave 49: every /admin/* page is strictly noindex. */
export const metadata: Metadata = { robots: "noindex, nofollow" };

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <AdminGuard>{children}</AdminGuard>;
}
