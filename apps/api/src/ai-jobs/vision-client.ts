import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../config/env.js";

/** One line of the vision service's NDJSON stream. */
export type VisionEvent =
  | { type: "progress"; stage: string; progress: number }
  | { type: "delta"; text: string }
  | { type: "tool"; name: string }
  | { type: "result"; result: Record<string, unknown> }
  | { type: "error"; code: string; message: string };

/** The file could not be recognised (bad or unreadable upload): retrying will not help. */
export class VisionInputError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Client for the Python vision service (rule 3: only the API calls it). Abstract so tests can
 * substitute a scripted implementation.
 */
export abstract class VisionClient {
  /** Streams progress to `onProgress` and resolves with the result. Throws VisionInputError for
   * bad input and any other error for infrastructure failures (which are retried). */
  abstract recognizePlan(
    data: Buffer,
    onProgress: (stage: string, progress: number) => Promise<void> | void,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>>;

  /** Room photos (in wall order) → per-photo cameras and a style profile. Same error rules. */
  abstract analyzeRoomPhotos(
    photos: { data: Buffer; mime: string }[],
    onProgress: (stage: string, progress: number) => Promise<void> | void,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>>;
}

@Injectable()
export class HttpVisionClient extends VisionClient {
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.baseUrl = config.get("VISION_SERVICE_URL", { infer: true }).replace(/\/$/, "");
    this.token = config.get("AI_SERVICE_TOKEN", { infer: true });
  }

  async recognizePlan(
    data: Buffer,
    onProgress: (stage: string, progress: number) => Promise<void> | void,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const res = await fetch(`${this.baseUrl}/internal/recognize-plan`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.token}`,
        "content-type": "application/octet-stream",
      },
      body: new Uint8Array(data),
      signal,
    });
    if (res.status === 413) throw new VisionInputError("FILE_TOO_LARGE", "The file is too large.");
    if (!res.ok || !res.body) throw new Error(`Vision service responded ${res.status}`);
    return readStream(res.body, onProgress);
  }

  async analyzeRoomPhotos(
    photos: { data: Buffer; mime: string }[],
    onProgress: (stage: string, progress: number) => Promise<void> | void,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const form = new FormData();
    photos.forEach((p, i) =>
      form.append("photos", new Blob([new Uint8Array(p.data)], { type: p.mime }), `photo-${i}`),
    );
    const res = await fetch(`${this.baseUrl}/internal/analyze-room-photos`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}` },
      body: form,
      signal,
    });
    if (res.status === 413) throw new VisionInputError("FILE_TOO_LARGE", "A photo is too large.");
    if (res.status === 400) throw new VisionInputError("PHOTO_COUNT", "Send 1 to 6 photos.");
    if (!res.ok || !res.body) throw new Error(`Vision service responded ${res.status}`);
    return readStream(res.body, onProgress);
  }
}

/** Parses the NDJSON stream; exported for tests. */
export async function readStream(
  body: ReadableStream<Uint8Array>,
  onProgress: (stage: string, progress: number) => Promise<void> | void,
  onEvent?: (event: { type: "delta"; text: string } | { type: "tool"; name: string }) => void,
): Promise<Record<string, unknown>> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      const event = JSON.parse(line) as VisionEvent;
      if (event.type === "progress") await onProgress(event.stage, event.progress);
      else if (event.type === "delta" || event.type === "tool") onEvent?.(event);
      else if (event.type === "result") return event.result;
      else if (event.type === "error") throw new VisionInputError(event.code, event.message);
    }
  }
  throw new Error("Vision service stream ended without a result");
}
