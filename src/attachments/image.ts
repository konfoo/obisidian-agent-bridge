import { strings } from "../i18n";

export const MAX_IMAGE_EDGE = 2048;
export const MAX_IMAGES = 10;
export const MAX_SOURCE_IMAGE_BYTES = 20 * 1024 * 1024;
/** Base64 payload budget for all images in one prompt. */
export const MAX_TOTAL_IMAGE_BYTES = 16 * 1024 * 1024;

export const SUPPORTED_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

export interface PreparedImage {
  mimeType: string;
  /** Base64 data, without the `data:` prefix. */
  data: string;
  encodedBytes: number;
  width: number;
  height: number;
}

export function isSupportedImageMimeType(mimeType: string): boolean {
  return SUPPORTED_IMAGE_MIME_TYPES.has(mimeType.toLowerCase());
}

export function imageMimeTypeFromName(name: string): string | undefined {
  const extension = name.split(".").pop()?.toLowerCase();
  switch (extension) {
    case "png": return "image/png";
    case "jpg":
    case "jpeg": return "image/jpeg";
    case "gif": return "image/gif";
    case "webp": return "image/webp";
    default: return undefined;
  }
}

export function imageExtensionForMimeType(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case "image/jpeg": return "jpg";
    case "image/gif": return "gif";
    case "image/webp": return "webp";
    default: return "png";
  }
}

/** Fits a bitmap into a square box while preserving aspect ratio. */
export function fitImageDimensions(
  width: number,
  height: number,
  maxEdge = MAX_IMAGE_EDGE,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 1, height: 1 };
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

async function loadBitmap(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, { imageOrientation: "from-image" } as ImageBitmapOptions);
  } catch {
    return await createImageBitmap(blob);
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(strings.image.convertFailed))), mimeType, quality);
  });
}

/**
 * Reads an image and returns resized base64 data for a prompt. Files that do
 * not need resizing are passed through unchanged; GIFs become PNGs.
 */
export async function prepareImage(blob: Blob, mimeType: string, maxEdge = MAX_IMAGE_EDGE): Promise<PreparedImage> {
  const actualMime = (mimeType || blob.type || "application/octet-stream").toLowerCase();
  if (!isSupportedImageMimeType(actualMime)) throw new Error(strings.image.unsupportedFormat);
  if (blob.size > MAX_SOURCE_IMAGE_BYTES) throw new Error(strings.image.tooLarge);
  const bitmap = await loadBitmap(blob);
  try {
    const needsResize = bitmap.width > maxEdge || bitmap.height > maxEdge || actualMime === "image/gif" || blob.size > 8 * 1024 * 1024;
    if (!needsResize) {
      const data = await blobToBase64(blob);
      return { mimeType: actualMime, data, encodedBytes: data.length, width: bitmap.width, height: bitmap.height };
    }

    const dimensions = fitImageDimensions(bitmap.width, bitmap.height, maxEdge);
    const outputMime = actualMime === "image/jpeg"
      ? "image/jpeg"
      : actualMime === "image/webp"
        ? "image/webp"
        : "image/png";
    const canvas = document.createElement("canvas");
    canvas.width = dimensions.width;
    canvas.height = dimensions.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error(strings.image.convertFailed);
    context.drawImage(bitmap, 0, 0, dimensions.width, dimensions.height);
    const output = await canvasToBlob(canvas, outputMime, outputMime === "image/png" ? undefined : 0.9);
    const data = await blobToBase64(output);
    return { mimeType: outputMime, data, encodedBytes: data.length, width: dimensions.width, height: dimensions.height };
  } finally {
    bitmap.close();
  }
}
