"use client";

import { Alert, Button, Card, CardContent, CardHeader } from "@homecraft/ui";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { useRouter } from "@/i18n/navigation";
import { type ApiFailure, toFailure } from "@/lib/api";
import { api, refreshSession } from "@/lib/auth/session";
import { useErrorMessage } from "@/lib/auth/use-error-message";

export function AcceptInvitation() {
  const t = useTranslations("vendorInvite");
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [pending, setPending] = useState(false);

  async function accept() {
    setPending(true);
    try {
      const { error, response } = await api.POST("/v1/vendor-invitations/accept", {
        body: { token },
      });
      if (response.ok) {
        // The vendor role is only in tokens issued after joining.
        await refreshSession();
        router.replace("/vendor");
      } else setFailure(toFailure(error, response));
    } catch {
      setFailure(toFailure(null));
    } finally {
      setPending(false);
    }
  }

  return (
    <RequireAuth>
      {(user) => (
        <Card className="mx-auto max-w-lg">
          <CardHeader>
            <h1 className="text-lg font-semibold">{t("title")}</h1>
          </CardHeader>
          <CardContent className="grid gap-4">
            {!token ? (
              <Alert variant="error">{t("invalid")}</Alert>
            ) : (
              <>
                <p className="text-sm">{t("body", { email: user.email })}</p>
                {failure ? (
                  <Alert variant="error">
                    {errorMessage(failure, {
                      401: "invitationInvalid",
                      403: "invitationOtherEmail",
                      409: "alreadyVendorMember",
                    })}
                  </Alert>
                ) : null}
                <Button onClick={accept} disabled={pending} className="justify-self-start">
                  {t("accept")}
                </Button>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </RequireAuth>
  );
}
