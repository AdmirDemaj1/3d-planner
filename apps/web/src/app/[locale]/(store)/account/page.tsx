import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountView } from "@/components/account/account-view";

export async function generateMetadata() {
  const t = await getTranslations("account");
  return { title: t("title"), robots: { index: false } };
}

export default async function AccountPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <AccountView />;
}
