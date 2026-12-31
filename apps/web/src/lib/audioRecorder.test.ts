import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildAudioFormData,
  detectSupportedAudioMimeType,
  downsampleMono,
  encodePcm16Wav,
  encodePcm16WavBuffer,
  formatRecordingClock,
  MAX_AUDIO_BYTES,
  MAX_AUDIO_DURATION_SEC,
  startAudioCapture,
  TARGET_ASR_SAMPLE_RATE,
} from "./audioRecorder";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("audioRecorder", () => {
  it("prefers audio/mp4 for iOS Safari compatibility and falls back to audio/webm", () => {
    expect(detectSupportedAudioMimeType((m) => m === "audio/mp4" || m === "audio/webm")).toBe(
      "audio/mp4",
    );
    expect(detectSupportedAudioMimeType((m) => m === "audio/webm;codecs=opus")).toBe(
      "audio/webm;codecs=opus",
    );
    expect(detectSupportedAudioMimeType(() => false)).toBeNull();
  });

  it("downsamples 48kHz mono Float32 PCM cleanly to 16kHz and encodes valid RIFF/WAVE PCM16", () => {
    const src = new Float32Array(480); // 10ms @ 48kHz
    for (let i = 0; i < src.length; i++) {
      src[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
    }
    const mono16k = downsampleMono(src, 48000, TARGET_ASR_SAMPLE_RATE);
    expect(mono16k.length).toBe(160);

    const wavBuf = encodePcm16WavBuffer(mono16k, TARGET_ASR_SAMPLE_RATE);
    const wav = encodePcm16Wav(mono16k, TARGET_ASR_SAMPLE_RATE);
    expect(wav.type).toBe("audio/wav");
    expect(wav.size).toBe(44 + mono16k.length * 2);

    const bytes = new Uint8Array(wavBuf);
    const view = new DataView(wavBuf);
    const ascii = (offset: number, len: number) =>
      String.fromCharCode(...bytes.slice(offset, offset + len));
    expect(ascii(0, 4)).toBe("RIFF");
    expect(ascii(8, 4)).toBe("WAVE");
    expect(ascii(12, 4)).toBe("fmt ");
    expect(ascii(36, 4)).toBe("data");
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint16(34, true)).toBe(16); // 16-bit
    expect(view.getUint32(40, true)).toBe(mono16k.length * 2);
  });

  it("builds valid FormData for wav/m4a within 2MB / 30s limits and rejects oversized blobs", () => {
    const wavBlob = new Blob([new Uint8Array(2048)], { type: "audio/wav" });
    const wavForm = buildAudioFormData({
      blob: wavBlob,
      mimeType: "audio/wav",
      durationSec: 12,
      mealSlot: "dinner",
    });
    expect((wavForm.get("audio") as File).name.endsWith(".wav")).toBe(true);

    const smallBlob = new Blob([new Uint8Array(1024)], { type: "audio/mp4" });
    const form = buildAudioFormData({
      blob: smallBlob,
      mimeType: "audio/mp4",
      durationSec: 45,
      mealSlot: "lunch",
    });
    expect(form.get("durationSec")).toBe(String(MAX_AUDIO_DURATION_SEC));
    expect(form.get("mealSlot")).toBe("lunch");
    const audioFile = form.get("audio") as File;
    expect(audioFile.name.endsWith(".m4a")).toBe(true);

    const hugeBlob = new Blob([new Uint8Array(MAX_AUDIO_BYTES + 1)], { type: "audio/wav" });
    expect(() =>
      buildAudioFormData({ blob: hugeBlob, mimeType: "audio/wav", durationSec: 12 }),
    ).toThrow(/2MB/);
  });

  it("formats recording clock cleanly", () => {
    expect(formatRecordingClock(0)).toBe("00:00");
    expect(formatRecordingClock(9)).toBe("00:09");
    expect(formatRecordingClock(30)).toBe("00:30");
    expect(formatRecordingClock(99)).toBe("00:30");
  });

  it("captures direct 16kHz PCM WAV via AudioContext without MediaRecorder (iOS PWA fix)", async () => {
    const trackStop = vi.fn();
    const fakeStream = { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;
    type AudioProcessHandler = (ev: {
      inputBuffer: { getChannelData: (c: number) => Float32Array };
    }) => void;
    const holder: { handler: AudioProcessHandler | null } = { handler: null };
    const closeSpy = vi.fn().mockResolvedValue(undefined);

    class FakeAudioContext {
      sampleRate = 48000;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      close = closeSpy;
      createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
      createGain = () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() });
      createScriptProcessor = () => ({
        set onaudioprocess(fn: AudioProcessHandler | null) {
          holder.handler = fn;
        },
        get onaudioprocess() {
          return holder.handler;
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
      });
    }

    vi.stubGlobal("AudioContext", FakeAudioContext);
    const handle = startAudioCapture(fakeStream);
    expect(holder.handler).not.toBeNull();
    holder.handler?.({
      inputBuffer: {
        getChannelData: () => new Float32Array(4800).fill(0.25),
      },
    });
    const out = await handle.stop();
    expect(out.mimeType).toBe("audio/wav");
    expect(out.blob.type).toBe("audio/wav");
    // 4800 @ 48kHz -> 1600 @ 16kHz -> 44 + 3200 = 3244 bytes
    expect(out.blob.size).toBe(44 + 1600 * 2);
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
