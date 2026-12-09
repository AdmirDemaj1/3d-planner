"use client";

import { createApiClient } from "@homecraft/api-client";
import { create } from "zustand";
import {
  API_URL,
  type ApiFailure,
  type AuthResponse,
  type Me,
  type Role,
  publicApi,
  toFailure,
} from "../api";

/**
 * Session model:
 *  - The access token lives only in memory (never localStorage), so XSS cannot read a stored token.
 *  - The refresh token is an httpOnly cookie set by the API on /v1/auth; JS never sees it.
 *  - On page load, and whenever the access token is about to expire, we call /v1/auth/refresh.
 */
export type SessionStatus = "loading" | "authenticated" | "anonymous";

interface SessionState {
  status: SessionStatus;
  user: Me | null;
  accessToken: string | null;
  /** Epoch ms when the access token expires. */
  expiresAt: number;
}

export const useSession = create<SessionState>(() => ({
  status: "loading",
  user: null,
  accessToken: null,
  expiresAt: 0,
}));

/** Bumped on every successful sign-in/refresh, so a stale refresh failure cannot end a newer session. */
let generation = 0;

export function applyAuthResponse(res: AuthResponse): void {
  generation++;
  useSession.setState({
    status: "authenticated",
    user: res.user,
    accessToken: res.accessToken,
    expiresAt: Date.now() + res.expiresIn * 1000,
  });
}

export function setUser(user: Me): void {
  useSession.setState({ user });
}

function clearSession(): void {
  useSession.setState({ status: "anonymous", user: null, accessToken: null, expiresAt: 0 });
}

let inFlight: Promise<boolean> | null = null;

/**
 * Exchanges the refresh cookie for a new access token. Concurrent callers share one request.
 * A 401 is retried once after a short pause: another tab may have just rotated the cookie.
 */
export function refreshSession(): Promise<boolean> {
  inFlight ??= (async () => {
    const startedAt = generation;
    // Sign out only if nothing signed the user in while this refresh was running.
    const fail = () => {
      if (generation === startedAt) clearSession();
      return generation !== startedAt;
    };
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const { data, response } = await publicApi.POST("/v1/auth/refresh");
        if (data) {
          applyAuthResponse(data);
          return true;
        }
        if (response.status !== 401 || attempt === 1) break;
        await new Promise((r) => setTimeout(r, 400));
      }
      return fail();
    } catch {
      // Network error: treat as signed out, but do not loop.
      return fail();
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

async function ensureFreshToken(): Promise<void> {
  const { accessToken, expiresAt } = useSession.getState();
  if (accessToken && expiresAt - Date.now() < 30_000) await refreshSession();
}

/** fetch() for authenticated calls: adds the bearer token and retries once after a refresh on 401. */
async function authedFetch(input: Request): Promise<Response> {
  await ensureFreshToken();
  const send = (req: Request) => {
    const token = useSession.getState().accessToken;
    const withAuth = new Request(req);
    if (token) withAuth.headers.set("Authorization", `Bearer ${token}`);
    return fetch(withAuth);
  };
  const retryCopy = input.clone();
  const res = await send(input);
  if (res.status !== 401 || !useSession.getState().accessToken) return res;
  return (await refreshSession()) ? send(retryCopy) : res;
}

/** Authenticated fetch for calls the typed client does not cover (multipart uploads, images). */
export function authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return authedFetch(new Request(`${API_URL}${path}`, { credentials: "include", ...init }));
}

/** A current access token (refreshed if about to expire), e.g. for the WebSocket. */
export async function freshAccessToken(): Promise<string | null> {
  await ensureFreshToken();
  return useSession.getState().accessToken;
}

/** Client for authenticated endpoints. */
export const api = createApiClient(API_URL, { credentials: "include", fetch: authedFetch });

export type AuthResult = { ok: true; user: Me } | { ok: false; failure: ApiFailure };

async function authCall(
  call: () => Promise<{ data?: AuthResponse; error?: unknown; response: Response }>,
): Promise<AuthResult> {
  try {
    const { data, error, response } = await call();
    if (data) {
      applyAuthResponse(data);
      return { ok: true, user: data.user };
    }
    return { ok: false, failure: toFailure(error, response) };
  } catch {
    return { ok: false, failure: { status: 0, code: undefined, fields: [], details: undefined } };
  }
}

export function signIn(email: string, password: string): Promise<AuthResult> {
  return authCall(() => publicApi.POST("/v1/auth/login", { body: { email, password } }));
}

export function signUp(body: {
  email: string;
  password: string;
  name: string;
  locale: "en" | "ar";
}) {
  return authCall(() => publicApi.POST("/v1/auth/register", { body }));
}

export function signInWithProvider(
  provider: "google" | "apple",
  body: { idToken: string; name?: string; locale: "en" | "ar" },
): Promise<AuthResult> {
  return authCall(() =>
    publicApi.POST("/v1/auth/oauth/{provider}", { params: { path: { provider } }, body }),
  );
}

export async function signOut(): Promise<void> {
  try {
    await publicApi.POST("/v1/auth/logout");
  } finally {
    clearSession();
  }
}

/** Role check mirroring the API (vendor_admin includes vendor_staff). */
export function hasAnyRole(user: Me | null, roles: readonly Role[]): boolean {
  if (!user) return false;
  const effective = new Set<Role>(user.roles);
  if (effective.has("vendor_admin")) effective.add("vendor_staff");
  return roles.some((r) => effective.has(r));
}

/** Only same-site relative paths are accepted as post-sign-in destinations (no open redirects). */
export function safeNextPath(next: string | null | undefined, fallback = "/account"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\"))
    return fallback;
  return next;
}
