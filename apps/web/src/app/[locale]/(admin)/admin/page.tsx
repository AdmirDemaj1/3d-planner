import { redirect } from "@/i18n/navigation";

/** The catalog is the admin home (single house vendor, ADR 0008). */
export default async function AdminPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  redirect({ href: "/admin/products", locale });
}
