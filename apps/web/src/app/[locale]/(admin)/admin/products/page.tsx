import { getTranslations, setRequestLocale } from "next-intl/server";
import { AdminProductList } from "@/components/admin/catalog/product-list";

export async function generateMetadata() {
  const t = await getTranslations("adminCatalog");
  return { title: t("title"), robots: { index: false } };
}

export default async function AdminProductsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <AdminProductList />;
}
