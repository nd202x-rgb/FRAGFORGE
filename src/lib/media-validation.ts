import "server-only";

export interface ValidatedMedia {
  extension: string;
  contentType: string;
  width?: number;
  height?: number;
}

function crc32(bytes: Uint8Array, start: number, length: number): number {
  let crc = 0xffffffff;
  for (let index = start; index < start + length; index += 1) {
    crc ^= bytes[index];
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.slice(start, start + length));
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33 || !signature.every((byte, index) => bytes[index] === byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || ascii(bytes, 12, 4) !== "IHDR") return null;
  if (crc32(bytes, 12, 17) !== view.getUint32(29)) return null;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const iend = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
  if (!bytes.slice(-12).every((byte, index) => byte === iend[index])) return null;
  return width > 0 && height > 0 ? { width, height } : null;
}

function jpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 6 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) return null;
    const isStart = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
    if (isStart) {
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += length;
  }
  return null;
}

function webpDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) + 8 !== bytes.length) return null;
  const chunk = ascii(bytes, 12, 4);
  if (chunk === "VP8X") return { width: 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16), height: 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16) };
  if (chunk === "VP8 ") {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    return { width: (bytes[26] | (bytes[27] << 8)) & 0x3fff, height: (bytes[28] | (bytes[29] << 8)) & 0x3fff };
  }
  if (chunk === "VP8L" && bytes[20] === 0x2f) {
    const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return null;
}

function gifDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 14 || !["GIF87a", "GIF89a"].includes(ascii(bytes, 0, 6))) return null;
  if (bytes[bytes.length - 1] !== 0x3b) return null;
  const width = bytes[6] | (bytes[7] << 8);
  const height = bytes[8] | (bytes[9] << 8);
  return width > 0 && height > 0 ? { width, height } : null;
}

export function validateImageBytes(bytes: Uint8Array): ValidatedMedia | null {
  const png = pngDimensions(bytes);
  const jpeg = png ? null : jpegDimensions(bytes);
  const webp = png || jpeg ? null : webpDimensions(bytes);
  const gif = png || jpeg || webp ? null : gifDimensions(bytes);
  const found = png
    ? { extension: "png", contentType: "image/png", ...png }
    : jpeg
      ? { extension: "jpg", contentType: "image/jpeg", ...jpeg }
      : webp
        ? { extension: "webp", contentType: "image/webp", ...webp }
        : gif
          ? { extension: "gif", contentType: "image/gif", ...gif }
          : null;
  if (!found || !found.width || !found.height) return null;
  if (found.width > 12000 || found.height > 12000 || found.width * found.height > 40_000_000) return null;
  return found;
}

/** Validate the complete set of chat media types from actual bytes/container structure. */
export function validateChatMediaBytes(bytes: Uint8Array): ValidatedMedia | null {
  const image = validateImageBytes(bytes);
  if (image) return image;
  if (bytes.length >= 12 && ascii(bytes, 4, 4) === "ftyp") {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const firstBoxSize = view.getUint32(0);
    const brand = ascii(bytes, 8, 4);
    if (firstBoxSize >= 8 && firstBoxSize <= bytes.length && /^(isom|iso2|mp41|mp42|avc1|M4V |M4A )/.test(brand)) {
      // Parse top-level ISO-BMFF box lengths rather than accepting any payload
      // with an ftyp prefix. A playable MP4 must contain a movie metadata box.
      let offset = 0;
      let hasMoov = false;
      let structurallyValid = true;
      while (offset + 8 <= bytes.length) {
        let size = view.getUint32(offset);
        const type = ascii(bytes, offset + 4, 4);
        let header = 8;
        if (size === 1) {
          if (offset + 16 > bytes.length) { structurallyValid = false; break; }
          const high = view.getUint32(offset + 8);
          const low = view.getUint32(offset + 12);
          size = high * 2 ** 32 + low;
          header = 16;
        } else if (size === 0) {
          size = bytes.length - offset;
        }
        if (size < header || offset + size > bytes.length) { structurallyValid = false; break; }
        if (type === "moov") hasMoov = true;
        offset += size;
        if (offset === bytes.length) break;
      }
      if (structurallyValid && hasMoov) return { extension: "mp4", contentType: "video/mp4" };
    }
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    const head = Buffer.from(bytes.slice(0, Math.min(bytes.length, 4096))).toString("latin1");
    if (head.includes("webm")) return { extension: "webm", contentType: "video/webm" };
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE") {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(4, true) + 8 <= bytes.length) return { extension: "wav", contentType: "audio/wav" };
  }
  if (bytes.length >= 4 && ascii(bytes, 0, 4) === "OggS") return { extension: "ogg", contentType: "audio/ogg" };
  if (bytes.length >= 3 && (ascii(bytes, 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))) return { extension: "mp3", contentType: "audio/mpeg" };
  if (bytes.length >= 8 && ascii(bytes, 0, 5) === "%PDF-") {
    const tail = ascii(bytes, Math.max(0, bytes.length - 1024), Math.min(1024, bytes.length));
    if (tail.includes("%%EOF")) return { extension: "pdf", contentType: "application/pdf" };
  }
  return null;
}
