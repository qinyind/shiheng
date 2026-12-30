/**
 * Binary image signature (magic-byte) verification and zero-dependency EXIF/metadata stripping
 * for JPEG, PNG, and WebP uploads before base64 encoding or upstream AI forwarding.
 */

const PNG_PREFIX = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const PNG_FULL_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_STRIPPED_CHUNKS = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME"]);
const WEBP_STRIPPED_CHUNKS = new Set(["EXIF", "XMP "]);

/**
 * Inspects file magic bytes to detect JPEG, PNG, or WebP.
 * Returns the canonical MIME type or null if unrecognized.
 */
export function detectImageMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;

  // JPEG: SOI (FF D8) followed by marker introducer (FF) or valid EOI trailer (FF D9)
  if (
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    (buffer[2] === 0xff ||
      (buffer[buffer.length - 2] === 0xff && buffer[buffer.length - 1] === 0xd9))
  ) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 (\x89PNG)
  if (buffer.subarray(0, 4).equals(PNG_PREFIX)) {
    return "image/png";
  }

  // WebP: RIFF <4-byte size> WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  return null;
}

/**
 * Strips EXIF (APP1), IPTC (APP13), and COM segments from a JPEG buffer.
 * Safely preserves non-metadata markers and falls back to the remaining bytes
 * if the buffer is a minimal synthetic header.
 */
export function stripJpegMetadata(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return buffer;
  }

  const out = [buffer.subarray(0, 2)]; // SOI
  let offset = 2;
  let strippedAny = false;

  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) {
      // Unexpected non-marker byte before SOS; keep remainder verbatim
      out.push(buffer.subarray(offset));
      break;
    }

    // Skip optional fill 0xFF bytes
    let markerPos = offset;
    while (markerPos < buffer.length && buffer[markerPos] === 0xff) {
      markerPos += 1;
    }
    if (markerPos >= buffer.length) {
      out.push(buffer.subarray(offset));
      break;
    }

    const marker = buffer[markerPos];
    // Start of Scan (0xDA) or End of Image (0xD9): copy remainder verbatim
    if (marker === 0xda || marker === 0xd9) {
      out.push(buffer.subarray(offset));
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
      out.push(buffer.subarray(offset));
      break;
    }
    const segLen = buffer.readUInt16BE(markerPos + 1);
    const segEnd = markerPos + 1 + segLen;
    if (segLen < 2 || segEnd > buffer.length) {
      out.push(buffer.subarray(offset));
      break;
    }

    // Strip APP1 (0xE1: EXIF/XMP), APP13 (0xED: IPTC/Photoshop), COM (0xFE: comment)
    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) {
      strippedAny = true;
    } else {
      out.push(buffer.subarray(offset, segEnd));
    }
    offset = segEnd;
  }

  return strippedAny ? Buffer.concat(out) : buffer;
}

/**
 * Strips EXIF and text metadata chunks (eXIf, tEXt, iTXt, zTXt, tIME) from a PNG buffer.
 */
export function stripPngMetadata(buffer) {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 20 ||
    !buffer.subarray(0, 8).equals(PNG_FULL_SIGNATURE)
  ) {
    return buffer;
  }

  const out = [buffer.subarray(0, 8)];
  let offset = 8;
  let strippedAny = false;

  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > buffer.length) {
      return buffer;
    }

    if (PNG_STRIPPED_CHUNKS.has(type)) {
      strippedAny = true;
    } else {
      out.push(buffer.subarray(offset, chunkEnd));
    }
    offset = chunkEnd;
    if (type === "IEND") break;
  }

  return strippedAny ? Buffer.concat(out) : buffer;
}

/**
 * Strips EXIF and XMP chunks from a WebP RIFF container and updates VP8X flags and RIFF length.
 */
export function stripWebpMetadata(buffer) {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 20 ||
    buffer.subarray(0, 4).toString("ascii") !== "RIFF" ||
    buffer.subarray(8, 12).toString("ascii") !== "WEBP"
  ) {
    return buffer;
  }

  const chunks = [];
  let offset = 12;
  let strippedExif = false;
  let strippedXmp = false;

  while (offset + 8 <= buffer.length) {
    const fourCC = buffer.subarray(offset, offset + 4).toString("ascii");
    const size = buffer.readUInt32LE(offset + 4);
    const paddedSize = size + (size % 2);
    const chunkEnd = offset + 8 + paddedSize;
    if (chunkEnd > buffer.length) {
      return buffer;
    }

    if (WEBP_STRIPPED_CHUNKS.has(fourCC)) {
      if (fourCC === "EXIF") strippedExif = true;
      if (fourCC === "XMP ") strippedXmp = true;
    } else {
      chunks.push({ fourCC, bytes: Buffer.from(buffer.subarray(offset, chunkEnd)) });
    }
    offset = chunkEnd;
  }

  if (!strippedExif && !strippedXmp) return buffer;

  // Clear EXIF (bit 3 = 0x08) and/or XMP (bit 2 = 0x04) flags in VP8X chunk if present
  for (const chunk of chunks) {
    if (chunk.fourCC === "VP8X" && chunk.bytes.length >= 12) {
      let flags = chunk.bytes[8];
      if (strippedExif) flags &= ~0x08;
      if (strippedXmp) flags &= ~0x04;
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
      return buffer;
  }
}

/**
 * Verifies uploaded image buffer magic bytes match a supported image type (and declared MIME),
 * strips EXIF/metadata, and returns clean image bytes. Throws an Error with statusCode = 400 on failure.
 */
export function validateAndSanitizeImageBuffer(buffer, declaredMime = "") {
  const detectedMime = detectImageMime(buffer);
  if (!detectedMime) {
    const err = new Error("图片文件内容无效或已损坏，请上传真实 JPEG、PNG 或 WebP 图片");
    err.code = "INVALID_IMAGE_SIGNATURE";
    err.statusCode = 400;
    throw err;
  }
  const normalizedDeclared = String(declaredMime || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (normalizedDeclared && normalizedDeclared !== detectedMime) {
    const err = new Error("图片文件内容与声明格式不一致，请上传真实 JPEG、PNG 或 WebP 图片");
    err.code = "IMAGE_MIME_MISMATCH";
    err.statusCode = 400;
    throw err;
  }
  const cleanBuffer = stripImageMetadata(buffer, detectedMime);
  return { buffer: cleanBuffer, mime: detectedMime };
}
