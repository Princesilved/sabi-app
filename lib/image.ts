/**
 * Shrink a photo in the browser before uploading it.
 * Phone cameras produce 3–8 MB pictures; a product photo only needs to be
 * about 1200px wide, which is usually under 300 KB. That saves the user's
 * data and makes the stock list load quickly.
 */
export async function compressImage(
  file: File,
  maxSide = 1200,
  quality = 0.82
): Promise<Blob> {
  if (!file.type.startsWith("image/")) {
    throw new Error("That file is not a picture");
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error("Could not read this photo. Try a JPG or PNG."));
      el.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not prepare the photo");
    // White behind transparent PNGs, since JPEG has no transparency
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality)
    );
    if (!blob) throw new Error("Could not prepare the photo");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Load a picture from a web address into an element a canvas can draw and export. */
export async function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
  let blob: Blob;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error("Could not load the photo");
    blob = await res.blob();
  } catch {
    // The browser refused the direct download: go through our own site instead
    const res = await fetch(`/api/stock-photo?url=${encodeURIComponent(url)}`);
    if (!res.ok) throw new Error("Could not load the photo");
    blob = await res.blob();
  }
  const objectUrl = URL.createObjectURL(blob);
  return await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Could not load the photo"));
    el.src = objectUrl;
  });
}
