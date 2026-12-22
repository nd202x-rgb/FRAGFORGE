import "server-only";

import { rmSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { persistentUploadsDirectory } from "../data-paths";
import { getDb } from "../db";

export function localProductImageFilename(url: string): string | null {
  const prefix = "/uploads/products/";
  if (!url.startsWith(prefix)) return null;
  const filename = url.slice(prefix.length);
  return /^[a-z0-9-]+\.(jpg|png|webp)$/i.test(filename) ? filename : null;
}

/**
 * Removes a revocable local media backing file when no other image row still
 * references it. Database rows may be retained as audit/history, but a deleted
 * or rights-rejected backing file must not remain distributable bytes on disk.
 */
export function removeLocalProductImageFileIfUnreferenced(options: {
  url: string | null | undefined;
  exceptImageId?: number;
  db?: DatabaseSync;
}): void {
  if (!options.url) return;
  const filename = localProductImageFilename(options.url);
  if (!filename) return;
  const db = options.db ?? getDb();
  const references = db
    .prepare("SELECT COUNT(*) AS count FROM shop_product_images WHERE url = ? AND id != ?")
    .get(options.url, options.exceptImageId ?? -1) as { count: number };
  if (Number(references.count) > 0) return;
  const root = persistentUploadsDirectory("products");
  const target = path.join(/* turbopackIgnore: true */ root, filename);
  if (path.dirname(target) !== root) return;
  try {
    rmSync(target, { force: true });
  } catch {
    // A missing file is already tombstoned; other filesystem failures must not
    // roll back the database rights decision because the route also performs
    // a current rights/publication check before serving.
  }
}
