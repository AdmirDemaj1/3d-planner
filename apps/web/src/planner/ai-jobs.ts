"use client";

import { useEffect, useRef, useState } from "react";
import { API_URL, type Schemas } from "@/lib/api";
import { api, freshAccessToken } from "@/lib/auth/session";

export type AiJob = Schemas["AiJobDto"];

/** The vision service's plan recognition result (pixels of the job's processed image). */
export interface RecognizedPlan {
  imageWidth: number;
  imageHeight: number;
  wallThicknessPx: number;
  walls: {
    id: string;
    a: [number, number];
    b: [number, number];
    thicknessPx: number;
    confidence: number;
  }[];
  openings: {
    id: string;
    wallId: string;
    type: "door" | "window";
    offsetPx: number;
    widthPx: number;
    swing?: string | null;
    confidence: number;
  }[];
  rooms: {
    id: string;
    polygon: [number, number][];
    type: string;
    name?: string | null;
    confidence: number;
  }[];
  dimensions: {
    text: string;
    valueMm: number;
    a: [number, number];
    b: [number, number];
    mmPerPx?: number | null;
  }[];
  scale: { mmPerPx: number; source: "dimension_text"; confidence: number; samples: number } | null;
  warnings: string[];
}

const wsUrl = () => `${API_URL.replace(/^http/, "ws")}/v1/ws`;

/** Chat jobs stream text and tool steps while they run. */
export type StreamEvent = { type: "delta"; text: string } | { type: "tool"; name: string };

/**
 * Follows a job: live updates over the WebSocket, with polling as a fallback (and as the only
 * channel if the socket cannot connect). Stops when the job finishes.
 * `onStream` receives streamed chat events (not stored on the job).
 */
export function useAiJob(
  id: string | null,
  onStream?: (event: StreamEvent) => void,
): { job: AiJob | null; error: boolean } {
  const [job, setJob] = useState<AiJob | null>(null);
  const [error, setError] = useState(false);
  const streamRef = useRef(onStream);
  streamRef.current = onStream;

  useEffect(() => {
    if (!id) return;
    let stopped = false;
    let socket: WebSocket | null = null;
    let poll: ReturnType<typeof setTimeout> | null = null;
    let lastSocketMessage = 0;
    const finished = (j: AiJob) => j.status === "succeeded" || j.status === "failed";

    const accept = (j: AiJob) => {
      if (stopped || j.id !== id) return;
      setJob(j);
      if (finished(j)) stop();
    };

    const pollOnce = async () => {
      if (stopped) return;
      // While the socket is delivering, polling only needs to be a slow safety net.
      const delay = Date.now() - lastSocketMessage < 5000 ? 5000 : 1500;
      try {
        const { data } = await api.GET("/v1/ai-jobs/{id}", { params: { path: { id } } });
        if (data) accept(data);
        else setError(true);
      } catch {
        // Network blip: keep polling.
      }
      if (!stopped) poll = setTimeout(pollOnce, delay);
    };

    const stop = () => {
      stopped = true;
      if (poll) clearTimeout(poll);
      socket?.close();
    };

    void (async () => {
      const token = await freshAccessToken();
      if (stopped || !token || typeof WebSocket === "undefined") return;
      try {
        socket = new WebSocket(wsUrl());
      } catch {
        return;
      }
      socket.onopen = () => socket?.send(JSON.stringify({ type: "auth", token }));
      socket.onmessage = (event) => {
        lastSocketMessage = Date.now();
        const msg = JSON.parse(String(event.data)) as {
          type: string;
          job?: AiJob;
          jobId?: string;
          text?: string;
          name?: string;
        };
        if (msg.type === "ready") socket?.send(JSON.stringify({ type: "subscribe", jobId: id }));
        if (msg.type === "job" && msg.job) accept(msg.job);
        if (msg.jobId === id && msg.type === "delta" && msg.text)
          streamRef.current?.({ type: "delta", text: msg.text });
        if (msg.jobId === id && msg.type === "tool" && msg.name)
          streamRef.current?.({ type: "tool", name: msg.name });
      };
    })();
    void pollOnce();
    return stop;
  }, [id]);

  return { job, error };
}

export function recognitionOf(job: AiJob | null): RecognizedPlan | null {
  return job?.status === "succeeded" && job.result
    ? (job.result as unknown as RecognizedPlan)
    : null;
}
