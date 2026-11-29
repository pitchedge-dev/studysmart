import type { GivenResource } from "./guideSchema";

/**
 * "Sources" — every source actually used in a finished study guide.
 * Pure derivation only: everything listed here comes from real guide
 * data — the materials the student uploaded (GivenResource, stored in
 * the saved guide JSON) and the videos the /api/videos route resolved
 * for this guide. Nothing is invented, and no default source is ever
 * filled in: when a guide has no external sources the result is
 * empty and the UI says so honestly.
 *
 * The videos are fetched lazily by GuideVideos after the guide
 * renders, so they arrive here through its onResolved callback as a
 * ResolvedGuideVideos value — the same payload /api/videos returns.
 * Search links follow the exact rule GuideVideos uses: they are a
 * fallback shown ONLY when no verified video exists, never alongside
 * verified videos, and never presented as videos themselves.
 */

export type ResolvedVideo = {
  videoId: string;
  title: string;
  channelTitle: string;
  thumbnail: string;
};

export type ResolvedSearchLink = {
  label: string;
  url: string;
};

/** The /api/videos payload for one guide, as GuideVideos receives it. */
export type ResolvedGuideVideos = {
  videos: ResolvedVideo[];
  khanVideos: ResolvedVideo[];
  searchLinks: ResolvedSearchLink[];
  khanSearchUrl: string;
};

export type SourceVideo = ResolvedVideo & {
  url: string;
  /** True when the video is published by Khan Academy itself. */
  fromKhan: boolean;
};

export type GuideSourcesData = {
  /** The uploaded materials, exactly as stored in the guide JSON. */
  resources: GivenResource[];
  /** Verified videos (Khan Academy first), each with its watch URL. */
  videos: SourceVideo[];
  /** Search links — only ever non-empty when there are no videos. */
  searchLinks: ResolvedSearchLink[];
  /** True when any external source exists at all. */
  hasExternalSources: boolean;
};

export function videoWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

/** The display label for one uploaded material — the same rule
 *  GivenResources uses: the real file name when known; uploaded
 *  images carry no file name, so they are described (numbered when
 *  there are several), never given an invented name. */
export function resourceLabel(
  resource: GivenResource,
  imageIndex: number,
  imageTotal: number
): string {
  if (resource.name) return resource.name;
  if (resource.kind === "image") {
    return imageTotal > 1
      ? `Uploaded image ${imageIndex} of ${imageTotal}`
      : "Uploaded image";
  }
  return "Uploaded file";
}

export function resourceKindLabel(kind: GivenResource["kind"]): string {
  if (kind === "pdf") return "PDF";
  if (kind === "image") return "Image";
  return "Text file";
}

/** Build the sources list for one guide from its real data only.
 *  `videos` is null while GuideVideos is still resolving — the
 *  caller then shows resources + a "videos still loading" line,
 *  never a placeholder video. */
export function buildGuideSources(input: {
  resources?: GivenResource[] | null;
  videos?: ResolvedGuideVideos | null;
}): GuideSourcesData {
  const resources = Array.isArray(input.resources) ? input.resources : [];
  const resolved = input.videos ?? null;

  const videos: SourceVideo[] = [];
  if (resolved) {
    for (const v of resolved.khanVideos ?? []) {
      if (!v?.videoId) continue;
      videos.push({ ...v, url: videoWatchUrl(v.videoId), fromKhan: true });
    }
    for (const v of resolved.videos ?? []) {
      if (!v?.videoId) continue;
      videos.push({ ...v, url: videoWatchUrl(v.videoId), fromKhan: false });
    }
  }

  // Search links are a fallback, never alongside verified videos —
  // the same rule GuideVideos renders by. The Khan Academy search
  // link is a search, labelled as one, not a video.
  const searchLinks: ResolvedSearchLink[] = [];
  if (resolved && videos.length === 0) {
    for (const link of resolved.searchLinks ?? []) {
      if (link?.label && link?.url) searchLinks.push(link);
    }
    if (resolved.khanSearchUrl) {
      searchLinks.push({
        label: "Khan Academy",
        url: resolved.khanSearchUrl,
      });
    }
  }

  return {
    resources,
    videos,
    searchLinks,
    hasExternalSources:
      resources.length > 0 || videos.length > 0 || searchLinks.length > 0,
  };
}
