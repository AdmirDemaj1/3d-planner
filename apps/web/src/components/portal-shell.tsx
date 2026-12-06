import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { LocaleSwitcher } from "./locale-switcher";

/** Shared shell for the vendor portal and admin console: side bar + content. */
export function PortalShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <aside className="border-b border-border bg-muted p-4 md:w-60 md:border-e md:border-b-0">
        <Link href="/" className="font-semibold">
          HomeCraft
        </Link>
        <p className="mt-1 text-sm text-muted-foreground">{title}</p>
        <div className="mt-4">
          <LocaleSwitcher />
        </div>
      </aside>
      <main id="main" className="flex-1 p-6">
        {children}
      </main>
    </div>
  );
}
