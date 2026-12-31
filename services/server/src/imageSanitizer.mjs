/**
 * Binary image signature (magic-byte) verification and zero-dependency EXIF/metadata stripping
 * for JPEG, PNG, and WebP uploads before base64 encoding or upstream AI forwarding.
 */

const PNG_FULL_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_STRIPPED_CHUNKS = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME", "iCCP"]);
const PNG_CHUNK_TYPE_RE = /^[A-Za-z]{4}$/;
const WEBP_STRIPPED_CHUNKS = new Set(["EXIF", "XMP ", "ICCP"]);
const WEBP_IMAGE_CHUNKS = new Set(["VP8 ", "VP8L", "VP8X"]);

function createInvalidImageError(
  message = "图片文件结构无效或已损坏，请上传真实 JPEG、PNG 或 WebP 图片",
  code = "INVALID_IMAGE_STRUCTURE",
) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = 400;
  return err;
}

/**
 * Inspects file magic bytes to detect JPEG, PNG, or WebP.
 * Returns the canonical MIME type or null if unrecognized.
 */
export function detectImageMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;

  // JPEG: SOI (FF D8) immediately followed by marker introducer (FF)
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: full 8-byte signature (89 50 4E 47 0D 0A 1A 0A)
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_FULL_SIGNATURE)) {
    return "image/png";
  }

  // WebP: 12-byte RIFF <4-byte size> WEBP header + at least one 8-byte chunk header (min 20 bytes)
  if (
    buffer.length >= 20 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  return null;
}

/**
 * Strips all non-APP0 application segments (APP1..APP15) and COM segments from a JPEG buffer,
 * drops any trailing bytes after EOI, and fails closed with HTTP 400 on malformed structure.
 */
export function stripJpegMetadata(buffer) {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 4 ||
    buffer[0] !== 0xff ||
    buffer[1] !== 0xd8 ||
    buffer[2] !== 0xff
  ) {
    throw createInvalidImageError("JPEG 图片文件头无效或已损坏，请重新上传真实图片");
  }

  const out = [buffer.subarray(0, 2)]; // SOI
  let offset = 2;
  let modified = false;
  let sawSos = false;
  let sawEoi = false;

  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) {
      throw createInvalidImageError("JPEG 图片结构损坏（包含非法非标记字节），请重新上传真实图片");
    }

    // Skip optional fill 0xFF bytes
    let markerPos = offset;
    while (markerPos < buffer.length && buffer[markerPos] === 0xff) {
      markerPos += 1;
    }
    if (markerPos >= buffer.length) {
      throw createInvalidImageError("JPEG 图片标记截断，请重新上传真实图片");
    }

    const marker = buffer[markerPos];
    if (marker === 0x00 || marker === 0xd8) {
      throw createInvalidImageError("JPEG 图片包含非法标记，请重新上传真实图片");
    }

    // End of Image (0xD9): requires prior SOS; drop any trailing bytes after EOI
    if (marker === 0xd9) {
      if (!sawSos) {
        throw createInvalidImageError("JPEG 图片缺少扫描数据段，请重新上传真实图片");
      }
      out.push(buffer.subarray(offset, markerPos + 1));
      if (markerPos + 1 < buffer.length) {
        modified = true;
      }
      sawEoi = true;
      break;
    }

    // Standalone markers without length payload (RST0..RST7, TEM)
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      out.push(buffer.subarray(offset, markerPos + 1));
      offset = markerPos + 1;
      continue;
    }

    // Segment with 2-byte big-endian length (includes the 2 length bytes)
    if (markerPos + 2 >= buffer.length) {
      throw createInvalidImageError("JPEG 图片段长度截断，请重新上传真实图片");
    }
    const segLen = buffer.readUInt16BE(markerPos + 1);
    const segEnd = markerPos + 1 + segLen;
    if (segLen < 2 || segEnd > buffer.length) {
      throw createInvalidImageError("JPEG 图片段长度无效或超出文件范围，请重新上传真实图片");
    }

    // Start of Scan (0xDA): validate SOS header and scan entropy-coded data until next marker
    if (marker === 0xda) {
      sawSos = true;
      let scanPos = segEnd;
      let foundNextMarker = false;
      while (scanPos < buffer.length) {
        if (buffer[scanPos] !== 0xff) {
          scanPos += 1;
          continue;
        }
        if (scanPos + 1 >= buffer.length) {
          throw createInvalidImageError("JPEG 图片扫描数据截断，缺少结束标记，请重新上传真实图片");
        }
        if (buffer[scanPos + 1] === 0x00) {
          // Byte-stuffed literal 0xFF inside entropy-coded data
          scanPos += 2;
          continue;
        }
        // Skip optional fill 0xFF bytes before marker
        let nextMarkerPos = scanPos + 1;
        while (nextMarkerPos < buffer.length && buffer[nextMarkerPos] === 0xff) {
          nextMarkerPos += 1;
        }
        if (nextMarkerPos >= buffer.length) {
          throw createInvalidImageError("JPEG 图片扫描数据截断，缺少结束标记，请重新上传真实图片");
        }
        const nextMarker = buffer[nextMarkerPos];
        if (nextMarker === 0x00) {
          scanPos = nextMarkerPos + 1;
          continue;
        }
        if (nextMarker >= 0xd0 && nextMarker <= 0xd7) {
          // Restart marker RST0..RST7 inside entropy-coded scan
          scanPos = nextMarkerPos + 1;
          continue;
        }
        // Next structural marker (e.g., EOI 0xD9, or another DHT/SOS in progressive JPEG)
        out.push(buffer.subarray(offset, scanPos));
        offset = scanPos;
        foundNextMarker = true;
        break;
      }
      if (!foundNextMarker) {
        throw createInvalidImageError("JPEG 图片缺少结束标记，请重新上传真实图片");
      }
      continue;
    }

    // Keep only APP0 (0xE0) among application segments; strip APP1..APP15 (0xE1..0xEF) and COM (0xFE)
    if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) {
      modified = true;
    } else {
      out.push(buffer.subarray(offset, segEnd));
    }
    offset = segEnd;
  }

  if (!sawSos || !sawEoi) {
    throw createInvalidImageError("JPEG 图片缺少必要扫描或结束标记，请重新上传真实图片");
  }

  return modified ? Buffer.concat(out) : buffer;
}

/**
 * Strips metadata chunks (eXIf, tEXt, iTXt, zTXt, tIME, iCCP) from a PNG buffer,
 * drops trailing bytes after IEND, and fails closed with HTTP 400 on malformed structure.
 */
export function stripPngMetadata(buffer) {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 8 ||
    !buffer.subarray(0, 8).equals(PNG_FULL_SIGNATURE)
  ) {
    throw createInvalidImageError("PNG 图片文件签名无效或已损坏，请重新上传真实图片");
  }

  const out = [buffer.subarray(0, 8)];
  let offset = 8;
  let chunkIndex = 0;
  let modified = false;
  let sawIend = false;

  while (offset < buffer.length) {
    if (offset + 12 > buffer.length) {
      throw createInvalidImageError("PNG 图片数据块头截断，请重新上传真实图片");
    }
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    if (!PNG_CHUNK_TYPE_RE.test(type) || length > 0x7fffffff) {
      throw createInvalidImageError("PNG 图片数据块格式无效，请重新上传真实图片");
    }
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > buffer.length) {
      throw createInvalidImageError("PNG 图片数据块截断或损坏，请重新上传真实图片");
    }

    if (chunkIndex === 0 && (type !== "IHDR" || length !== 13)) {
      throw createInvalidImageError("PNG 图片缺少有效 IHDR 头块，请重新上传真实图片");
    }
    chunkIndex += 1;

    if (type === "IEND") {
      if (length !== 0) {
        throw createInvalidImageError("PNG 图片 IEND 结束块无效，请重新上传真实图片");
      }
      out.push(buffer.subarray(offset, chunkEnd));
      sawIend = true;
      if (chunkEnd < buffer.length) {
        modified = true;
      }
      break;
    }

    if (PNG_STRIPPED_CHUNKS.has(type)) {
      modified = true;
    } else {
      out.push(buffer.subarray(offset, chunkEnd));
    }
    offset = chunkEnd;
  }

  if (!sawIend) {
    throw createInvalidImageError("PNG 图片缺少 IEND 结束块，请重新上传真实图片");
  }

  return modified ? Buffer.concat(out) : buffer;
}

/**
 * Strips EXIF, XMP, and ICCP chunks from a WebP RIFF container, updates VP8X flags and RIFF length,
 * and fails closed with HTTP 400 on malformed structure.
 */
export function stripWebpMetadata(buffer) {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 20 ||
    buffer.subarray(0, 4).toString("ascii") !== "RIFF" ||
    buffer.subarray(8, 12).toString("ascii") !== "WEBP"
  ) {
    throw createInvalidImageError("WebP 图片文件头无效或已损坏，请重新上传真实图片");
  }

  const riffSize = buffer.readUInt32LE(4);
  if (riffSize < 12 || 8 + riffSize !== buffer.length) {
    throw createInvalidImageError("WebP 图片 RIFF 容器长度无效或已截断，请重新上传真实图片");
  }

  const chunks = [];
  let offset = 12;
  let hasImageChunk = false;
  let strippedExif = false;
  let strippedXmp = false;
  let strippedIccp = false;

  while (offset < buffer.length) {
    if (offset + 8 > buffer.length) {
      throw createInvalidImageError("WebP 图片存在截断的数据块头，请重新上传真实图片");
    }
    const fourCC = buffer.subarray(offset, offset + 4).toString("ascii");
    const size = buffer.readUInt32LE(offset + 4);
    const paddedSize = size + (size % 2);
    const chunkEnd = offset + 8 + paddedSize;
    if (chunkEnd > buffer.length) {
      throw createInvalidImageError("WebP 图片数据块截断或损坏，请重新上传真实图片");
    }
    if (fourCC === "VP8X" && size < 10) {
      throw createInvalidImageError("WebP 图片 VP8X 头块损坏，请重新上传真实图片");
    }

    if (WEBP_IMAGE_CHUNKS.has(fourCC)) {
      hasImageChunk = true;
    }

    if (WEBP_STRIPPED_CHUNKS.has(fourCC)) {
      if (fourCC === "EXIF") strippedExif = true;
      if (fourCC === "XMP ") strippedXmp = true;
      if (fourCC === "ICCP") strippedIccp = true;
    } else {
      chunks.push({ fourCC, bytes: Buffer.from(buffer.subarray(offset, chunkEnd)) });
    }
    offset = chunkEnd;
  }

  if (!hasImageChunk) {
    throw createInvalidImageError("WebP 图片缺少有效图像数据块，请重新上传真实图片");
  }

  if (!strippedExif && !strippedXmp && !strippedIccp) return buffer;

  // Clear EXIF (bit 3 = 0x08), XMP (bit 2 = 0x04), and/or ICCP (bit 5 = 0x20) flags in VP8X chunk if present
  for (const chunk of chunks) {
    if (chunk.fourCC === "VP8X" && chunk.bytes.length >= 12) {
      let flags = chunk.bytes[8];
      if (strippedExif) flags &= ~0x08;
      if (strippedXmp) flags &= ~0x04;
      if (strippedIccp) flags &= ~0x20;
      chunk.bytes[8] = flags;
    }
  }

  const body = Buffer.concat(chunks.map((c) => c.bytes));
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(4 + body.length, 4);
  header.write("WEBP", 8, "ascii");
  return Buffer.concat([header, body]);
}

export function stripImageMetadata(buffer, mime) {
  switch (mime) {
    case "image/jpeg":
      return stripJpegMetadata(buffer);
    case "image/png":
      return stripPngMetadata(buffer);
    case "image/webp":
      return stripWebpMetadata(buffer);
    default:
      throw createInvalidImageError(
        "图片文件内容无效或已损坏，请上传真实 JPEG、PNG 或 WebP 图片",
        "INVALID_IMAGE_SIGNATURE",
      );
  }
}

/**
 * Verifies uploaded image buffer magic bytes match a supported image type (and declared MIME),
 * validates container structure fail-closed, strips EXIF/metadata, and returns clean image bytes.
 * Throws an Error with statusCode = 400 on failure.
 */
export function validateAndSanitizeImageBuffer(buffer, declaredMime = "") {
  const detectedMime = detectImageMime(buffer);
  if (!detectedMime) {
    throw createInvalidImageError(
      "图片文件内容无效或已损坏，请上传真实 JPEG、PNG 或 WebP 图片",
      "INVALID_IMAGE_SIGNATURE",
    );
  }
  const normalizedDeclared = String(declaredMime || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (normalizedDeclared && normalizedDeclared !== detectedMime) {
    throw createInvalidImageError(
      "图片文件内容与声明格式不一致，请上传真实 JPEG、PNG 或 WebP 图片",
      "IMAGE_MIME_MISMATCH",
    );
  }
  const cleanBuffer = stripImageMetadata(buffer, detectedMime);
  return { buffer: cleanBuffer, mime: detectedMime };
}
