"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  Input,
  Select,
  Spinner,
} from "@homecraft/ui";
import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { type ApiFailure, type Schemas, toFailure } from "@/lib/api";
import { api } from "@/lib/auth/session";
import { useErrorMessage } from "@/lib/auth/use-error-message";
import { VendorStatusBadge, countryName } from "./vendor-status-badge";

type Portal = Schemas["VendorPortalDto"];
type Member = Schemas["VendorMemberDto"];
type Invitation = Schemas["InvitationDto"];

function TeamCard({ portal }: { portal: Portal }) {
  const t = useTranslations("vendorPortal");
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const isAdmin = portal.myRole === "vendor_admin";
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const load = useCallback(async () => {
    const m = await api.GET("/v1/vendor/members");
    setMembers(m.data ?? []);
    if (isAdmin) {
      const i = await api.GET("/v1/vendor/invitations");
      setInvitations(i.data ?? []);
    }
  }, [isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  async function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    const email = String(form.get("email"));
    const role = form.get("role") === "vendor_admin" ? "vendor_admin" : "vendor_staff";
    setSentTo(null);
    const { data, error, response } = await api.POST("/v1/vendor/invitations", {
      body: { email, role, locale: locale === "ar" ? "ar" : "en" },
    });
    if (data) {
      setFailure(null);
      setSentTo(data.email);
      formEl.reset();
      await load();
    } else setFailure(toFailure(error, response));
  }

  async function revoke(id: string) {
    await api.DELETE("/v1/vendor/invitations/{id}", { params: { path: { id } } });
    await load();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("team")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-6">
        {!members ? (
          <Spinner label={t("loading")} />
        ) : (
          <ul className="divide-y divide-border" data-testid="team-list">
            {members.map((m) => (
              <li key={m.userId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{m.name ?? m.email}</span>
                  <span className="ms-2 text-sm text-muted-foreground">{m.email}</span>
                </span>
                <Badge>{t(`roles.${m.role}`)}</Badge>
              </li>
            ))}
          </ul>
        )}

        {isAdmin ? (
          <div className="grid gap-4">
            <h3 className="font-medium">{t("inviteTitle")}</h3>
            <form
              onSubmit={invite}
              className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end"
            >
              <Field id="invite-email" label={t("inviteEmail")}>
                <Input id="invite-email" name="email" type="email" required />
              </Field>
              <Field id="invite-role" label={t("inviteRole")}>
                <Select id="invite-role" name="role" defaultValue="vendor_staff">
                  <option value="vendor_staff">{t("roles.vendor_staff")}</option>
                  <option value="vendor_admin">{t("roles.vendor_admin")}</option>
                </Select>
              </Field>
              <Button type="submit">{t("sendInvite")}</Button>
            </form>
            {sentTo ? <Alert variant="success">{t("inviteSent", { email: sentTo })}</Alert> : null}
            {failure ? (
              <Alert variant="error">{errorMessage(failure, { 409: "alreadyVendorMember" })}</Alert>
            ) : null}

            {invitations.length ? (
              <div>
                <h3 className="mb-2 font-medium">{t("pendingInvites")}</h3>
                <ul className="divide-y divide-border" data-testid="invitation-list">
                  {invitations.map((inv) => (
                    <li
                      key={inv.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                    >
                      <span>
                        {inv.email} · {t(`roles.${inv.role}`)}
                      </span>
                      <Button variant="ghost" size="sm" onClick={() => revoke(inv.id)}>
                        {t("revoke")}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Dashboard() {
  const t = useTranslations("vendorPortal");
  const locale = useLocale();
  const [portal, setPortal] = useState<Portal | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    api
      .GET("/v1/vendor")
      .then(({ data }) => (data ? setPortal(data) : setError(true)))
      .catch(() => setError(true));
  }, []);

  if (error) return <Alert variant="warning">{t("inactive")}</Alert>;
  if (!portal) return <Spinner label={t("loading")} />;

  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold">{portal.tradeName ?? portal.legalName}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <VendorStatusBadge status={portal.status} />
          <span>{countryName(portal.country, locale)}</span>
          <span>·</span>
          <span data-testid="my-vendor-role">{t(`roles.${portal.myRole}`)}</span>
        </div>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t("nextStepsTitle")}</CardTitle>
          <CardDescription>{t("nextStepsBody")}</CardDescription>
        </CardHeader>
      </Card>
      <TeamCard portal={portal} />
    </div>
  );
}

export function VendorDashboard() {
  return <RequireAuth roles={["vendor_staff"]}>{() => <Dashboard />}</RequireAuth>;
}
