import { redirect } from "@/i18n/navigation";

/** The vendor review queue is the admin home for now. */
export default async function AdminPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  redirect({ href: "/admin/vendors", locale });
}
