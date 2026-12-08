import { getTranslations, setRequestLocale } from "next-intl/server";
import { Suspense } from "react";
import { CartView } from "@/components/cart/cart-view";

export async function generateMetadata() {
  const t = await getTranslations("cart");
  return { title: t("title"), robots: { index: false } };
}

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <Suspense>
      <CartView />
    </Suspense>
  );
}
