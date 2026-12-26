import { describe, expect, it } from "vitest";
import {
  API_REQUEST_TIMEOUT_MS,
  buildMultipartFormData,
  computeScaledDimensions,
  IMAGE_COMPRESSION_SPECS,
} from "./imageCompress";

describe("imageCompress", () => {
  it("pins dish and label_ocr compression specs and 65s timeout", () => {
    expect(IMAGE_COMPRESSION_SPECS.dish).toMatchObject({
      maxLongEdge: 1024,
      quality: 0.72,
      mimeType: "image/jpeg",
      maxBytes: 3 * 1024 * 1024,
    });
    expect(IMAGE_COMPRESSION_SPECS.label_ocr).toMatchObject({
      maxLongEdge: 1600,
      quality: 0.8,
      mimeType: "image/jpeg",
      maxBytes: 3 * 1024 * 1024,
    });
    expect(API_REQUEST_TIMEOUT_MS).toBe(65_000);
  });

  it("scales landscape and portrait dimensions proportionally without upscaling", () => {
    expect(computeScaledDimensions(4032, 3024, 1024)).toEqual({
      width: 1024,
      height: 768,
      scaled: true,
    });
    expect(computeScaledDimensions(2400, 3200, 1600)).toEqual({
      width: 1200,
      height: 1600,
      scaled: true,
    });
    expect(computeScaledDimensions(800, 600, 1024)).toEqual({
      width: 800,
      height: 600,
      scaled: false,
    });
  });

  it("throws on invalid image dimensions", () => {
    expect(() => computeScaledDimensions(0, 100, 1024)).toThrow();
    expect(() => computeScaledDimensions(-10, 200, 1024)).toThrow();
  });

  it("builds multipart FormData aligned with /api/v1/assistant/* fields", () => {
    const file = new File(["fake-jpeg"], "meal_dish.jpg", { type: "image/jpeg" });
    const form = buildMultipartFormData({
      image: file,
      description: "食堂青椒肉丝盖饭",
      mealSlot: "lunch",
      oilTier: "normal",
      rinsed: true,
    });
    expect(form.get("image")).toBeInstanceOf(File);
    expect(form.get("description")).toBe("食堂青椒肉丝盖饭");
    expect(form.get("mealSlot")).toBe("lunch");
    expect(form.get("oilTier")).toBe("normal");
    expect(form.get("rinsed")).toBe("true");
  });
});
