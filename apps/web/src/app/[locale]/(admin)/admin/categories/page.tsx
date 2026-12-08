import { getTranslations, setRequestLocale } from "next-intl/server";
import { CategoryManager } from "@/components/admin/catalog/category-manager";

export async function generateMetadata() {
  const t = await getTranslations("adminCatalog");
  return { title: t("categoriesTitle"), robots: { index: false } };
}

export default async function AdminCategoriesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <CategoryManager />;
}
