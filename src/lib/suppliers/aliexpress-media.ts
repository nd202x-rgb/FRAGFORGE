import "server-only";

import { randomUUID } from "node:crypto";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { persistentUploadsDirectory } from "../data-paths";
import { validateImageBytes } from "../media-validation";
import { getAliExpressAdapterState, type AliExpressApiImageAsset } from "./aliexpress";

function assertAliExpressCdnImageUrl(value: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("Official API image URL is not an absolute HTTPS URL");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    !(host === "alicdn.com" || host.endsWith(".alicdn.com"))
  ) {
    throw new Error("Official API image URL is not on the expected AliExpress CDN; refusing uncontrolled media retrieval");
  }
  return parsed;
}

async function readImageResponseBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) throw new Error("Official API image exceeds the 5 MB controlled-copy limit");
    return bytes;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) throw new Error("Official API image exceeds the 5 MB controlled-copy limit");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Explicitly authorized controlled-copy image pipeline for official API imports.
 *
 * The marketplace CDN URL returned by the approved API is never stored as the
 * public image URL: public validation correctly rejects supplier marketplace
 * references. Instead, when and only when the owner has configured the complete
 * approved/validated API state plus ALIEXPRESS_IMAGE_STORAGE_AUTHORIZED=true as
 * an attestation of written storage/reuse permission, the server retrieves the
 * exact API-supplied asset over HTTPS, bounds the download, validates the real
 * image bytes, derives the extension from those bytes, and stores it in the
 * persistent owner-only product-upload root. The database then references only
 * the local `/uploads/products/...` copy while the exact remote asset URL stays
 * in the private provenance field for administrator review.
 */
async function removeControlledCopyUrl(url: string): Promise<void> {
  const match = /^\/uploads\/products\/([a-z0-9-]+\.(?:jpg|png|webp))$/i.exec(url);
  if (!match) return;
  const directory = persistentUploadsDirectory("products");
  const target = path.join(/* turbopackIgnore: true */ directory, match[1]);
  if (path.dirname(target) !== directory) return;
  await rm(target, { force: true }).catch(() => undefined);
}

/** Best-effort cleanup when draft database creation fails after controlled copying. */
export async function discardCopiedAliExpressApiImages(images: AliExpressApiImageAsset[]): Promise<void> {
  await Promise.all(images.map((image) => removeControlledCopyUrl(image.url)));
}

export async function copyAuthorizedAliExpressApiImages(
  images: AliExpressApiImageAsset[],
): Promise<AliExpressApiImageAsset[]> {
  if (images.length === 0) return [];
  const state = getAliExpressAdapterState();
  if (!state.enabled || !state.imageStorageAuthorized) {
    throw new Error(
      "Authorized AliExpress image copying is disabled. Written image storage/reuse authorization, approved API credentials, exact gateway validation and ALIEXPRESS_IMAGE_STORAGE_AUTHORIZED=true are required before official API images can be copied.",
    );
  }

  const maxBytes = 5 * 1024 * 1024;
  const directory = persistentUploadsDirectory("products");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const writtenFiles: string[] = [];
  const copied: AliExpressApiImageAsset[] = [];

  try {
    for (const image of images.slice(0, 8)) {
      const remoteUrl = assertAliExpressCdnImageUrl(image.url);
      const response = await fetch(remoteUrl, {
        redirect: "error",
        headers: { accept: "image/jpeg,image/png,image/webp" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`Official API image retrieval failed with HTTP ${response.status}`);
      const contentLength = Number(response.headers.get("content-length") ?? "0");
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        throw new Error("Official API image exceeds the 5 MB controlled-copy limit");
      }
      const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      if (contentType && !["image/jpeg", "image/png", "image/webp", "application/octet-stream"].includes(contentType)) {
        throw new Error(`Official API image content type ${contentType} is not an accepted image type`);
      }
      const bytes = await readImageResponseBytes(response, maxBytes);
      const validated = validateImageBytes(bytes);
      if (!validated || !["jpg", "png", "webp"].includes(validated.extension)) {
        throw new Error("Official API image bytes are not a structurally valid JPEG, PNG or WebP image");
      }
      const filename = `${Date.now().toString(36)}-${randomUUID().replaceAll("-", "")}.${validated.extension}`;
      const target = path.join(/* turbopackIgnore: true */ directory, filename);
      await writeFile(target, bytes, { mode: 0o600 });
      writtenFiles.push(target);
      copied.push({
        url: `/uploads/products/${filename}`,
        alt: image.alt,
        sourceType: "api",
        // Private provenance: this exact asset URL is not used as the public
        // image URL and remains visible only in administrator review/import data.
        sourceUrl: remoteUrl.toString(),
        rightsStatus: "unverified",
      });
    }
    return copied;
  } catch (error) {
    await Promise.all(writtenFiles.map((file) => rm(file, { force: true }).catch(() => undefined)));
    if (error instanceof Error) throw error;
    throw new Error("Authorized AliExpress image copy failed before any marketplace image was stored");
  }
}
