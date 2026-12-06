import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { PortalShell } from "@/components/portal-shell";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("admin");
  return <PortalShell title={t("title")}>{children}</PortalShell>;
}
