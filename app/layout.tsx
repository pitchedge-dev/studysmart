import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";
import FounderPreviewBar from "@/components/FounderPreviewBar";
import { SITE_URL, SITE_TITLE, SITE_DESCRIPTION, jsonLdGraph } from "@/lib/seo";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: { title: SITE_TITLE, description: SITE_DESCRIPTION, url: SITE_URL, siteName: "StudySMART", type: "website" },
  twitter: { card: "summary_large_image", title: SITE_TITLE, description: SITE_DESCRIPTION },
  robots: { index: true, follow: true },
};

export const viewport = {
  themeColor: "#4f46e5",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Apply the saved style + dark mode before first paint — no flash.
            Style key: lib/style.ts (studysmart-style, one of 5 ids).
            Dark key: lib/theme.ts (studysmart-theme, "dark" or unset). */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var s=window.localStorage.getItem("studysmart-style");if(["indigo","midnight","forest","sunset","ocean"].indexOf(s)===-1){s="indigo"}document.documentElement.setAttribute("data-style",s);if(window.localStorage.getItem("studysmart-theme")==="dark"){document.documentElement.classList.add("dark")}}catch(e){}`,
          }}
        />
      </head>
      <body className="min-h-screen font-sans text-ink-900 antialiased">
        <script type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLdGraph()) }} />
        {children}
        <FounderPreviewBar />
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
