import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { AccountMenu } from "./auth/account-menu";
import { LocaleSwitcher } from "./locale-switcher";

/** Shared shell for the vendor portal and admin console: side bar + content. */
export function PortalShell({
  title,
  nav,
  children,
}: {
  title: string;
  nav: { href: string; label: string }[];
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <aside className="border-b border-border bg-muted p-4 md:w-60 md:border-e md:border-b-0">
        <Link href="/" className="font-semibold">
          HomeCraft
        </Link>
        <p className="mt-1 text-sm text-muted-foreground">{title}</p>
        <nav aria-label={title} className="mt-4 grid gap-1">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded px-2 py-1.5 text-sm hover:bg-secondary"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="mt-4 flex items-center gap-2">
          <LocaleSwitcher />
          <AccountMenu />
        </div>
      </aside>
      <main id="main" className="flex-1 p-6">
        {children}
      </main>
    </div>
  );
}
