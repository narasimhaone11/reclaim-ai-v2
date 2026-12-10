/**
 * Strips EXIF / GPS / XMP / comment metadata segments from JPEG and PNG images server-side
 * as defense-in-depth alongside browser canvas re-encoding.
 */
export function stripImageMetadataServerSide(
  buffer: Buffer,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
): Buffer {
  if (mimeType === 'image/jpeg') {
    return stripJpegMetadata(buffer);
  }
  if (mimeType === 'image/png') {
    return stripPngMetadata(buffer);
  }
  // WebP chunks: strip EXIF/XMP chunks if present in RIFF container
  return stripWebpMetadata(buffer);
}

function stripJpegMetadata(buf: Buffer): Buffer {
  if (buf.byteLength < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return buf;
  }

  const chunks: Buffer[] = [buf.subarray(0, 2)]; // SOI (0xFFD8)
  let offset = 2;

  while (offset + 1 < buf.byteLength) {
    if (buf[offset] !== 0xff) {
      // Entropy-coded scan data or trailing bytes: preserve verbatim
      chunks.push(buf.subarray(offset));
      return Buffer.concat(chunks);
    }

    // Skip fill bytes 0xFF
    while (offset < buf.byteLength && buf[offset] === 0xff) {
      offset++;
    }
    if (offset >= buf.byteLength) break;

    const marker = buf[offset];
    offset++;

    // EOI (0xD9) or standalone restart markers (0xD0..0xD7, 0x01)
    if (marker === 0xd9) {
      chunks.push(Buffer.from([0xff, 0xd9]));
      return Buffer.concat(chunks);
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      chunks.push(Buffer.from([0xff, marker]));
      continue;
    }

    // SOS (Start of Scan, 0xDA): remainder is compressed scan stream + EOI
    if (marker === 0xda) {
      chunks.push(buf.subarray(offset - 2));
      return Buffer.concat(chunks);
    }

    if (offset + 2 > buf.byteLength) {
      chunks.push(buf.subarray(offset - 2));
      return Buffer.concat(chunks);
    }

    const segmentLength = buf.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > buf.byteLength) {
      chunks.push(buf.subarray(offset - 2));
      return Buffer.concat(chunks);
    }

    // Strip APP1 (EXIF/XMP: 0xE1), APP2-APP15 except ICC/Adobe if needed, and COM (0xFE).
    // Preserve APP0 (JFIF: 0xE0) and essential quantization/Huffman/SOF markers.
    const shouldStrip =
      marker === 0xe1 ||
      (marker >= 0xe3 && marker <= 0xef) ||
      marker === 0xfe;

    if (!shouldStrip) {
      chunks.push(buf.subarray(offset - 2, offset + segmentLength));
    }

    offset += segmentLength;
  }

  return Buffer.concat(chunks);
}

function stripPngMetadata(buf: Buffer): Buffer {
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.byteLength < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    return buf;
  }

  const STRIP_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);
  const out: Buffer[] = [buf.subarray(0, 8)];
  let offset = 8;

  while (offset + 12 <= buf.byteLength) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const totalLen = 12 + length;

    if (length < 0 || offset + totalLen > buf.byteLength) {
      return buf;
    }

    if (!STRIP_CHUNKS.has(type)) {
      out.push(buf.subarray(offset, offset + totalLen));
    }

    offset += totalLen;
    if (type === 'IEND') break;
  }

  return Buffer.concat(out);
}

function stripWebpMetadata(buf: Buffer): Buffer {
  if (
    buf.byteLength < 12 ||
    buf.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    buf.subarray(8, 12).toString('ascii') !== 'WEBP'
  ) {
    return buf;
  }

  const STRIP_CHUNKS = new Set(['EXIF', 'XMP ']);
  const chunks: Buffer[] = [];
  let offset = 12;

  while (offset + 8 <= buf.byteLength) {
    const fourCC = buf.subarray(offset, offset + 4).toString('ascii');
    const chunkSize = buf.readUInt32LE(offset + 4);
    const paddedSize = chunkSize + (chunkSize % 2);
    const totalLen = 8 + paddedSize;

    if (offset + totalLen > buf.byteLength) {
      return buf;
    }

    if (!STRIP_CHUNKS.has(fourCC)) {
      chunks.push(buf.subarray(offset, offset + totalLen));
    }
    offset += totalLen;
  }

  const payload = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(4 + payload.byteLength, 4);
  header.write('WEBP', 8, 'ascii');
  return Buffer.concat([header, payload]);
}
