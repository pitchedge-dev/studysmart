import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "StudySMART — All-in-One AI Study Platform",
    short_name: "StudySMART",
    description: "Active-recall AI study guides, live tutor, Battle Arena, and Music Studio. Free to start.",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#4f46e5",
    icons: [{ src: "/api/og?title=StudySMART", sizes: "1200x630", type: "image/png" }],
  };
}
