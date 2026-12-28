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
import ColorChoicePopup from "@/components/ColorChoicePopup";
import AnnouncementBar from "@/components/AnnouncementBar";
import SiteFooter from "@/components/SiteFooter";
import { OfflineHost } from "@/components/OfflineGuides";
import ToastHost from "@/components/Toasts";
import NotificationCenter from "@/components/NotificationCenter";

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
            __html: `try{var s=window.localStorage.getItem("studysmart-style");if(["indigo","midnight","forest","sunset","ocean","kids"].indexOf(s)===-1){s="indigo"}document.documentElement.setAttribute("data-style",s);if(window.localStorage.getItem("studysmart-theme")==="dark"){document.documentElement.classList.add("dark")}var ca=window.localStorage.getItem("studysmart-custom-accent");if(ca&&/^#[0-9a-fA-F]{6}$/.test(ca)){var r=parseInt(ca.slice(1,3),16)/255,g=parseInt(ca.slice(3,5),16)/255,b=parseInt(ca.slice(5,7),16)/255,mx=Math.max(r,g,b),mn=Math.min(r,g,b),l=(mx+mn)/2,d=mx-mn,h=0,sat=d===0?0:(l>0.5?d/(2-mx-mn):d/(mx+mn));if(d!==0){if(mx===r)h=((g-b)/d+(g<b?6:0))*60;else if(mx===g)h=((b-r)/d+2)*60;else h=((r-g)/d+4)*60}sat=Math.min(0.92,Math.max(0.35,sat));var stops=[[50,.96,.55],[100,.92,.65],[200,.85,.75],[300,.74,.85],[400,.62,.95],[500,.53,1],[600,.45,1],[700,.38,.95],[800,.31,.9],[900,.24,.85],[950,.15,.8]];for(var i=0;i<stops.length;i++){var L=stops[i][1],S=sat*stops[i][2],C=(1-Math.abs(2*L-1))*S,X=C*(1-Math.abs((h/60)%2-1)),M=L-C/2,R=0,G=0,B=0;if(h<60){R=C;G=X}else if(h<120){R=X;G=C}else if(h<180){G=C;B=X}else if(h<240){G=X;B=C}else if(h<300){R=X;B=C}else{R=C;B=X}document.documentElement.style.setProperty("--brand-"+stops[i][0],[R,G,B].map(function(v){return Math.round((v+M)*255)}).join(" "))}document.documentElement.setAttribute("data-custom-accent",ca)}}catch(e){}`,
          }}
        />
      </head>
      <body className="min-h-screen font-sans text-ink-900 antialiased">
        <script type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLdGraph()) }} />
        <AnnouncementBar />
        <FounderPreviewProvider>{children}</FounderPreviewProvider>
        <SiteFooter />
        <OfflineHost /><ToastHost /><NotificationCenter /><GlobalUx /><SpotlightTour /><ColorChoicePopup /><FounderPreviewBar />
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
