import { getLocale, getTranslations } from "next-intl/server";
import type { MenuCategory } from "@/components/category-menu";
import { LAUNCH_CATEGORY_SLUGS } from "./launch-categories";
import { getCategories } from "./server-api";

/**
 * Categories for menus and the home page: from the API (admins can add and reorder them),
 * or the 21 launch categories if the API is unreachable, so navigation never disappears.
 */
export async function menuCategories(): Promise<MenuCategory[]> {
  const locale = await getLocale();
  const categories = await getCategories();
  if (categories) {
    return categories
      .filter((c) => !c.parentId)
      .map((c) => ({ slug: c.slug, name: locale === "ar" ? c.nameAr : c.nameEn }));
  }
  const t = await getTranslations("categories");
  return LAUNCH_CATEGORY_SLUGS.map((slug) => ({ slug, name: t(slug) }));
}
