/**
 * Browse cover images (Dec 1–3 mega-spec, item 11).
 *
 * The publisher chooses a cover image for a guide (in Your Study
 * Guides); it is stored on the guide JSON itself as `coverImage`
 * (a downscaled JPEG data URL) and shown at the top of the guide's
 * card when browsing. No cover = no image, never a stock photo or a
 * guessed image. Covers are downscaled in the browser to 1200 px
 * wide so a saved guide row does not balloon.
 *
 * `downscaleToCover` is browser-only (canvas); `coverImageOf` is
 * pure and safe anywhere.
 */

/** The cover image on a guide JSON object, or null when none was chosen. */
export function coverImageOf(guide: Record<string, unknown> | null | undefined): string | null {
  if (!guide) return null;
  const cover = guide.coverImage;
  if (typeof cover !== "string" || !cover.startsWith("data:image/")) return null;
  return cover;
}

/**
 * Downscale an uploaded image to a cover (max 1200 px on the long
 * side, JPEG 0.82). Returns the original data URL when the image is
 * already small or downscaling fails — never blocks the upload.
 * Browser-only: uses Image + canvas.
 */
export function downscaleToCover(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new Image();
      img.onload = () => {
        try {
          const MAX_SIDE = 1200;
          const longest = Math.max(img.naturalWidth, img.naturalHeight);
          if (longest <= MAX_SIDE) {
            resolve(dataUrl);
            return;
          }
          const scale = MAX_SIDE / longest;
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(img.naturalWidth * scale);
          canvas.height = Math.round(img.naturalHeight * scale);
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve(dataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.82));
        } catch {
          resolve(dataUrl);
        }
      };
      img.onerror = () => reject(new Error("Could not read that image."));
      img.src = dataUrl;
    };
    reader.onerror = () => reject(new Error("Could not read that image."));
    reader.readAsDataURL(file);
  });
}
