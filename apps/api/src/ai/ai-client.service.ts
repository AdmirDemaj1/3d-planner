import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../config/env.js";

/**
 * Internal HTTP client for the Python AI service. Rule 3: the browser never calls Python —
 * only this service does, authenticated with the shared service token.
 * Long-running work goes through queues (Sprint 8+); this client is for short calls.
 */
@Injectable()
export class AiClientService {
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(config: ConfigService<Env, true>) {
    this.baseUrl = config.get("AI_SERVICE_URL", { infer: true }).replace(/\/$/, "");
    this.token = config.get("AI_SERVICE_TOKEN", { infer: true });
  }

  /** Calls an authenticated internal endpoint. Throws on network errors or non-2xx responses. */
  async request<T>(path: string, init: RequestInit = {}, timeoutMs = 5000): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        ...init.headers,
        authorization: `Bearer ${this.token}`,
        "content-type": "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`AI service ${path} responded ${res.status}`);
    }
    return (await res.json()) as T;
  }

  /** Readiness probe: calls the authenticated ping so a wrong token also shows as "down". */
  async ping(): Promise<void> {
    await this.request<{ ok: boolean }>("/internal/ping", { method: "GET" }, 2000);
  }
}
