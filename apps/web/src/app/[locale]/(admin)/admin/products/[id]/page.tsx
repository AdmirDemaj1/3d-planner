import { getTranslations, setRequestLocale } from "next-intl/server";
import { AdminProductEditor } from "@/components/admin/catalog/product-editor";

export async function generateMetadata() {
  const t = await getTranslations("adminCatalog");
  return { title: t("details"), robots: { index: false } };
}

export default async function AdminProductPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  return <AdminProductEditor id={id} />;
}
