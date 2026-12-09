import { getTranslations, setRequestLocale } from "next-intl/server";
import { SharedTourPage } from "@/components/tour/tour-pages";

export async function generateMetadata() {
  const t = await getTranslations("tour");
  return { title: t("title"), robots: { index: false } };
}

export default async function SharedTour({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}) {
  const { locale, token } = await params;
  setRequestLocale(locale);
  return <SharedTourPage token={token} />;
}
