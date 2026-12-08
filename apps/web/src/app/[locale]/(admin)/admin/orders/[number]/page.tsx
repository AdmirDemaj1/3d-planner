import { getTranslations, setRequestLocale } from "next-intl/server";
import { Suspense } from "react";
import { AdminOrderPage } from "@/components/orders/order-views";

export async function generateMetadata() {
  const t = await getTranslations("orders");
  return { title: t("title"), robots: { index: false } };
}

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; number: string }>;
}) {
  const { locale, number } = await params;
  setRequestLocale(locale);
  return (
    <Suspense>
      <AdminOrderPage number={number} />
    </Suspense>
  );
}
