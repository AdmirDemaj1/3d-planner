import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { SITE_URL } from "@/lib/server-api";
import { getSharedDesign } from "./shared-design";
import { SharedDesignPage } from "@/components/planner/planner-pages";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}): Promise<Metadata> {
  const { locale, token } = await params;
  const t = await getTranslations("planner");
  const shared = await getSharedDesign(token);
  const title = shared ? `${shared.design.homeName} · ${t("sharedTitle")}` : t("sharedTitle");
  const description = t("sharedDescription");
  return {
    title,
    description,
    // Shared links are public but unlisted: previews yes, search engines no.
    robots: { index: false },
    openGraph: {
      type: "website",
      title,
      description,
      url: `${SITE_URL}/${locale}/s/${token}`,
    },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function SharedPage({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}) {
  const { locale, token } = await params;
  setRequestLocale(locale);
  return <SharedDesignPage token={token} />;
}
