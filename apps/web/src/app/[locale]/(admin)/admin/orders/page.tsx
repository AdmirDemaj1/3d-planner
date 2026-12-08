import { getTranslations, setRequestLocale } from "next-intl/server";
import { Suspense } from "react";
import { AdminOrdersPage } from "@/components/orders/order-views";

export async function generateMetadata() {
  const t = await getTranslations("orders");
  return { title: t("title"), robots: { index: false } };
}

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <Suspense>
      <AdminOrdersPage />
    </Suspense>
  );
}
