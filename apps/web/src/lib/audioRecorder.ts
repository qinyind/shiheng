/**
 * 浏览器端按住说话录音辅助模块（支持 iOS Safari audio/mp4 与 Chromium audio/webm）
 *
 * 参数依据：
 * - MAX_AUDIO_DURATION_SEC = 30s：与后端 POST /api/v1/assistant/parse-audio 限制一致，单条口述记餐控制在 30 秒内；
 * - MAX_AUDIO_BYTES = 512 * 1024 (512KB)：与后端 multipart 音频体积上限一致，防止移动网络大包超时。
 */

export const MAX_AUDIO_DURATION_SEC = 30;
export const MAX_AUDIO_BYTES = 512 * 1024;

export const PREFERRED_AUDIO_MIME_TYPES = [
  "audio/mp4",
  "audio/webm;codecs=opus",
  "audio/webm",
] as const;

export function isAudioRecordingSupported(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof MediaRecorder === "undefined") return false;
  return Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function");
}

export function detectSupportedAudioMimeType(
  isSupportedFn?: (mimeType: string) => boolean
): string | null {
  const probe =
    isSupportedFn ??
    (typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function"
      ? (mime: string) => MediaRecorder.isTypeSupported(mime)
      : null);

  if (!probe) return null;

  for (const mime of PREFERRED_AUDIO_MIME_TYPES) {
    if (probe(mime)) return mime;
  }
  return null;
}

export function resolveAudioExtension(mimeType: string): "m4a" | "webm" {
  return mimeType.toLowerCase().includes("mp4") ? "m4a" : "webm";
}

export function normalizeAudioMimeType(mimeType: string): "audio/mp4" | "audio/webm" {
  return mimeType.toLowerCase().includes("mp4") ? "audio/mp4" : "audio/webm";
}

export function buildAudioFormData(input: {
  blob: Blob;
  mimeType?: string;
  durationSec: number;
  mealSlot?: string;
}): FormData {
  if (input.blob.size > MAX_AUDIO_BYTES) {
    throw new Error("录音体积超过 512KB 上限，请缩短语音时长或改用文字输入");
  }

  const normalizedMime = normalizeAudioMimeType(input.mimeType || input.blob.type || "audio/webm");
  const ext = resolveAudioExtension(normalizedMime);
  const clampedDuration = Math.max(1, Math.min(MAX_AUDIO_DURATION_SEC, Math.round(input.durationSec)));

  const form = new FormData();
  const file = new File([input.blob], `meal_voice_${Date.now()}.${ext}`, {
    type: normalizedMime,
  });
  form.append("audio", file, file.name);
  form.append("durationSec", String(clampedDuration));
  if (input.mealSlot) {
    form.append("mealSlot", input.mealSlot);
  }
  return form;
}

export function formatRecordingClock(seconds: number): string {
  const clamped = Math.max(0, Math.min(MAX_AUDIO_DURATION_SEC, Math.floor(seconds)));
  const mm = String(Math.floor(clamped / 60)).padStart(2, "0");
  const ss = String(clamped % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}
