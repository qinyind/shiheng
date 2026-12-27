/**
 * 浏览器端按住说话录音与 16 kHz PCM WAV 转码辅助模块
 *
 * 参数依据（权威公式）：
 * - TARGET_ASR_SAMPLE_RATE = 16000 Hz：DeepSeek /v1/tools/asr 与主流语音识别标准宽带采样率（ITU-T G.722 / 16 kHz）；
 * - MAX_AUDIO_DURATION_SEC = 30s：与后端 POST /api/v1/assistant/parse-audio 限制一致；
 * - MAX_AUDIO_BYTES = 2 * 1024 * 1024 (2 MiB)：
 *   30 s × 16,000 Hz × 2 B/sample = 960,000 B + 44 B RIFF header ≈ 938 KiB，
 *   2 MiB 上限可无损容纳完整 30 秒 16-bit PCM WAV，并远低于 DeepSeek ASR 8 MiB 与服务端 3 MiB multipart 上限。
 */

export const MAX_AUDIO_DURATION_SEC = 30;
export const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
export const TARGET_ASR_SAMPLE_RATE = 16000;

export const PREFERRED_AUDIO_MIME_TYPES = [
  "audio/mp4",
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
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

export function resolveAudioExtension(mimeType: string): "wav" | "ogg" | "m4a" | "webm" {
  const lower = mimeType.toLowerCase();
  if (lower.includes("wav")) return "wav";
  if (lower.includes("ogg")) return "ogg";
  if (lower.includes("mp4") || lower.includes("m4a")) return "m4a";
  return "webm";
}

export function normalizeAudioMimeType(
  mimeType: string
): "audio/wav" | "audio/ogg" | "audio/mp4" | "audio/webm" {
  const lower = mimeType.toLowerCase();
  if (lower.includes("wav")) return "audio/wav";
  if (lower.includes("ogg")) return "audio/ogg";
  if (lower.includes("mp4") || lower.includes("m4a")) return "audio/mp4";
  return "audio/webm";
}

/**
 * 将单声道浮点 PCM 采样率下采样至目标采样率（默认 16,000 Hz），采用箱式平均防止混叠。
 */
export function downsampleMono(
  samples: Float32Array,
  fromRate: number,
  toRate = TARGET_ASR_SAMPLE_RATE
): Float32Array {
  if (!Number.isFinite(fromRate) || fromRate <= 0 || !Number.isFinite(toRate) || toRate <= 0) {
    return samples;
  }
  if (fromRate === toRate || samples.length === 0) {
    return samples;
  }
  if (fromRate < toRate) {
    const ratio = fromRate / toRate;
    const outLen = Math.max(1, Math.round(samples.length / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = samples[Math.min(idx, samples.length - 1)] ?? 0;
      const s1 = samples[Math.min(idx + 1, samples.length - 1)] ?? s0;
      out[i] = s0 + (s1 - s0) * frac;
    }
    return out;
  }
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) {
      sum += samples[j];
    }
    out[i] = sum / (end - start);
  }
  return out;
}

/**
 * 纯前端编码标准 16-bit Little-Endian 单声道 PCM WAV（44 字节 RIFF/WAVE 头）并返回 ArrayBuffer。
 */
export function encodePcm16WavBuffer(
  samples: Float32Array,
  sampleRate = TARGET_ASR_SAMPLE_RATE
): ArrayBuffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true); // ByteRate
  view.setUint16(32, numChannels * bytesPerSample, true); // BlockAlign
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff), true);
    offset += 2;
  }

  return buffer;
}

/**
 * 纯前端编码标准 16-bit Little-Endian 单声道 PCM WAV Blob。
 */
export function encodePcm16Wav(
  samples: Float32Array,
  sampleRate = TARGET_ASR_SAMPLE_RATE
): Blob {
  return new Blob([encodePcm16WavBuffer(samples, sampleRate)], { type: "audio/wav" });
}

/**
 * 将浏览器录制的 audio/mp4 或 audio/webm 解码并转码为 16 kHz 16-bit PCM WAV，
 * 确保 iOS Safari / Android Chrome 均可直连 DeepSeek /v1/tools/asr；失败时安全回落原始音频。
 */
export async function transcodeBlobToWav16k(
  blob: Blob,
  fallbackMimeType?: string
): Promise<{ blob: Blob; mimeType: string }> {
  const originalMime = normalizeAudioMimeType(fallbackMimeType || blob.type || "audio/webm");
  if (originalMime === "audio/wav") {
    return { blob, mimeType: "audio/wav" };
  }
  if (typeof window === "undefined") {
    return { blob, mimeType: originalMime };
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return { blob, mimeType: originalMime };
  }

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtx();
    const arrayBuffer =
      typeof blob.arrayBuffer === "function"
        ? await blob.arrayBuffer()
        : await new Response(blob).arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const channelCount = Math.max(1, audioBuffer.numberOfChannels);
    const length = audioBuffer.length;
    const mono = new Float32Array(length);
    if (channelCount === 1) {
      mono.set(audioBuffer.getChannelData(0));
    } else {
      for (let c = 0; c < channelCount; c++) {
        const ch = audioBuffer.getChannelData(c);
        for (let i = 0; i < length; i++) {
          mono[i] += ch[i] / channelCount;
        }
      }
    }
    const downsampled = downsampleMono(mono, audioBuffer.sampleRate, TARGET_ASR_SAMPLE_RATE);
    const wavBlob = encodePcm16Wav(downsampled, TARGET_ASR_SAMPLE_RATE);
    return { blob: wavBlob, mimeType: "audio/wav" };
  } catch {
    return { blob, mimeType: originalMime };
  } finally {
    if (ctx) {
      await ctx.close().catch(() => {});
    }
  }
}

export function buildAudioFormData(input: {
  blob: Blob;
  mimeType?: string;
  durationSec: number;
  mealSlot?: string;
}): FormData {
  if (input.blob.size > MAX_AUDIO_BYTES) {
    throw new Error("录音体积超过 2MB 上限，请缩短语音时长或改用文字输入");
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
