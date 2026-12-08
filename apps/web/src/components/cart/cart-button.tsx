"use client";

import { ShoppingCart } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { Link } from "@/i18n/navigation";
import { useSession } from "@/lib/auth/session";
import { loadCart, useCart } from "@/lib/cart";

/** Header cart link with item count. Reloads when the signed-in user changes (merges a guest cart). */
export function CartButton() {
  const t = useTranslations("header");
  const count = useCart((s) => s.cart?.itemCount ?? 0);
  const status = useSession((s) => s.status);
  const userId = useSession((s) => s.user?.id);

  useEffect(() => {
    if (status !== "loading") void loadCart();
  }, [status, userId]);

  return (
    <Link href="/cart" className="relative rounded-md p-2 hover:bg-muted" data-testid="cart-button">
      <ShoppingCart aria-hidden className="size-5" />
      <span className="sr-only">
        {t("cart")} ({count})
      </span>
      {count > 0 ? (
        <span
          aria-hidden
          data-testid="cart-count"
          className="absolute -top-0.5 end-0 grid min-w-5 place-items-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground"
        >
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}
