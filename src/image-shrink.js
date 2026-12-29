// Photos go up at the size a shop page shows them: longest side 1200 px, JPEG. Anything smaller is sent
// untouched, and a browser without the canvas API still uploads the original rather than failing.
export const PRODUCT_PHOTO_MAX_SIDE = 1200;

export function needsPhotoShrink(width, height, maxSide = PRODUCT_PHOTO_MAX_SIDE) {
  return Number(width) > maxSide || Number(height) > maxSide;
}

export function shrunkSize(width, height, maxSide = PRODUCT_PHOTO_MAX_SIDE) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!w || !h) return { width: maxSide, height: maxSide };
  const scale = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

export async function shrinkProductPhoto(file, maxSide = PRODUCT_PHOTO_MAX_SIDE) {
  if (!file || typeof document === "undefined" || typeof createImageBitmap !== "function") return file;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  try {
    if (!needsPhotoShrink(bitmap.width, bitmap.height, maxSide)) return file;
    const size = shrunkSize(bitmap.width, bitmap.height, maxSide);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || !blob.size || blob.size >= file.size) return file;
    return blob;
  } catch {
    return file;
  } finally {
    if (typeof bitmap.close === "function") bitmap.close();
  }
}
