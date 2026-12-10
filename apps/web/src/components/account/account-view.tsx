"use client";

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  Input,
  Select,
} from "@homecraft/ui";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { FavouritesList } from "@/components/favourites/favourites";
import { VendorStatusBadge } from "@/components/vendor/vendor-status-badge";
import { Link } from "@/i18n/navigation";
import { type ApiFailure, type Me, toFailure } from "@/lib/api";
import { api, setUser } from "@/lib/auth/session";
import { useErrorMessage } from "@/lib/auth/use-error-message";

function ProfileCard({ user }: { user: Me }) {
  const t = useTranslations("account");
  const errorMessage = useErrorMessage();
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setSaved(false);
    try {
      const { data, error, response } = await api.PATCH("/v1/me", {
        body: { name: String(form.get("name")), locale: form.get("locale") === "ar" ? "ar" : "en" },
      });
      if (data) {
        setUser(data);
        setSaved(true);
        setFailure(null);
      } else setFailure(toFailure(error, response));
    } catch {
      setFailure(toFailure(null));
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("profile")}</CardTitle>
        <CardDescription>{user.email}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="grid gap-4 sm:max-w-md">
          <Field id="name" label={t("name")}>
            <Input id="name" name="name" defaultValue={user.name ?? ""} required maxLength={100} />
          </Field>
          <Field id="locale" label={t("emailLanguage")}>
            <Select id="locale" name="locale" defaultValue={user.locale}>
              <option value="en">English</option>
              <option value="ar">العربية</option>
            </Select>
          </Field>
          {saved ? <Alert variant="success">{t("saved")}</Alert> : null}
          {failure ? <Alert variant="error">{errorMessage(failure)}</Alert> : null}
          <Button type="submit" className="justify-self-start">
            {t("save")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function VendorCard({ user }: { user: Me }) {
  const t = useTranslations("account");
  const vendor = user.vendor;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("sellTitle")}</CardTitle>
        <CardDescription>{t("sellSubtitle")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {!vendor ? (
          <Button asChild className="justify-self-start">
            <Link href="/vendor/apply">{t("applyCta")}</Link>
          </Button>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{vendor.tradeName ?? vendor.legalName}</span>
              <VendorStatusBadge status={vendor.status} />
            </div>
            {vendor.status === "pending" ? <p className="text-sm">{t("pendingBody")}</p> : null}
            {vendor.status === "approved" ? (
              <Button asChild className="justify-self-start">
                <Link href="/vendor">{t("openPortal")}</Link>
              </Button>
            ) : null}
            {vendor.status === "rejected" ? (
              <>
                {vendor.rejectionReason ? (
                  <Alert variant="error">
                    {t("rejectionReason")}: {vendor.rejectionReason}
                  </Alert>
                ) : null}
                <Button asChild variant="outline" className="justify-self-start">
                  <Link href="/vendor/apply">{t("reapply")}</Link>
                </Button>
              </>
            ) : null}
            {vendor.status === "suspended" ? (
              <Alert variant="warning">{t("suspendedBody")}</Alert>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function AccountView() {
  const t = useTranslations("account");
  return (
    <RequireAuth>
      {(user) => (
        <section className="mx-auto grid max-w-3xl gap-6 px-4 py-10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-3xl font-semibold">{t("title")}</h1>
            <Button asChild variant="outline">
              <Link href="/orders">{t("yourOrders")}</Link>
            </Button>
          </div>
          <ProfileCard user={user} />
          <FavouritesList />
          <VendorCard user={user} />
        </section>
      )}
    </RequireAuth>
  );
}
