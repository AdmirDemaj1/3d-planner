"use client";

import { Alert, Button } from "@homecraft/ui";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { Schemas } from "@/lib/api";
import { publicApi } from "@/lib/api";
import { type AuthResult, signInWithProvider } from "@/lib/auth/session";

// Minimal typings for the two vendor SDKs we load on demand.
interface GoogleId {
  initialize(config: { client_id: string; callback: (r: { credential: string }) => void }): void;
  renderButton(el: HTMLElement, options: Record<string, unknown>): void;
}
interface AppleIdAuth {
  init(config: { clientId: string; scope: string; redirectURI: string; usePopup: boolean }): void;
  signIn(): Promise<{
    authorization: { id_token: string };
    user?: { name?: { firstName?: string; lastName?: string } };
  }>;
}
declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
    AppleID?: { auth: AppleIdAuth };
  }
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(s);
  });
}

/**
 * "Continue with Google / Apple". Buttons appear only for providers the API has a client id for,
 * so nothing renders until GOOGLE_CLIENT_ID / APPLE_CLIENT_ID are configured.
 */
export function OAuthButtons({ onSignedIn }: { onSignedIn: () => void }) {
  const t = useTranslations("auth");
  const locale = useLocale() as "en" | "ar";
  const [providers, setProviders] = useState<Schemas["AuthProvidersDto"] | null>(null);
  const [failed, setFailed] = useState(false);
  const googleRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    publicApi
      .GET("/v1/auth/providers")
      .then(({ data }) => setProviders(data ?? null))
      .catch(() => setProviders(null));
  }, []);

  const finish = (result: AuthResult) => (result.ok ? onSignedIn() : setFailed(true));

  useEffect(() => {
    const clientId = providers?.google?.clientId;
    if (!clientId || !googleRef.current) return;
    const el = googleRef.current;
    loadScript("https://accounts.google.com/gsi/client")
      .then(() => {
        window.google?.accounts.id.initialize({
          client_id: clientId,
          callback: async ({ credential }) =>
            finish(await signInWithProvider("google", { idToken: credential, locale })),
        });
        window.google?.accounts.id.renderButton(el, {
          theme: "outline",
          size: "large",
          width: 320,
          locale,
        });
      })
      .catch(() => setFailed(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per provider config
  }, [providers?.google?.clientId]);

  const apple = providers?.apple;
  const signInWithApple = async () => {
    if (!apple) return;
    try {
      await loadScript(
        "https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js",
      );
      window.AppleID?.auth.init({
        clientId: apple.clientId,
        scope: "name email",
        redirectURI: window.location.origin,
        usePopup: true,
      });
      const res = await window.AppleID!.auth.signIn();
      const name = [res.user?.name?.firstName, res.user?.name?.lastName].filter(Boolean).join(" ");
      finish(
        await signInWithProvider("apple", {
          idToken: res.authorization.id_token,
          locale,
          ...(name ? { name } : {}),
        }),
      );
    } catch {
      setFailed(true);
    }
  };

  if (!providers?.google && !providers?.apple) return null;
  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        {t("or")}
        <span className="h-px flex-1 bg-border" />
      </div>
      {providers.google ? <div ref={googleRef} className="flex justify-center" /> : null}
      {apple ? (
        <Button type="button" variant="outline" onClick={signInWithApple}>
          {t("continueWithApple")}
        </Button>
      ) : null}
      {failed ? <Alert variant="error">{t("oauthFailed")}</Alert> : null}
    </div>
  );
}
