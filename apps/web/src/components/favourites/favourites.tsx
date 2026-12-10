"use client";

import { Spinner } from "@homecraft/ui";
import { formatLength } from "@homecraft/geometry";
import { Box, Heart } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { API_URL, type Schemas } from "@/lib/api";
import { api, useSession } from "@/lib/auth/session";
import { formatPrice } from "@/lib/format";

/** Saved product ids of the signed-in shopper, loaded once per session. */
const useFavourites = create<{ ids: Set<string> | null; owner: string | null }>(() => ({
  ids: null,
  owner: null,
}));

function useFavouriteIds(): Set<string> | null {
  const user = useSession((s) => s.user);
  const { ids, owner } = useFavourites();
  useEffect(() => {
    if (!user) {
      useFavourites.setState({ ids: null, owner: null });
      return;
    }
    if (owner === user.id) return;
    useFavourites.setState({ owner: user.id });
    void api.GET("/v1/favourites/ids").then(({ data }) => {
      if (useFavourites.getState().owner === user.id)
        useFavourites.setState({ ids: new Set(data ?? []) });
    });
  }, [user, owner]);
  return ids;
}

/** Heart toggle: saves a product for later. Signed-out shoppers are sent to sign in first. */
export function FavouriteButton({
  productId,
  className = "",
  size = "sm",
}: {
  productId: string;
  className?: string;
  size?: "sm" | "md";
}) {
  const t = useTranslations("favourites");
  const status = useSession((s) => s.status);
  const ids = useFavouriteIds();
  const router = useRouter();
  const pathname = usePathname();
  const saved = ids?.has(productId) ?? false;
  const [busy, setBusy] = useState(false);

  async function toggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (status !== "authenticated") {
      router.push(`/sign-in?next=${encodeURIComponent(pathname)}`);
      return;
    }
    setBusy(true);
    const next = new Set(ids ?? []);
    if (saved) {
      next.delete(productId);
      await api.DELETE("/v1/favourites/{productId}", { params: { path: { productId } } });
    } else {
      next.add(productId);
      await api.PUT("/v1/favourites/{productId}", { params: { path: { productId } } });
    }
    useFavourites.setState({ ids: next });
    setBusy(false);
  }

  return (
    <button
      type="button"
      onClick={toggle}
      // Until the session is known, a click could wrongly send a signed-in shopper to sign in.
      disabled={busy || status === "loading"}
      aria-pressed={saved}
      aria-label={saved ? t("remove") : t("save")}
      title={saved ? t("remove") : t("save")}
      className={`inline-flex items-center justify-center rounded-full bg-background/90 shadow-sm hover:bg-background ${size === "sm" ? "size-8" : "size-10"} ${className}`}
      data-testid="favourite-toggle"
    >
      <Heart
        aria-hidden
        className={`${size === "sm" ? "size-4" : "size-5"} ${saved ? "fill-red-600 text-red-600" : "text-foreground"}`}
      />
    </button>
  );
}

/** The shopper's saved products (account page). */
export function FavouritesList() {
  const t = useTranslations("favourites");
  const locale = useLocale();
  const [cards, setCards] = useState<Schemas["ProductCardDto"][] | null>(null);
  const ids = useFavouriteIds();
  useEffect(() => {
    void api.GET("/v1/favourites").then(({ data }) => setCards(data ?? []));
  }, []);
  // Hearts removed here disappear from the list.
  const shown = cards?.filter((c) => !ids || ids.has(c.productId)) ?? null;
  return (
    <section className="grid gap-3" data-testid="favourites">
      <h2 className="text-xl font-semibold">{t("title")}</h2>
      {shown === null ? (
        <Spinner label={t("loading")} />
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {shown.map((c) => {
            const title = locale === "ar" ? c.titleAr : c.titleEn;
            return (
              <li key={c.productId} className="relative grid gap-1" data-testid="favourite-card">
                <Link href={`/p/${c.slug}`} className="grid gap-1">
                  <div className="grid aspect-square place-items-center overflow-hidden rounded-md bg-muted">
                    {c.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- API-hosted image
                      <img
                        src={`${API_URL}${c.imageUrl}`}
                        alt={title}
                        className="size-full object-cover"
                      />
                    ) : (
                      <Box aria-hidden className="size-10 text-muted-foreground" />
                    )}
                  </div>
                  <span className="text-sm font-medium hover:underline">{title}</span>
                </Link>
                <span className="text-xs text-muted-foreground" dir="ltr">
                  {formatLength(c.widthMm, "cm")} × {formatLength(c.depthMm, "cm")}
                </span>
                <span className="text-sm font-semibold">
                  {formatPrice(c.priceMinor, c.currency, locale)}
                </span>
                <FavouriteButton productId={c.productId} className="absolute end-2 top-2" />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
