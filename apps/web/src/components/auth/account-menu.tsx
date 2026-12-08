"use client";

import { User } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import { hasAnyRole, signOut, useSession } from "@/lib/auth/session";

/** Header account control: "Sign in" when anonymous, otherwise a menu with portal links. */
export function AccountMenu() {
  const t = useTranslations("header");
  const { status, user } = useSession();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent
          ? e.key === "Escape"
          : !rootRef.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  if (status !== "authenticated" || !user) {
    return (
      <Link
        href="/sign-in"
        className="inline-flex items-center gap-1 rounded-md px-2 py-2 text-sm font-medium hover:bg-muted"
        aria-busy={status === "loading"}
        data-testid="sign-in-link"
      >
        <User aria-hidden className="size-5" />
        <span className="hidden sm:inline">{t("signIn")}</span>
        <span className="sr-only sm:hidden">{t("signIn")}</span>
      </Link>
    );
  }

  const item = "block rounded px-3 py-2 text-sm hover:bg-muted text-start w-full";
  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1 rounded-md px-2 py-2 text-sm font-medium hover:bg-muted"
        data-testid="account-menu"
      >
        <User aria-hidden className="size-5" />
        <span className="hidden max-w-32 truncate sm:inline">{user.name ?? user.email}</span>
        <span className="sr-only sm:hidden">{t("account")}</span>
      </button>
      <div
        id={menuId}
        hidden={!open}
        className="absolute end-0 top-full z-30 mt-1 w-52 rounded-md border border-border bg-background p-1 shadow-lg"
      >
        <Link href="/account" className={item} onClick={() => setOpen(false)}>
          {t("account")}
        </Link>
        <Link href="/orders" className={item} onClick={() => setOpen(false)}>
          {t("orders")}
        </Link>
        {hasAnyRole(user, ["vendor_staff"]) ? (
          <Link href="/vendor" className={item} onClick={() => setOpen(false)}>
            {t("vendorPortal")}
          </Link>
        ) : null}
        {hasAnyRole(user, ["admin"]) ? (
          <Link href="/admin/vendors" className={item} onClick={() => setOpen(false)}>
            {t("adminConsole")}
          </Link>
        ) : null}
        <button
          type="button"
          className={item}
          onClick={async () => {
            setOpen(false);
            await signOut();
            router.replace("/");
          }}
        >
          {t("signOut")}
        </button>
      </div>
    </div>
  );
}
