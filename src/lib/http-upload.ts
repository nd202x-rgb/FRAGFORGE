import "server-only";

import { HttpBodyError, readBoundedRequestBytes } from "./http-body";

export interface UploadedFilePart {
  fieldName: string;
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface ParsedBoundedMultipart {
  fields: Map<string, string>;
  files: UploadedFilePart[];
}

function headerValue(disposition: string, key: string): string | null {
  const match = new RegExp(`(?:^|;)\\s*${key}="([^"]*)"`).exec(disposition);
  return match?.[1] ?? null;
}

/**
 * Streaming-capped multipart parser for the small single-file forms used by
 * FragForge. Unlike request.formData(), bytes are rejected as they are read,
 * so chunked/no-content-length bodies cannot bypass the hard cap.
 */
export async function readBoundedMultipart(
  request: Request,
  options: { maxBytes: number; timeoutMs?: number; maxFiles?: number },
): Promise<ParsedBoundedMultipart> {
  const contentType = request.headers.get("content-type") ?? "";
  const boundaryMatch = /multipart\/form-data\s*;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const boundary = boundaryMatch?.[1] ?? boundaryMatch?.[2];
  if (!boundary || boundary.length > 120) throw new HttpBodyError(413, "Invalid multipart boundary");
  const body = Buffer.from(await readBoundedRequestBytes(request, options));
  const delimiter = Buffer.from(`--${boundary}`);
  const parts: Buffer[] = [];
  let cursor = body.indexOf(delimiter);
  if (cursor < 0) throw new HttpBodyError(413, "Malformed multipart body");
  cursor += delimiter.length;
  while (cursor < body.length) {
    if (body[cursor] === 45 && body[cursor + 1] === 45) break; // final --
    if (body[cursor] === 13 && body[cursor + 1] === 10) cursor += 2;
    const next = body.indexOf(delimiter, cursor);
    if (next < 0) throw new HttpBodyError(413, "Malformed multipart body");
    let part = body.subarray(cursor, next);
    if (part.length >= 2 && part[part.length - 2] === 13 && part[part.length - 1] === 10) part = part.subarray(0, part.length - 2);
    parts.push(part);
    cursor = next + delimiter.length;
  }
  if (parts.length > 20) throw new HttpBodyError(413, "Too many multipart parts");

  const fields = new Map<string, string>();
  const files: UploadedFilePart[] = [];
  for (const part of parts) {
    const headerEnd = part.indexOf(Buffer.from("\r\n\r\n"));
    if (headerEnd < 0) throw new HttpBodyError(413, "Malformed multipart part");
    const headerText = part.subarray(0, headerEnd).toString("latin1");
    const headers = new Map<string, string>();
    for (const line of headerText.split("\r\n")) {
      const colon = line.indexOf(":");
      if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
    }
    const disposition = headers.get("content-disposition") ?? "";
    if (!/^form-data\b/i.test(disposition)) continue;
    const fieldName = headerValue(disposition, "name");
    if (!fieldName) continue;
    const bytes = new Uint8Array(part.subarray(headerEnd + 4));
    const filename = headerValue(disposition, "filename");
    if (filename === null) {
      fields.set(fieldName, Buffer.from(bytes).toString("utf8"));
    } else {
      files.push({
        fieldName,
        filename: filename.split(/[\\/]/).pop()?.slice(0, 160) ?? "upload",
        contentType: (headers.get("content-type") ?? "application/octet-stream").toLowerCase(),
        bytes,
      });
    }
  }
  if (files.length > (options.maxFiles ?? 2)) throw new HttpBodyError(413, "Too many uploaded files");
  return { fields, files };
}
