import { describe, expect, it } from "vitest";
import {
  buildAudioFormData,
  detectSupportedAudioMimeType,
  formatRecordingClock,
  MAX_AUDIO_BYTES,
  MAX_AUDIO_DURATION_SEC,
} from "./audioRecorder";

describe("audioRecorder", () => {
  it("prefers audio/mp4 for iOS Safari compatibility and falls back to audio/webm", () => {
    expect(detectSupportedAudioMimeType((m) => m === "audio/mp4" || m === "audio/webm")).toBe(
      "audio/mp4"
    );
    expect(detectSupportedAudioMimeType((m) => m === "audio/webm;codecs=opus")).toBe(
      "audio/webm;codecs=opus"
    );
    expect(detectSupportedAudioMimeType(() => false)).toBeNull();
  });

  it("builds valid FormData within 512KB / 30s limits and rejects oversized blobs", () => {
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

    const hugeBlob = new Blob([new Uint8Array(MAX_AUDIO_BYTES + 1)], { type: "audio/webm" });
    expect(() =>
      buildAudioFormData({ blob: hugeBlob, mimeType: "audio/webm", durationSec: 12 })
    ).toThrow(/512KB/);
  });

  it("formats recording clock cleanly", () => {
    expect(formatRecordingClock(0)).toBe("00:00");
    expect(formatRecordingClock(9)).toBe("00:09");
    expect(formatRecordingClock(30)).toBe("00:30");
    expect(formatRecordingClock(99)).toBe("00:30");
  });
});
