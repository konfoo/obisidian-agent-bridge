import { describe, expect, it } from "vitest";
import { fitImageDimensions, imageMimeTypeFromName, isSupportedImageMimeType } from "../src/attachments/image";

describe("image helpers", () => {
  it("fits images into a square box preserving aspect ratio", () => {
    expect(fitImageDimensions(3024, 1964, 2048)).toEqual({ width: 2048, height: 1330 });
    expect(fitImageDimensions(1000, 2000, 2048)).toEqual({ width: 1000, height: 2000 });
    expect(fitImageDimensions(100, 100, 2048)).toEqual({ width: 100, height: 100 });
    expect(fitImageDimensions(0, 0)).toEqual({ width: 1, height: 1 });
  });

  it("recognizes the supported image formats", () => {
    expect(isSupportedImageMimeType("image/png")).toBe(true);
    expect(isSupportedImageMimeType("image/svg+xml")).toBe(false);
    expect(imageMimeTypeFromName("photo.JPG")).toBe("image/jpeg");
    expect(imageMimeTypeFromName("anim.webp")).toBe("image/webp");
  });
});
