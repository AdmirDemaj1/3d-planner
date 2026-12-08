"use client";

import { Alert, Button, Label, Select } from "@homecraft/ui";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Link } from "@/i18n/navigation";
import type { ApiFailure } from "@/lib/api";
import { useErrorMessage } from "@/lib/auth/use-error-message";
import { addToCart, availableFrom } from "@/lib/cart";

/** Quantity picker + "Add to cart" for one variant. */
export function AddToCart({ variantId, stock }: { variantId: string; stock: number }) {
  const t = useTranslations("cart");
  const errorMessage = useErrorMessage();
  const [quantity, setQuantity] = useState(1);
  const [pending, setPending] = useState(false);
  const [added, setAdded] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const max = Math.min(10, stock);

  async function add() {
    setPending(true);
    setAdded(false);
    const result = await addToCart(variantId, quantity);
    setPending(false);
    setFailure(result);
    setAdded(result === null);
  }

  const available = availableFrom(failure);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2">
        {stock > 0 ? (
          <div className="grid gap-1">
            <Label htmlFor={`qty-${variantId}`}>{t("quantity")}</Label>
            <Select
              id={`qty-${variantId}`}
              value={quantity}
              onChange={(e) => setQuantity(Number(e.target.value))}
              className="w-20"
            >
              {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
        <Button size="lg" onClick={add} disabled={pending || stock === 0} data-testid="add-to-cart">
          {stock === 0 ? t("soldOut") : pending ? t("adding") : t("addToCart")}
        </Button>
      </div>
      {added ? (
        <Alert variant="success" data-testid="added-to-cart">
          {t("added")}{" "}
          <Link href="/cart" className="font-medium underline">
            {t("viewCart")}
          </Link>
        </Alert>
      ) : null}
      {failure ? (
        <Alert variant="error">
          {available !== null ? t("onlyAvailable", { count: available }) : errorMessage(failure)}
        </Alert>
      ) : null}
    </div>
  );
}
