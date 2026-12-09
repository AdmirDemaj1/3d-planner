import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../config/env.js";
import { readStream } from "./vision-client.js";

/** Client for the AI service's designer (rule 3: only the API calls it). Abstract for tests. */
export abstract class DesignerClient {
  abstract design(
    request: Record<string, unknown>,
    onProgress: (stage: string, progress: number) => Promise<void> | void,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>>;
}

@Injectable()
export class HttpDesignerClient extends DesignerClient {
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.baseUrl = config.get("AI_SERVICE_URL", { infer: true }).replace(/\/$/, "");
    this.token = config.get("AI_SERVICE_TOKEN", { infer: true });
  }

  async design(
    request: Record<string, unknown>,
    onProgress: (stage: string, progress: number) => Promise<void> | void,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const res = await fetch(`${this.baseUrl}/internal/design`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify(request),
      signal,
    });
    if (!res.ok || !res.body) throw new Error(`AI service responded ${res.status}`);
    return readStream(res.body, onProgress);
  }
}
