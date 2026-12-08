"use client";

import { Alert, Button, Spinner } from "@homecraft/ui";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect } from "react";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import type { Me, Role } from "@/lib/api";
import { hasAnyRole, useSession } from "@/lib/auth/session";

/**
 * Client-side gate for signed-in pages. It improves UX only — the API enforces every permission
 * (401/403) regardless of what the browser shows.
 */
export function RequireAuth({
  roles,
  children,
}: {
  roles?: readonly Role[];
  children: (user: Me) => ReactNode;
}) {
  const t = useTranslations("auth");
  const { status, user } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === "anonymous") {
      const query = typeof window === "undefined" ? "" : window.location.search;
      router.replace(`/sign-in?next=${encodeURIComponent(pathname + query)}`);
    }
  }, [status, router, pathname]);

  if (status !== "authenticated" || !user) {
    return <Spinner label={t("checkingSession")} className="m-6" />;
  }
  if (roles && !hasAnyRole(user, roles)) {
    return (
      <div className="mx-auto max-w-xl p-6" data-testid="forbidden">
        <Alert variant="warning">
          <p className="font-medium">{t("forbiddenTitle")}</p>
          <p className="mt-1">{t("forbiddenBody")}</p>
        </Alert>
        <Button asChild variant="outline" className="mt-4">
          <Link href="/">{t("backHome")}</Link>
        </Button>
      </div>
    );
  }
  return children(user);
}
