import { randomBytes } from "node:crypto";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { requireAdminApi, apiErrorResponse } from "@/lib/shop/api";
import { persistentUploadsDirectory } from "@/lib/data-paths";
import { readBoundedMultipart } from "@/lib/http-upload";
import { boundedBodyErrorResponse } from "@/lib/http-body";

export const dynamic = "force-dynamic";

interface ValidatedImage {
  extension: ".jpg" | ".png" | ".webp";
  contentType: "image/jpeg" | "image/png" | "image/webp";
  width: number;
  height: number;
}

function crc32(bytes: Uint8Array, start: number, length: number): number {
  let crc = 0xffffffff;
  for (let index = start; index < start + length; index += 1) {
    crc ^= bytes[index];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33 || !signature.every((byte, index) => bytes[index] === byte)) return null;
  const declaredIhdrLength = new DataView(bytes.buffer, bytes.byteOffset + 8, 4).getUint32(0);
  const type = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (declaredIhdrLength !== 13 || type !== "IHDR") return null;
  const expectedCrc = new DataView(bytes.buffer, bytes.byteOffset + 29, 4).getUint32(0);
  if (crc32(bytes, 12, 17) !== expectedCrc) return null;
  const width = new DataView(bytes.buffer, bytes.byteOffset + 16, 4).getUint32(0);
  const height = new DataView(bytes.buffer, bytes.byteOffset + 20, 4).getUint32(0);
  // A valid PNG must terminate with an IEND chunk. This is structural image
  // validation rather than trusting a client-supplied MIME label.
  if (!bytes.slice(-12).every((byte, index) => byte === [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82][index])) return null;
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
    if (offset + 2 > bytes.length) return null;
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) return null;
    const isStartOfFrame =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isStartOfFrame) {
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += length;
  }
  return null;
}

function webpDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30) return null;
  if (String.fromCharCode(...bytes.slice(0, 4)) !== "RIFF" || String.fromCharCode(...bytes.slice(8, 12)) !== "WEBP") return null;
  const declaredSize = new DataView(bytes.buffer, bytes.byteOffset + 4, 4).getUint32(0, true) + 8;
  if (declaredSize !== bytes.length) return null;
  const chunk = String.fromCharCode(...bytes.slice(12, 16));
  if (chunk === "VP8X") {
    const width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
    const height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
    return width > 1 && height > 1 ? { width, height } : null;
  }
  if (chunk === "VP8 " && bytes.length >= 30) {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
    const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
    const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;
    return width > 1 && height > 1 ? { width, height } : null;
  }
  return null;
}

/** Validate actual image bytes and derive type/extension only from those bytes. */
function validateImage(bytes: Uint8Array): ValidatedImage | null {
  const png = pngDimensions(bytes);
  if (png) return { extension: ".png", contentType: "image/png", ...png };
  const jpeg = jpegDimensions(bytes);
  if (jpeg) return { extension: ".jpg", contentType: "image/jpeg", ...jpeg };
  const webp = webpDimensions(bytes);
  if (webp) return { extension: ".webp", contentType: "image/webp", ...webp };
  return null;
}

/**
 * Admin-owned product image upload. Files are written outside public source
 * control and served through the filename-only /uploads/products route.
 */
export async function POST(req: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    let form;
    try {
      form = await readBoundedMultipart(req, { maxBytes: 5 * 1024 * 1024 + 16 * 1024, timeoutMs: 10_000, maxFiles: 1 });
    } catch (error) {
      const bounded = boundedBodyErrorResponse(error);
      if (bounded) return NextResponse.json(await bounded.json(), { status: bounded.status });
      throw error;
    }
    const file = form.files.find((part) => part.fieldName === "file");
    if (!file || file.bytes.byteLength <= 0 || file.bytes.byteLength > 5 * 1024 * 1024) {
      return NextResponse.json({ error: "Image must be between 1 byte and 5 MB" }, { status: 400 });
    }
    const bytes = file.bytes;
    const validated = validateImage(bytes);
    if (!validated || validated.width > 12000 || validated.height > 12000) {
      return NextResponse.json({ error: "File bytes are not a valid JPEG, PNG or WebP image" }, { status: 400 });
    }
    const filename = `${Date.now().toString(36)}-${randomBytes(12).toString("hex")}${validated.extension}`;
    const directory = persistentUploadsDirectory("products");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700);
    await writeFile(path.join(directory, filename), bytes, { mode: 0o600 });
    return NextResponse.json({
      data: {
        url: `/uploads/products/${filename}`,
        bytes: file.bytes.byteLength,
        contentType: validated.contentType,
        width: validated.width,
        height: validated.height,
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
