import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 30;

/**
 * Fetch a pasted link's text for guide generation (Dec 1–3
 * mega-spec, item 20 — YouTube & Google Docs direct paste).
 *
 * Google Docs: a PUBLIC doc's export endpoint returns its text
 * (format=txt). A private doc returns a login page, which is
 * detected and reported honestly — the student must publish the doc
 * ("Anyone with the link") or paste the text instead. No credentials
 * are ever sent, and no Google account access is used.
 *
 * YouTube: there is no transcript API without a key. This route
 * verifies the video exists via oEmbed (the same check
 * /api/video-summary uses) and returns its REAL title — the
 * Generate form then builds the guide from the video's topic, and
 * says so. It never invents a transcript, a title, or a video URL.
 */

const DOCS_RE = /^https:\/\/docs\.google\.com\/document\/d\/([A-Za-z0-9_-]+)/;
const YOUTUBE_RE = /^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})/;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { url } = body as { url?: string };
    if (typeof url !== "string" || !url.trim()) {
      return NextResponse.json({ error: "Paste a Google Docs or YouTube link." }, { status: 400 });
    }
    const trimmed = url.trim();

    const docMatch = trimmed.match(DOCS_RE);
    if (docMatch) {
      const docId = docMatch[1];
      const res = await fetch(
        `https://docs.google.com/document/d/${docId}/export?format=txt`,
        { signal: AbortSignal.timeout(15000), redirect: "follow" }
      );
      if (!res.ok) {
        return NextResponse.json(
          { error: "Couldn't open that Google Doc — make sure it is shared as 'Anyone with the link can view', then try again." },
          { status: 502 }
        );
      }
      const contentType = res.headers.get("content-type") ?? "";
      const text = await res.text();
      // A private doc redirects to a Google sign-in page (HTML) — the
      // export of a real doc is plain text. Detect the login page by
      // its content type and say so instead of feeding a sign-in form
      // to the generator.
      if (contentType.includes("text/html") || text.slice(0, 2000).includes("accounts.google.com")) {
        return NextResponse.json(
          { error: "That Google Doc isn't public — publish it as 'Anyone with the link can view', or paste its text directly." },
          { status: 403 }
        );
      }
      if (!text.trim()) {
        return NextResponse.json({ error: "That Google Doc looks empty — nothing to generate from." }, { status: 400 });
      }
      return NextResponse.json({
        source: "google-docs",
        title: `Google Doc ${docId}`,
        text: text.slice(0, 100000),
        note: "Text read from your public Google Doc.",
      });
    }

    const ytMatch = trimmed.match(YOUTUBE_RE);
    if (ytMatch) {
      const videoId = ytMatch[1];
      const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
      try {
        const res = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
          { signal: AbortSignal.timeout(10000) }
        );
        if (!res.ok) {
          return NextResponse.json(
            { error: "Couldn't verify that YouTube video — check the link, or paste the video's transcript instead." },
            { status: 502 }
          );
        }
        const data = (await res.json()) as { title?: string; author_name?: string };
        return NextResponse.json({
          source: "youtube",
          title: data.title ?? watchUrl,
          videoUrl: watchUrl,
          text: "",
          note:
            "No transcript is available for this video, so the guide will be built from the video's real title and topic — paste the transcript as text if you want the guide to follow the video word for word.",
        });
      } catch {
        return NextResponse.json(
          { error: "Couldn't verify that YouTube video — check the link, or paste the video's transcript instead." },
          { status: 502 }
        );
      }
    }

    return NextResponse.json(
      { error: "That link isn't a Google Docs or YouTube link. Paste the document's text directly instead." },
      { status: 400 }
    );
  } catch (err) {
    console.error("[/api/fetch-doc] error:", err);
    return NextResponse.json({ error: "Couldn't read that link right now." }, { status: 500 });
  }
}
