"use client";

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  Field,
  Input,
} from "@homecraft/ui";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import { type ApiFailure, hasFieldError, publicApi, toFailure } from "@/lib/api";
import { safeNextPath, signIn, signUp } from "@/lib/auth/session";
import { useErrorMessage } from "@/lib/auth/use-error-message";
import { OAuthButtons } from "./oauth-buttons";

const PASSWORD_MIN = 10;

function useAfterSignIn() {
  const router = useRouter();
  const params = useSearchParams();
  return () => router.replace(safeNextPath(params.get("next")));
}

export function SignInForm() {
  const t = useTranslations("auth");
  const errorMessage = useErrorMessage();
  const afterSignIn = useAfterSignIn();
  const params = useSearchParams();
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    const result = await signIn(String(form.get("email")), String(form.get("password")));
    setPending(false);
    if (result.ok) afterSignIn();
    else setFailure(result.failure);
  }

  return (
    <Card>
      <CardHeader>
        <h1 className="text-lg font-semibold">{t("signInTitle")}</h1>
        <CardDescription>{t("signInSubtitle")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {params.get("reset") === "1" ? <Alert variant="success">{t("resetDone")}</Alert> : null}
        <form onSubmit={onSubmit} className="grid gap-4" noValidate={false}>
          <Field id="email" label={t("email")}>
            <Input id="email" name="email" type="email" autoComplete="email" required />
          </Field>
          <Field id="password" label={t("password")}>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </Field>
          {failure ? (
            <Alert variant="error">{errorMessage(failure, { 401: "invalidCredentials" })}</Alert>
          ) : null}
          <Button type="submit" disabled={pending}>
            {pending ? t("signingIn") : t("signIn")}
          </Button>
        </form>
        <OAuthButtons onSignedIn={afterSignIn} />
        <div className="flex flex-wrap justify-between gap-2 text-sm">
          <Link href="/forgot-password" className="text-primary hover:underline">
            {t("forgotLink")}
          </Link>
          <Link
            href={
              params.get("next")
                ? `/sign-up?next=${encodeURIComponent(params.get("next")!)}`
                : "/sign-up"
            }
            className="text-primary hover:underline"
          >
            {t("noAccount")}
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

export function SignUpForm() {
  const t = useTranslations("auth");
  const locale = useLocale() as "en" | "ar";
  const errorMessage = useErrorMessage();
  const afterSignIn = useAfterSignIn();
  const params = useSearchParams();
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    const result = await signUp({
      name: String(form.get("name")),
      email: String(form.get("email")),
      password: String(form.get("password")),
      locale,
    });
    setPending(false);
    if (result.ok) afterSignIn();
    else setFailure(result.failure);
  }

  return (
    <Card>
      <CardHeader>
        <h1 className="text-lg font-semibold">{t("signUpTitle")}</h1>
        <CardDescription>{t("signUpSubtitle")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <form onSubmit={onSubmit} className="grid gap-4">
          <Field id="name" label={t("name")}>
            <Input id="name" name="name" autoComplete="name" required maxLength={100} />
          </Field>
          <Field
            id="email"
            label={t("email")}
            error={hasFieldError(failure, "email") ? t("invalidEmail") : undefined}
          >
            <Input id="email" name="email" type="email" autoComplete="email" required />
          </Field>
          <Field
            id="password"
            label={t("password")}
            hint={t("passwordHint", { min: PASSWORD_MIN })}
            error={
              hasFieldError(failure, "password")
                ? t("passwordHint", { min: PASSWORD_MIN })
                : undefined
            }
          >
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_MIN}
              maxLength={128}
              aria-describedby="password-hint"
            />
          </Field>
          {failure && failure.code !== "VALIDATION_FAILED" ? (
            <Alert variant="error">{errorMessage(failure, { 409: "emailTaken" })}</Alert>
          ) : null}
          <Button type="submit" disabled={pending}>
            {pending ? t("creatingAccount") : t("createAccount")}
          </Button>
        </form>
        <OAuthButtons onSignedIn={afterSignIn} />
        <p className="text-sm">
          <Link
            href={
              params.get("next")
                ? `/sign-in?next=${encodeURIComponent(params.get("next")!)}`
                : "/sign-in"
            }
            className="text-primary hover:underline"
          >
            {t("haveAccount")}
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}

export function ForgotPasswordForm() {
  const t = useTranslations("auth");
  const locale = useLocale() as "en" | "ar";
  const errorMessage = useErrorMessage();
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email"));
    setPending(true);
    try {
      const { error, response } = await publicApi.POST("/v1/auth/password/forgot", {
        body: { email, locale },
      });
      if (response.ok) setSent(true);
      else setFailure(toFailure(error, response));
    } catch {
      setFailure(toFailure(null));
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <h1 className="text-lg font-semibold">{t("forgotTitle")}</h1>
        <CardDescription>{t("forgotSubtitle")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {sent ? (
          <Alert variant="success">{t("forgotSent")}</Alert>
        ) : (
          <form onSubmit={onSubmit} className="grid gap-4">
            <Field id="email" label={t("email")}>
              <Input id="email" name="email" type="email" autoComplete="email" required />
            </Field>
            {failure ? <Alert variant="error">{errorMessage(failure)}</Alert> : null}
            <Button type="submit" disabled={pending}>
              {t("sendResetLink")}
            </Button>
          </form>
        )}
        <Link href="/sign-in" className="text-sm text-primary hover:underline">
          {t("backToSignIn")}
        </Link>
      </CardContent>
    </Card>
  );
}

export function ResetPasswordForm() {
  const t = useTranslations("auth");
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password"));
    if (password !== String(form.get("confirm"))) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    setPending(true);
    try {
      const { error, response } = await publicApi.POST("/v1/auth/password/reset", {
        body: { token, password },
      });
      if (response.ok) router.replace("/sign-in?reset=1");
      else setFailure(toFailure(error, response));
    } catch {
      setFailure(toFailure(null));
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <h1 className="text-lg font-semibold">{t("resetTitle")}</h1>
      </CardHeader>
      <CardContent className="grid gap-4">
        {!token ? (
          <Alert variant="error">{t("resetInvalid")}</Alert>
        ) : (
          <form onSubmit={onSubmit} className="grid gap-4">
            <Field
              id="password"
              label={t("newPassword")}
              hint={t("passwordHint", { min: PASSWORD_MIN })}
            >
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={PASSWORD_MIN}
                maxLength={128}
              />
            </Field>
            <Field
              id="confirm"
              label={t("confirmPassword")}
              error={mismatch ? t("passwordMismatch") : undefined}
            >
              <Input
                id="confirm"
                name="confirm"
                type="password"
                autoComplete="new-password"
                required
              />
            </Field>
            {failure ? (
              <Alert variant="error">{errorMessage(failure, { 401: "resetInvalid" })}</Alert>
            ) : null}
            <Button type="submit" disabled={pending}>
              {t("setPassword")}
            </Button>
          </form>
        )}
        <Link href="/forgot-password" className="text-sm text-primary hover:underline">
          {t("requestNewLink")}
        </Link>
      </CardContent>
    </Card>
  );
}
