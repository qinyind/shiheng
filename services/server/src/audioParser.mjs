import { MAX_AUDIO_UPLOAD_BYTES, MAX_COMPRESSED_AUDIO_UPLOAD_BYTES } from "./config.mjs";

const WAV_MIMES = new Set(["audio/wav", "audio/wave", "audio/x-wav"]);
const OGG_MIMES = new Set(["audio/ogg"]);
const MP4_MIMES = new Set(["audio/mp4", "audio/m4a", "audio/x-m4a"]);
const WEBM_MIMES = new Set(["audio/webm", "video/webm"]);
const MP3_MIMES = new Set(["audio/mpeg", "audio/mp3"]);

function createAudioValidationError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function normalizeBaseAudioMime(mime) {
  return String(mime || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
}

export function isWavAudioMime(mime) {
  return WAV_MIMES.has(normalizeBaseAudioMime(mime));
}

export function getAudioContainerFamily(mime) {
  const base = normalizeBaseAudioMime(mime);
  if (WAV_MIMES.has(base)) return "wav";
  if (OGG_MIMES.has(base)) return "ogg";
  if (MP4_MIMES.has(base)) return "mp4";
  if (WEBM_MIMES.has(base)) return "webm";
  if (MP3_MIMES.has(base)) return "mp3";
  return null;
}

export function getMaxAudioBytesForMime(mime) {
  return isWavAudioMime(mime) ? MAX_AUDIO_UPLOAD_BYTES : MAX_COMPRESSED_AUDIO_UPLOAD_BYTES;
}

function parseWavDuration(buffer) {
  if (
    buffer.length < 44 ||
    buffer.toString("ascii", 0, 4) !== "RIFF" ||
    buffer.toString("ascii", 8, 12) !== "WAVE"
  ) {
    throw createAudioValidationError("音频文件头与 WAV 格式不匹配");
  }

  let offset = 12;
  let byteRate = 0;
  let sampleRate = 0;
  let channels = 0;
  let bitsPerSample = 0;
  let dataSize = 0;
  let foundFmt = false;
  let foundData = false;

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString("ascii", offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const chunkDataStart = offset + 8;

    if (chunkId === "fmt ") {
      if (chunkSize < 16 || chunkDataStart + 16 > buffer.length) {
        throw createAudioValidationError("WAV 音频格式头损坏，无法解析时长");
      }
      channels = buffer.readUInt16LE(chunkDataStart + 2);
      sampleRate = buffer.readUInt32LE(chunkDataStart + 4);
      byteRate = buffer.readUInt32LE(chunkDataStart + 8);
      bitsPerSample = buffer.readUInt16LE(chunkDataStart + 14);
      foundFmt = true;
    } else if (chunkId === "data") {
      dataSize = chunkSize;
      foundData = true;
    }

    const paddedSize = chunkSize + (chunkSize % 2);
    const nextOffset = chunkDataStart + paddedSize;
    if (nextOffset <= offset) break;
    offset = nextOffset;
  }

  if (!foundFmt || !foundData) {
    throw createAudioValidationError("WAV 音频缺少 fmt 或 data 头，无法解析时长");
  }

  const effectiveByteRate =
    byteRate > 0 ? byteRate : sampleRate * channels * Math.floor(bitsPerSample / 8);
  if (!Number.isFinite(effectiveByteRate) || effectiveByteRate <= 0 || dataSize <= 0) {
    throw createAudioValidationError("WAV 音频参数无效，无法解析时长");
  }

  return dataSize / effectiveByteRate;
}

function parseOggDuration(buffer) {
  if (buffer.length < 27 || buffer.toString("ascii", 0, 4) !== "OggS") {
    throw createAudioValidationError("音频文件头与 Ogg 格式不匹配");
  }

  let offset = 0;
  let sampleRate = 0;
  let preSkip = 0;
  let maxGranule = -1n;
  let pages = 0;

  while (offset + 27 <= buffer.length && pages < 100_000) {
    if (buffer.toString("ascii", offset, offset + 4) !== "OggS") {
      break;
    }
    pages += 1;
    const granule = buffer.readBigInt64LE(offset + 6);
    const pageSegments = buffer[offset + 26];
    const segTableEnd = offset + 27 + pageSegments;
    if (segTableEnd > buffer.length) break;

    let payloadSize = 0;
    for (let i = 0; i < pageSegments; i += 1) {
      payloadSize += buffer[offset + 27 + i];
    }
    const payloadStart = segTableEnd;
    const payloadEnd = payloadStart + payloadSize;
    if (payloadEnd > buffer.length) break;

    if (sampleRate === 0 && payloadSize >= 16) {
      if (
        buffer.toString("ascii", payloadStart, payloadStart + 8) === "OpusHead" &&
        payloadSize >= 12
      ) {
        sampleRate = 48_000;
        preSkip = buffer.readUInt16LE(payloadStart + 10);
      } else if (
        buffer[payloadStart] === 0x01 &&
        buffer.toString("ascii", payloadStart + 1, payloadStart + 7) === "vorbis"
      ) {
        sampleRate = buffer.readUInt32LE(payloadStart + 12);
        preSkip = 0;
      }
    }

    if (granule >= 0n && granule > maxGranule) {
      maxGranule = granule;
    }

    offset = payloadEnd;
  }

  if (sampleRate <= 0 || maxGranule < 0n) {
    throw createAudioValidationError("无法解析 Ogg 音频时长头");
  }

  const effectiveSamples = maxGranule - BigInt(preSkip);
  if (effectiveSamples <= 0n) {
    throw createAudioValidationError("Ogg 音频有效采样时长无效");
  }
  return Number(effectiveSamples) / sampleRate;
}

function readMp4BoxHeader(buffer, offset, end) {
  if (offset + 8 > end) return null;
  let size = buffer.readUInt32BE(offset);
  const type = buffer.toString("ascii", offset + 4, offset + 8);
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > end) return null;
    const bigSize = buffer.readBigUInt64BE(offset + 8);
    if (bigSize > BigInt(end - offset)) return null;
    size = Number(bigSize);
    headerSize = 16;
  } else if (size === 0) {
    size = end - offset;
  }
  if (size < headerSize || offset + size > end) return null;
  return { type, start: offset + headerSize, end: offset + size, next: offset + size };
}

function parseMp4HeaderDurationBox(buffer, start, end) {
  if (start + 4 > end) return null;
  const version = buffer[start];
  if (version === 0) {
    if (start + 20 > end) return null;
    const timescale = buffer.readUInt32BE(start + 12);
    const duration = buffer.readUInt32BE(start + 16);
    if (timescale === 0 || duration === 0 || duration === 0xffffffff) return null;
    return duration / timescale;
  }
  if (version === 1) {
    if (start + 32 > end) return null;
    const timescale = buffer.readUInt32BE(start + 20);
    const duration = buffer.readBigUInt64BE(start + 24);
    if (timescale === 0 || duration === 0n || duration === 0xffffffffffffffffn) return null;
    return Number(duration) / timescale;
  }
  return null;
}

function parseMp4ContainerDurations(buffer, start, end, depth = 0) {
  if (depth > 8) return [];
  const durations = [];
  let offset = start;
  while (offset + 8 <= end) {
    const box = readMp4BoxHeader(buffer, offset, end);
    if (!box) break;
    if (box.type === "mvhd" || box.type === "mdhd") {
      const dur = parseMp4HeaderDurationBox(buffer, box.start, box.end);
      if (dur !== null && Number.isFinite(dur) && dur > 0) {
        durations.push(dur);
      }
    } else if (box.type === "moov" || box.type === "trak" || box.type === "mdia") {
      durations.push(...parseMp4ContainerDurations(buffer, box.start, box.end, depth + 1));
    }
    if (box.next <= offset) break;
    offset = box.next;
  }
  return durations;
}

function parseMp4Duration(buffer) {
  if (buffer.length < 12) {
    throw createAudioValidationError("音频文件头与 MP4/M4A 格式不匹配");
  }
  const firstBox = readMp4BoxHeader(buffer, 0, buffer.length);
  if (!firstBox || firstBox.type !== "ftyp") {
    throw createAudioValidationError("音频文件头与 MP4/M4A 格式不匹配");
  }

  const durations = parseMp4ContainerDurations(buffer, 0, buffer.length, 0);
  if (durations.length === 0) {
    throw createAudioValidationError("无法解析 MP4/M4A 音频时长头");
  }
  return Math.max(...durations);
}

function readEbmlVint(buffer, offset, end, keepMarker = false) {
  if (offset >= end) return null;
  const first = buffer[offset];
  if (first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > end) return null;
  let value = keepMarker ? first : first & (mask - 1);
  let allOnes = !keepMarker && value === mask - 1;
  for (let i = 1; i < length; i += 1) {
    const b = buffer[offset + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }
  return { value: allOnes ? null : value, length };
}

function readEbmlUint(buffer, start, size) {
  if (size <= 0 || size > 8 || start + size > buffer.length) return null;
  let val = 0;
  for (let i = 0; i < size; i += 1) {
    val = val * 256 + buffer[start + i];
  }
  return val;
}

function readEbmlFloat(buffer, start, size) {
  if (start + size > buffer.length) return null;
  if (size === 4) return buffer.readFloatBE(start);
  if (size === 8) return buffer.readDoubleBE(start);
  return null;
}

function parseWebmDuration(buffer) {
  if (
    buffer.length < 16 ||
    buffer[0] !== 0x1a ||
    buffer[1] !== 0x45 ||
    buffer[2] !== 0xdf ||
    buffer[3] !== 0xa3
  ) {
    throw createAudioValidationError("音频文件头与 WebM 格式不匹配");
  }

  let timestampScale = 1_000_000; // default 1ms in ns
  let infoDurationTicks = null;
  let maxClusterEndTicks = null;

  const parseInfo = (start, end) => {
    let pos = start;
    while (pos < end) {
      const id = readEbmlVint(buffer, pos, end, true);
      if (!id) break;
      pos += id.length;
      const size = readEbmlVint(buffer, pos, end, false);
      if (!size || size.value === null) break;
      pos += size.length;
      const dataEnd = Math.min(end, pos + size.value);
      if (id.value === 0x2ad7b1) {
        const scale = readEbmlUint(buffer, pos, dataEnd - pos);
        if (scale && scale > 0) timestampScale = scale;
      } else if (id.value === 0x4489) {
        const dur = readEbmlFloat(buffer, pos, dataEnd - pos);
        if (dur !== null && Number.isFinite(dur) && dur > 0) {
          infoDurationTicks = dur;
        }
      }
      pos = dataEnd;
    }
  };

  const parseCluster = (start, end) => {
    let pos = start;
    let clusterTs = 0;
    let maxRelTs = 0;
    let sawBlock = false;
    while (pos < end) {
      const id = readEbmlVint(buffer, pos, end, true);
      if (!id) break;
      pos += id.length;
      const size = readEbmlVint(buffer, pos, end, false);
      if (!size) break;
      pos += size.length;
      const elemEnd = size.value === null ? end : Math.min(end, pos + size.value);
      if (id.value === 0xe7) {
        const ts = readEbmlUint(buffer, pos, elemEnd - pos);
        if (ts !== null) clusterTs = ts;
      } else if (id.value === 0xa3 || id.value === 0xa1) {
        const track = readEbmlVint(buffer, pos, elemEnd, false);
        if (track && pos + track.length + 2 <= elemEnd) {
          const relTs = buffer.readInt16BE(pos + track.length);
          if (relTs > maxRelTs) maxRelTs = relTs;
          sawBlock = true;
        }
      } else if (id.value === 0xa0) {
        // BlockGroup: scan children for Block (0xA1)
        let bgPos = pos;
        while (bgPos < elemEnd) {
          const bgId = readEbmlVint(buffer, bgPos, elemEnd, true);
          if (!bgId) break;
          bgPos += bgId.length;
          const bgSize = readEbmlVint(buffer, bgPos, elemEnd, false);
          if (!bgSize || bgSize.value === null) break;
          bgPos += bgSize.length;
          const bgEnd = Math.min(elemEnd, bgPos + bgSize.value);
          if (bgId.value === 0xa1) {
            const track = readEbmlVint(buffer, bgPos, bgEnd, false);
            if (track && bgPos + track.length + 2 <= bgEnd) {
              const relTs = buffer.readInt16BE(bgPos + track.length);
              if (relTs > maxRelTs) maxRelTs = relTs;
              sawBlock = true;
            }
          }
          bgPos = bgEnd;
        }
      }
      if (elemEnd <= pos) break;
      pos = elemEnd;
    }
    if (sawBlock || clusterTs > 0) {
      const candidate = clusterTs + Math.max(0, maxRelTs);
      if (maxClusterEndTicks === null || candidate > maxClusterEndTicks) {
        maxClusterEndTicks = candidate;
      }
    }
  };

  let pos = 0;
  let elements = 0;
  while (pos < buffer.length && elements < 50_000) {
    elements += 1;
    const id = readEbmlVint(buffer, pos, buffer.length, true);
    if (!id) break;
    pos += id.length;
    const size = readEbmlVint(buffer, pos, buffer.length, false);
    if (!size) break;
    pos += size.length;
    const elemEnd = size.value === null ? buffer.length : Math.min(buffer.length, pos + size.value);

    if (id.value === 0x18538067) {
      // Segment: walk top-level children
      let segPos = pos;
      let segElements = 0;
      while (segPos < elemEnd && segElements < 50_000) {
        segElements += 1;
        const childId = readEbmlVint(buffer, segPos, elemEnd, true);
        if (!childId) break;
        segPos += childId.length;
        const childSize = readEbmlVint(buffer, segPos, elemEnd, false);
        if (!childSize) break;
        segPos += childSize.length;
        const childEnd =
          childSize.value === null ? elemEnd : Math.min(elemEnd, segPos + childSize.value);
        if (childId.value === 0x1549a966) {
          parseInfo(segPos, childEnd);
        } else if (childId.value === 0x1f43b675) {
          parseCluster(segPos, childEnd);
        }
        if (childEnd <= segPos) break;
        segPos = childEnd;
      }
      break;
    }
    if (elemEnd <= pos) break;
    pos = elemEnd;
  }

  const infoSec = infoDurationTicks !== null ? (infoDurationTicks * timestampScale) / 1e9 : 0;
  const clusterSec = maxClusterEndTicks !== null ? (maxClusterEndTicks * timestampScale) / 1e9 : 0;
  const durationSec = Math.max(infoSec, clusterSec);
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw createAudioValidationError("无法解析 WebM 音频时长头");
  }
  return durationSec;
}

const MPEG_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MPEG_BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const MPEG_SAMPLE_RATES = {
  3: [44_100, 48_000, 32_000], // MPEG 1
  2: [22_050, 24_000, 16_000], // MPEG 2
  0: [11_025, 12_000, 8_000], // MPEG 2.5
};

function parseMpegFrameHeader(buffer, offset) {
  if (offset + 4 > buffer.length) return null;
  const b0 = buffer[offset];
  const b1 = buffer[offset + 1];
  const b2 = buffer[offset + 2];
  const b3 = buffer[offset + 3];
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return null;

  const versionBits = (b1 >> 3) & 0x03;
  const layerBits = (b1 >> 1) & 0x03;
  const bitrateIdx = (b2 >> 4) & 0x0f;
  const sampleRateIdx = (b2 >> 2) & 0x03;
  const padding = (b2 >> 1) & 0x01;
  const channelMode = (b3 >> 6) & 0x03;

  // Support Layer III (MP3, layerBits === 1)
  if (versionBits === 1 || layerBits !== 1) return null;
  if (bitrateIdx === 0 || bitrateIdx === 15 || sampleRateIdx === 3) return null;

  const sampleRate = MPEG_SAMPLE_RATES[versionBits]?.[sampleRateIdx];
  const bitrateKbps =
    versionBits === 3 ? MPEG_BITRATES_V1_L3[bitrateIdx] : MPEG_BITRATES_V2_L3[bitrateIdx];
  if (!sampleRate || !bitrateKbps) return null;

  const samplesPerFrame = versionBits === 3 ? 1152 : 576;
  const coeff = versionBits === 3 ? 144_000 : 72_000;
  const frameLength = Math.floor((coeff * bitrateKbps) / sampleRate) + padding;
  if (frameLength < 4) return null;

  return { versionBits, sampleRate, samplesPerFrame, frameLength, channelMode };
}

function parseMp3Duration(buffer) {
  if (buffer.length < 4) {
    throw createAudioValidationError("音频文件头与 MP3 格式不匹配");
  }

  let offset = 0;
  if (buffer.length >= 10 && buffer.toString("ascii", 0, 3) === "ID3") {
    const flags = buffer[5];
    const tagSize =
      ((buffer[6] & 0x7f) << 21) |
      ((buffer[7] & 0x7f) << 14) |
      ((buffer[8] & 0x7f) << 7) |
      (buffer[9] & 0x7f);
    offset = 10 + tagSize + (flags & 0x10 ? 10 : 0);
  }

  const firstFrame = parseMpegFrameHeader(buffer, offset);
  if (!firstFrame) {
    throw createAudioValidationError("音频文件头与 MP3 格式不匹配");
  }

  let vbrDurationSec = 0;
  const sideInfoSize =
    firstFrame.versionBits === 3
      ? firstFrame.channelMode === 3
        ? 17
        : 32
      : firstFrame.channelMode === 3
        ? 9
        : 17;
  const xingOffset = offset + 4 + sideInfoSize;
  if (xingOffset + 12 <= buffer.length) {
    const tag = buffer.toString("ascii", xingOffset, xingOffset + 4);
    if (tag === "Xing" || tag === "Info") {
      const xingFlags = buffer.readUInt32BE(xingOffset + 4);
      if (xingFlags & 0x01) {
        const totalFrames = buffer.readUInt32BE(xingOffset + 8);
        if (totalFrames > 0) {
          vbrDurationSec = (totalFrames * firstFrame.samplesPerFrame) / firstFrame.sampleRate;
        }
      }
    }
  }

  let scannedDurationSec = 0;
  let frames = 0;
  let cursor = offset;
  while (cursor + 4 <= buffer.length && frames < 100_000) {
    const frame = parseMpegFrameHeader(buffer, cursor);
    if (!frame) break;
    scannedDurationSec += frame.samplesPerFrame / frame.sampleRate;
    frames += 1;
    cursor += frame.frameLength;
  }

  const durationSec = Math.max(vbrDurationSec, scannedDurationSec);
  if (frames === 0 || !Number.isFinite(durationSec) || durationSec <= 0) {
    throw createAudioValidationError("无法解析 MP3 音频时长头");
  }
  return durationSec;
}

/**
 * Validates that an uploaded audio buffer's magic bytes match its declared MIME type
 * and parses its actual duration in seconds from container headers (pure JS, no ffmpeg).
 */
export function inspectAudioBuffer(buffer, declaredMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw createAudioValidationError("请上传有效音频文件");
  }
  const family = getAudioContainerFamily(declaredMime);
  if (!family) {
    throw createAudioValidationError(
      "音频仅支持 audio/mp4、audio/webm、audio/ogg、audio/wav 或 audio/mpeg 格式",
    );
  }

  let durationSec = 0;
  if (family === "wav") {
    durationSec = parseWavDuration(buffer);
  } else if (family === "ogg") {
    durationSec = parseOggDuration(buffer);
  } else if (family === "mp4") {
    durationSec = parseMp4Duration(buffer);
  } else if (family === "webm") {
    durationSec = parseWebmDuration(buffer);
  } else if (family === "mp3") {
    durationSec = parseMp3Duration(buffer);
  }

  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw createAudioValidationError("无法解析音频时长，请重新录制后上传");
  }

  return { container: family, durationSec };
}
