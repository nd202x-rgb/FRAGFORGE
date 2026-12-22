import path from "node:path";

/**
 * Canonical persistent writable application data directory.
 * FRAGFORGE_DATA_DIR is the application root used by Electron; SQLite/uploads
 * live in its data/ child. Outside Electron the repository-local data/ child is
 * preserved for backwards compatibility. process.cwd() is never required to be
 * writable in packaged/container deployments.
 */
export function persistentDataDirectory(): string {
  if (process.env.FRAGFORGE_DATA_DIR) {
    if (!path.isAbsolute(process.env.FRAGFORGE_DATA_DIR)) {
      throw new Error("FRAGFORGE_DATA_DIR must be an absolute persistent application-data root");
    }
    return path.join(process.env.FRAGFORGE_DATA_DIR, "data");
  }
  if (process.env.FRAGFORGE_DB_PATH) {
    if (!path.isAbsolute(process.env.FRAGFORGE_DB_PATH)) {
      throw new Error("FRAGFORGE_DB_PATH must be an absolute persistent database path");
    }
    return path.dirname(process.env.FRAGFORGE_DB_PATH);
  }
  // The standalone server normally runs with cwd=.next/standalone. Data must
  // never be created inside disposable build output; walk back to the project
  // checkout in that exact runtime shape. Other deployments should set
  // FRAGFORGE_DATA_DIR or an absolute FRAGFORGE_DB_PATH explicitly.
  const cwd = process.cwd();
  const runtimeRoot = cwd.endsWith(path.join(".next", "standalone")) ? path.resolve(cwd, "..", "..") : cwd;
  return path.join(runtimeRoot, "data");
}

export function persistentUploadsDirectory(kind: "products" | "chat" | "avatars"): string {
  return path.join(persistentDataDirectory(), "uploads", kind);
}
