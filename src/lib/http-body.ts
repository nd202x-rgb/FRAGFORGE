import "server-only";

export class HttpBodyError extends Error {
  constructor(
    public readonly status: 408 | 413,
    message: string,
  ) {
    super(message);
    this.name = "HttpBodyError";
  }
}

/**
 * Reads a small webhook/API body with hard byte and time bounds before any
 * authentication work. Content-Length is checked when present, but chunked
 * bodies are additionally capped while streaming so memory cannot grow beyond
 * the provider-event size we deliberately accept.
 */
export async function readBoundedRequestText(
  request: Request,
  options: { maxBytes?: number; timeoutMs?: number } = {},
): Promise<string> {
  const maxBytes = options.maxBytes ?? 256 * 1024;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const parsed = Number(contentLength);
    if (!Number.isSafeInteger(parsed) || parsed < 0) throw new HttpBodyError(413, "Invalid request body length");
    if (parsed > maxBytes) throw new HttpBodyError(413, "Request body is too large");
  }
  if (!request.body) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const deadline = Date.now() + timeoutMs;
  try {
    while (true) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        await reader.cancel().catch(() => undefined);
        throw new HttpBodyError(408, "Request body timed out");
      }
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new HttpBodyError(408, "Request body timed out")), remaining);
          }),
        ]);
        if (result.done) break;
        total += result.value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new HttpBodyError(413, "Request body is too large");
        }
        chunks.push(result.value);
      } catch (error) {
        if (error instanceof HttpBodyError) await reader.cancel().catch(() => undefined);
        throw error;
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export function boundedBodyErrorResponse(error: unknown): Response | null {
  if (!(error instanceof HttpBodyError)) return null;
  return Response.json(
    { error: error.status === 413 ? "Request body is too large" : "Request body timed out" },
    { status: error.status },
  );
}

/** Bounded binary reader shared by JSON and multipart mutation parsers. */
export async function readBoundedRequestBytes(
  request: Request,
  options: { maxBytes?: number; timeoutMs?: number } = {},
): Promise<Uint8Array> {
  const maxBytes = options.maxBytes ?? 256 * 1024;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const parsed = Number(contentLength);
    if (!Number.isSafeInteger(parsed) || parsed < 0) throw new HttpBodyError(413, "Invalid request body length");
    if (parsed > maxBytes) throw new HttpBodyError(413, "Request body is too large");
  }
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const deadline = Date.now() + timeoutMs;
  try {
    while (true) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        await reader.cancel().catch(() => undefined);
        throw new HttpBodyError(408, "Request body timed out");
      }
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new HttpBodyError(408, "Request body timed out")), remaining);
          }),
        ]);
        if (result.done) break;
        total += result.value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new HttpBodyError(413, "Request body is too large");
        }
        chunks.push(result.value);
      } catch (error) {
        if (error instanceof HttpBodyError) await reader.cancel().catch(() => undefined);
        throw error;
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Bounded JSON parser for ordinary mutation APIs (default 64 KiB/10 seconds). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readBoundedJson<T = any>(
  request: Request,
  options: { maxBytes?: number; timeoutMs?: number } = {},
): Promise<T> {
  const text = new TextDecoder().decode(await readBoundedRequestBytes(request, { maxBytes: options.maxBytes ?? 64 * 1024, timeoutMs: options.timeoutMs }));
  return JSON.parse(text) as T;
}

