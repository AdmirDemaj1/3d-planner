/**
 * PLACEHOLDER until the catalog API exists (Sprint 2/4). Categories are data, not code:
 * the real list, names and placement rules come from the database and admins can add more.
 * Names live in messages/<locale>.json under "categories.<slug>".
 */
export const LAUNCH_CATEGORY_SLUGS = [
  "beds-mattresses",
  "tables-chairs",
  "sofas-armchairs",
  "desks-desk-chairs",
  "outdoor",
  "textiles-rugs",
  "storage-organisation",
  "baby-children",
  "decoration",
  "lighting",
  "cookware-tableware",
  "bathroom",
  "laundry-cleaning",
  "plants-pots",
  "kitchen-appliances",
  "home-improvement",
  "smart-home",
  "home-electronics",
  "pet-products",
  "small-storage-organisers",
  "window-treatments",
] as const;

export type LaunchCategorySlug = (typeof LAUNCH_CATEGORY_SLUGS)[number];
