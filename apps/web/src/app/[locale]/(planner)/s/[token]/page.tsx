import { getTranslations, setRequestLocale } from "next-intl/server";
import { SharedDesignPage } from "@/components/planner/planner-pages";

export async function generateMetadata() {
  const t = await getTranslations("planner");
  return { title: t("sharedTitle"), robots: { index: false } };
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
