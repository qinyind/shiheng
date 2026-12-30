/**
 * 前端图片分级压缩模块（multipart/form-data 上传，配合后端 3MB 上限与 55s 上游超时）
 *
 * 参数依据：
 * - dish（菜品拍照）：最长边 1024px、JPEG 质量 0.72，兼顾视觉模型识别精度与 100-250KB 移动网络体积；
 * - label_ocr（包装营养成分表）：最长边 1600px、JPEG 质量 0.80，保留 GB 28050 表格小字与 kJ/kcal 列清晰度。
 * - API_REQUEST_TIMEOUT_MS = 65_000ms，构成严格超时梯度：前端 65s > 后端上游 AI 55s，且低于 Caddy 反代 70s。
 */

export type ImageCompressionMode = "dish" | "label_ocr";

export interface CompressionSpec {
  readonly maxLongEdge: number;
  readonly quality: number;
  readonly mimeType: "image/jpeg";
  readonly maxBytes: number;
}

export const IMAGE_COMPRESSION_SPECS: Record<ImageCompressionMode, CompressionSpec> = {
  dish: {
    maxLongEdge: 1024,
    quality: 0.72,
    mimeType: "image/jpeg",
    maxBytes: 3 * 1024 * 1024,
  },
  label_ocr: {
    maxLongEdge: 1600,
    quality: 0.80,
    mimeType: "image/jpeg",
    maxBytes: 3 * 1024 * 1024,
  },
};

export { API_REQUEST_TIMEOUT_MS } from "./apiTimeout";

export interface ScaledDimensions {
  width: number;
  height: number;
  scaled: boolean;
}

/**
 * 按最长边等比缩放，绝不放大原图（upscale = false）。
 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxLongEdge: number
): ScaledDimensions {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("无效的图片尺寸");
  }
  const longEdge = Math.max(width, height);
  if (longEdge <= maxLongEdge) {
    return { width: Math.round(width), height: Math.round(height), scaled: false };
  }
  const ratio = maxLongEdge / longEdge;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
    scaled: true,
  };
}

export interface CompressedImageResult {
  file: File;
  mode: ImageCompressionMode;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
  previewUrl: string;
  thumbnailDataUrl?: string | null;
}

async function loadImageSource(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }

  const objectUrl = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("无法读取该图片文件，请更换格式重试"));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("图片压缩失败"));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality
    );
  });
}

function toJpegFileName(originalName: string, mode: ImageCompressionMode): string {
  const base = originalName.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]/g, "_") || "meal";
  return `${base}_${mode}.jpg`;
}

/**
 * 浏览器端分级压缩图片，返回可直接填入 FormData 的 JPEG File。
 */
export async function compressImageFile(
  file: File,
  mode: ImageCompressionMode = "dish"
): Promise<CompressedImageResult> {
  const spec = IMAGE_COMPRESSION_SPECS[mode];
  const previewUrl =
    typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
      ? URL.createObjectURL(file)
      : "";

  // 无 Canvas 环境（如 SSR/基础测试）时保留原文件但校验上限
  if (typeof document === "undefined") {
    if (file.size > spec.maxBytes) {
      throw new Error("图片体积超过 3MB 上限");
    }
    return {
      file,
      mode,
      originalBytes: file.size,
      compressedBytes: file.size,
      width: 0,
      height: 0,
      previewUrl,
      thumbnailDataUrl: null,
    };
  }

  const loaded = await loadImageSource(file);
  try {
    const { width, height } = computeScaledDimensions(
      loaded.width,
      loaded.height,
      spec.maxLongEdge
    );

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("浏览器不支持画布压缩");
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(loaded.source, 0, 0, width, height);

    let blob = await canvasToBlob(canvas, spec.mimeType, spec.quality);

    // 若罕见高熵大图压缩后仍超 3MB，自动再降一档质量保障上传成功
    if (blob.size > spec.maxBytes) {
      blob = await canvasToBlob(canvas, spec.mimeType, Math.max(0.55, spec.quality - 0.14));
    }
    if (blob.size > spec.maxBytes) {
      throw new Error("压缩后图片仍超过 3MB，请裁切后重试");
    }

    const compressedFile = new File([blob], toJpegFileName(file.name, mode), {
      type: spec.mimeType,
      lastModified: Date.now(),
    });
    const compressedPreviewUrl =
      typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
        ? URL.createObjectURL(compressedFile)
        : previewUrl;
    if (previewUrl && compressedPreviewUrl !== previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }

    let thumbnailDataUrl: string | null = null;
    try {
      const thumbDims = computeScaledDimensions(width, height, 160);
      const thumbCanvas = document.createElement("canvas");
      thumbCanvas.width = thumbDims.width;
      thumbCanvas.height = thumbDims.height;
      const thumbCtx = thumbCanvas.getContext("2d");
      if (thumbCtx) {
        thumbCtx.imageSmoothingEnabled = true;
        thumbCtx.imageSmoothingQuality = "medium";
        thumbCtx.drawImage(canvas, 0, 0, thumbDims.width, thumbDims.height);
        const dataUrl = thumbCanvas.toDataURL("image/jpeg", 0.62);
        if (dataUrl.startsWith("data:image/jpeg;base64,") && dataUrl.length <= 24_576) {
          thumbnailDataUrl = dataUrl;
        }
      }
    } catch {
      thumbnailDataUrl = null;
    }

    return {
      file: compressedFile,
      mode,
      originalBytes: file.size,
      compressedBytes: compressedFile.size,
      width,
      height,
      previewUrl: compressedPreviewUrl,
      thumbnailDataUrl,
    };
  } finally {
    loaded.cleanup();
  }
}

/**
 * 组装 multipart/form-data 请求体（用于 parse-meal / ocr-label / decide）。
 */
export function buildMultipartFormData(fields: {
  image?: File | null;
  description?: string;
  prompt?: string;
  mode?: string;
  date?: string;
  mealSlot?: string;
  oilTier?: string;
  rinsed?: boolean;
  barcode?: string;
  productName?: string;
}): FormData {
  const form = new FormData();
  if (fields.image) {
    form.append("image", fields.image, fields.image.name);
  }
  if (fields.description && fields.description.trim()) {
    form.append("description", fields.description.trim());
  }
  if (fields.prompt && fields.prompt.trim()) {
    form.append("prompt", fields.prompt.trim());
  }
  if (fields.mode) {
    form.append("mode", fields.mode);
  }
  if (fields.date) {
    form.append("date", fields.date);
  }
  if (fields.mealSlot) {
    form.append("mealSlot", fields.mealSlot);
  }
  if (fields.oilTier) {
    form.append("oilTier", fields.oilTier);
  }
  if (typeof fields.rinsed === "boolean") {
    form.append("rinsed", String(fields.rinsed));
  }
  if (fields.barcode && fields.barcode.trim()) {
    form.append("barcode", fields.barcode.trim());
  }
  if (fields.productName && fields.productName.trim()) {
    form.append("productName", fields.productName.trim());
  }
  return form;
}
