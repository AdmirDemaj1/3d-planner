/**
 * Detects a document's real type from its first bytes. The client-supplied content type is
 * untrusted (rule 4), so uploads are accepted only when the magic bytes match.
 */
export type DocumentType = { mime: "application/pdf" | "image/png" | "image/jpeg"; ext: string };

export function detectDocumentType(buffer: Buffer): DocumentType | null {
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString("latin1") === "%PDF-") {
    return { mime: "application/pdf", ext: "pdf" };
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { mime: "image/png", ext: "png" };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  return null;
}

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

export type ImageType = { mime: "image/png" | "image/jpeg" | "image/webp"; ext: string };

/** Product photos: PNG, JPEG or WebP, detected from magic bytes. */
export function detectImageType(buffer: Buffer): ImageType | null {
  const doc = detectDocumentType(buffer);
  if (doc && doc.mime !== "application/pdf") return doc as ImageType;
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("latin1") === "RIFF" &&
    buffer.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

/** Binary glTF starts with the ASCII magic "glTF" followed by version 2. */
export function isGlb(buffer: Buffer): boolean {
  return (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("latin1") === "glTF" &&
    buffer.readUInt32LE(4) === 2
  );
}

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
