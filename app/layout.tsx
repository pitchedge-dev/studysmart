import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";
import FounderPreviewBar from "@/components/FounderPreviewBar";
import FounderPreviewProvider from "@/components/FounderPreviewContext";
import GlobalUx from "@/components/GlobalUx";
import { SITE_URL, SITE_TITLE, SITE_DESCRIPTION, SITE_KEYWORDS, jsonLdGraph } from "@/lib/seo";
import { ogImageUrl } from "@/lib/og";
import SpotlightTour from "@/components/SpotlightTour";
import AnnouncementBar from "@/components/AnnouncementBar";
import SiteFooter from "@/components/SiteFooter";
import { OfflineHost } from "@/components/OfflineGuides";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  keywords: SITE_KEYWORDS,
  authors: [{ name: "Aarav Khanna" }],
  creator: "Aarav Khanna",
  category: "education",
  verification: {
    google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION || undefined,
    other: process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION ? { "msvalidate.01": process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION } : {},
  },
  openGraph: { title: SITE_TITLE, description: SITE_DESCRIPTION, url: SITE_URL, siteName: "StudySMART", type: "website", images:[{url:ogImageUrl(SITE_TITLE),width:1200,height:630,alt:SITE_TITLE}] },
  twitter: { card: "summary_large_image", title: SITE_TITLE, description: SITE_DESCRIPTION, images:[ogImageUrl(SITE_TITLE)] },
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
      <head><link rel="preconnect" href="https://fonts.googleapis.com"/><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;700&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" rel="stylesheet"/>
        {/* Apply the saved style + dark mode before first paint — no flash.
            Style key: lib/style.ts (studysmart-style, one of 5 ids).
            Dark key: lib/theme.ts (studysmart-theme, "dark" or unset). */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var s=window.localStorage.getItem("studysmart-style");if(["indigo","midnight","forest","sunset","ocean","kids"].indexOf(s)===-1){s="indigo"}document.documentElement.setAttribute("data-style",s);if(window.localStorage.getItem("studysmart-theme")==="dark"){document.documentElement.classList.add("dark")}}catch(e){}`,
          }}
        />
      </head>
      <body className="min-h-screen font-sans text-ink-900 antialiased">
        <script type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLdGraph()) }} />
        <AnnouncementBar />
        <FounderPreviewProvider>{children}</FounderPreviewProvider>
        <SiteFooter />
        <OfflineHost /><GlobalUx /><SpotlightTour /><FounderPreviewBar />
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
