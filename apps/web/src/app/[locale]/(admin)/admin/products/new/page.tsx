import { getTranslations, setRequestLocale } from "next-intl/server";
import { AdminNewProduct } from "@/components/admin/catalog/product-editor";

export async function generateMetadata() {
  const t = await getTranslations("adminCatalog");
  return { title: t("newProduct"), robots: { index: false } };
}

export default async function AdminNewProductPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <AdminNewProduct />;
}
