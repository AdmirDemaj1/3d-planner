import { Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { type JWTVerifyGetKey, createRemoteJWKSet, jwtVerify } from "jose";
import type { Env } from "../config/env.js";

export type OAuthProviderName = "google" | "apple";

export interface VerifiedIdentity {
  provider: OAuthProviderName;
  providerAccountId: string;
  email: string;
}

const PROVIDERS = {
  google: {
    jwks: "https://www.googleapis.com/oauth2/v3/certs",
    issuer: ["https://accounts.google.com", "accounts.google.com"],
  },
  apple: {
    jwks: "https://appleid.apple.com/auth/keys",
    issuer: ["https://appleid.apple.com"],
  },
} as const;

/**
 * Verifies ID tokens from Google and Apple against their published keys. Only tokens issued
 * for our client id with a provider-verified email are accepted.
 */
@Injectable()
export class OAuthService {
  private readonly clientIds: Record<OAuthProviderName, string | undefined>;
  private readonly keySets = new Map<OAuthProviderName, JWTVerifyGetKey>();

  constructor(config: ConfigService<Env, true>) {
    this.clientIds = {
      google: config.get("GOOGLE_CLIENT_ID", { infer: true }),
      apple: config.get("APPLE_CLIENT_ID", { infer: true }),
    };
  }

  clientId(provider: OAuthProviderName): string | null {
    return this.clientIds[provider] ?? null;
  }

  /** Overridable in tests. */
  protected keySet(provider: OAuthProviderName): JWTVerifyGetKey {
    let set = this.keySets.get(provider);
    if (!set) {
      set = createRemoteJWKSet(new URL(PROVIDERS[provider].jwks));
      this.keySets.set(provider, set);
    }
    return set;
  }

  async verify(provider: OAuthProviderName, idToken: string): Promise<VerifiedIdentity> {
    const audience = this.clientIds[provider];
    if (!audience) throw new NotFoundException(`Sign in with ${provider} is not enabled`);

    let payload: Record<string, unknown>;
    try {
      ({ payload } = await jwtVerify(idToken, this.keySet(provider), {
        issuer: [...PROVIDERS[provider].issuer],
        audience,
      }));
    } catch {
      throw new UnauthorizedException("The sign-in token could not be verified");
    }

    const email = payload["email"];
    const verified = payload["email_verified"];
    const sub = payload["sub"];
    if (typeof sub !== "string" || typeof email !== "string") {
      throw new UnauthorizedException("The provider did not share an email address");
    }
    // Apple sends "true" as a string; Google sends a boolean.
    if (verified !== true && verified !== "true") {
      throw new UnauthorizedException("The email address is not verified by the provider");
    }
    return { provider, providerAccountId: sub, email };
  }
}
