"use client";

import { Alert, Badge, Button, Field, Input, Select, Spinner } from "@homecraft/ui";
import { type FitWarning, checkFit, formatLength } from "@homecraft/geometry";
import { Box, Lock, RotateCcw, RotateCw, Unlock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "@/i18n/navigation";
import { API_URL, type Schemas, publicApi } from "@/lib/api";
import { api } from "@/lib/auth/session";
import { loadCart } from "@/lib/cart";
import { formatPrice } from "@/lib/format";
import { VARIANT_MIME, addVariantAt } from "@/planner/actions";
import { ensureVariants, sizeOf, useCatalog } from "@/planner/catalog";
import { FLOOR_MATERIALS, WALL_FINISHES } from "@/planner/materials";
import { fitItems } from "@/planner/placement";
import { planner, usePlanner } from "@/planner/store";
import { AlternativeChips, BudgetMeter, CompleteTheLook } from "./assistant-panels";

type Card = Schemas["ProductCardDto"];

/** Fit warnings for the current floor (shared by the item panel and the summary). */
export function useFitWarnings(): FitWarning[] {
  const scene = usePlanner((s) => s.scene);
  const variants = useCatalog((s) => s.variants);
  return useMemo(() => {
    const floor = scene.floors[0];
    return floor ? checkFit(floor, fitItems(floor.items, sizeOf(variants))) : [];
  }, [scene, variants]);
}

/** Loads catalog details for every variant in the scene. */
export function useSceneVariants(): void {
  const scene = usePlanner((s) => s.scene);
  const ids = useMemo(
    () =>
      [...new Set(scene.floors.flatMap((f) => f.items.map((i) => i.variantId)))].sort().join(","),
    [scene],
  );
  useEffect(() => {
    if (ids) void ensureVariants(ids.split(","));
  }, [ids]);
}

// ---------------------------------------------------------------------------
// Product browser
// ---------------------------------------------------------------------------

export function ProductPanel() {
  const t = useTranslations("planner");
  const locale = useLocale();
  const { scene, selection } = usePlanner();
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [fits, setFits] = useState(false);
  const [items, setItems] = useState<Card[] | null>(null);
  const [categories, setCategories] = useState<Schemas["CategoryDto"][]>([]);
  const [added, setAdded] = useState<string | null>(null);

  useEffect(() => {
    publicApi
      .GET("/v1/categories")
      .then(({ data }) => setCategories(data ?? []))
      .catch(() => setCategories([]));
  }, []);

  // "Fits in this room": the selected (or first) room's bounding box limits width and depth.
  const roomLimit = useMemo(() => {
    const floor = scene.floors[0]!;
    const room =
      (selection?.kind === "room" && floor.rooms.find((r) => r.id === selection.id)) ||
      floor.rooms[0];
    if (!room) return null;
    const xs = room.polygon.map((p) => p[0]);
    const zs = room.polygon.map((p) => p[1]);
    const a = Math.max(...xs) - Math.min(...xs);
    const b = Math.max(...zs) - Math.min(...zs);
    return { maxWidthMm: Math.max(a, b), maxDepthMm: Math.min(a, b), name: room.name };
  }, [scene, selection]);

  useEffect(() => {
    const handle = setTimeout(() => {
      setItems(null);
      publicApi
        .GET("/v1/products", {
          params: {
            query: {
              pageSize: 30,
              ...(q ? { q } : {}),
              ...(category ? { category } : {}),
              ...(fits && roomLimit
                ? { maxWidthMm: roomLimit.maxWidthMm, maxDepthMm: roomLimit.maxDepthMm }
                : {}),
            },
          },
        })
        .then(async ({ data }) => {
          const list = data?.items ?? [];
          setItems(list);
          // Pre-load planner details so dropping is instant.
          await ensureVariants(list.map((c) => c.variantId));
        })
        .catch(() => setItems([]));
    }, 250);
    return () => clearTimeout(handle);
  }, [q, category, fits, roomLimit]);

  return (
    <section className="grid gap-3" data-testid="product-panel">
      <Input
        type="search"
        placeholder={t("searchProducts")}
        aria-label={t("searchProducts")}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <Select
        aria-label={t("category")}
        value={category}
        onChange={(e) => setCategory(e.target.value)}
      >
        <option value="">{t("allCategories")}</option>
        {categories.map((c) => (
          <option key={c.slug} value={c.slug}>
            {locale === "ar" ? c.nameAr : c.nameEn}
          </option>
        ))}
      </Select>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={fits}
          onChange={(e) => setFits(e.target.checked)}
          disabled={!roomLimit}
        />
        {t("fitsRoom")}
        {fits && roomLimit ? (
          <span className="text-xs text-muted-foreground" dir="ltr">
            ≤ {formatLength(roomLimit.maxWidthMm, "cm")}
          </span>
        ) : null}
      </label>
      {!items ? (
        <Spinner label={t("loading")} />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noProducts")}</p>
      ) : (
        <ul className="grid gap-2" data-testid="planner-products">
          {items.map((c) => {
            const title = locale === "ar" ? c.titleAr : c.titleEn;
            return (
              <li
                key={c.productId}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(VARIANT_MIME, c.variantId);
                  e.dataTransfer.effectAllowed = "copy";
                }}
                className="flex cursor-grab items-center gap-2 rounded-md border border-border p-2 text-sm active:cursor-grabbing"
                data-testid="planner-product"
              >
                {c.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- API-hosted thumbnail
                  <img
                    src={`${API_URL}${c.imageUrl}`}
                    alt=""
                    className="size-10 rounded object-cover"
                  />
                ) : (
                  <Box aria-hidden className="size-10 rounded bg-muted p-2 text-muted-foreground" />
                )}
                <span className="grid min-w-0 flex-1">
                  <span className="truncate font-medium">{title}</span>
                  <span className="text-xs text-muted-foreground" dir="ltr">
                    {formatLength(c.widthMm, "cm")} × {formatLength(c.depthMm, "cm")} ·{" "}
                    {formatPrice(c.priceMinor, c.currency, locale)}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    if (await addVariantAt(c.variantId)) setAdded(c.productId);
                  }}
                  aria-label={`${t("add")} ${title}`}
                >
                  {added === c.productId ? "✓" : t("add")}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">{t("dragHint")}</p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Item properties
// ---------------------------------------------------------------------------

export function ItemProperties({ id }: { id: string }) {
  const t = useTranslations("planner");
  const locale = useLocale();
  const { scene, readOnly } = usePlanner();
  const item = scene.floors[0]!.items.find((i) => i.id === id);
  const v = useCatalog((s) => (item?.variantId ? s.variants[item.variantId] : undefined));
  const warnings = useFitWarnings().filter((w) => w.itemId === id);
  const [siblings, setSiblings] = useState<Schemas["PublicVariantDto"][]>([]);
  const [rot, setRot] = useState("");

  useEffect(() => setRot(item ? String(item.rotY) : ""), [item?.rotY]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!v) return;
    publicApi
      .GET("/v1/products/{slug}", { params: { path: { slug: v.slug } } })
      .then(({ data }) => {
        setSiblings(data?.variants ?? []);
        if (data) void ensureVariants(data.variants.map((x) => x.id));
      })
      .catch(() => setSiblings([]));
  }, [v?.slug]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!item) return null;
  if (!v && !item.custom) return <Spinner label={t("loading")} />;
  const locked = !!item.locked;
  const rotate = (delta: number) =>
    planner.dispatch({ type: "rotateItem", id, rotY: item.rotY + delta });

  return (
    <section className="grid gap-3" data-testid="item-properties">
      {item.custom ? (
        <div>
          <h2 className="font-semibold">{item.custom.name}</h2>
          <p className="text-sm text-muted-foreground" dir="ltr" data-testid="item-dimensions">
            {formatLength(item.custom.widthMm, "cm")} × {formatLength(item.custom.depthMm, "cm")} ×{" "}
            {formatLength(item.custom.heightMm, "cm")}
          </p>
          <Badge className="mt-1" data-testid="own-item-note">
            {t("own.notForSale")}
          </Badge>
        </div>
      ) : v ? (
        <div>
          <h2 className="font-semibold">{locale === "ar" ? v.titleAr : v.titleEn}</h2>
          <p className="text-sm text-muted-foreground" dir="ltr" data-testid="item-dimensions">
            {formatLength(v.widthMm, "cm")} × {formatLength(v.depthMm, "cm")} ×{" "}
            {formatLength(v.heightMm, "cm")}
          </p>
          <p className="text-sm">{formatPrice(v.priceMinor, v.currency, locale)}</p>
          <Link
            href={`/p/${v.slug}`}
            className="text-xs text-primary hover:underline"
            target="_blank"
          >
            {t("viewProduct")}
          </Link>
        </div>
      ) : null}
      {warnings.length ? (
        <Alert variant="warning" data-testid="item-warnings">
          <ul className="grid gap-1">
            {warnings.map((w, i) => (
              <li key={i}>{t(`warnings.${w.code}`)}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {!readOnly ? (
        <>
          {item.variantId && !locked ? (
            <AlternativeChips id={id} variantId={item.variantId} />
          ) : null}
          {siblings.length > 1 ? (
            <Field id="item-variant" label={t("variant")}>
              <Select
                id="item-variant"
                value={item.variantId ?? ""}
                onChange={(e) =>
                  planner.dispatch({ type: "swapVariant", id, variantId: e.target.value })
                }
              >
                {siblings.map((s) => (
                  <option key={s.id} value={s.id}>
                    {(locale === "ar" ? s.nameAr : s.nameEn) || s.sku}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <div className="flex items-end gap-2">
            <Field id="item-rotation" label={t("rotation")}>
              <Input
                id="item-rotation"
                inputMode="decimal"
                dir="ltr"
                value={rot}
                disabled={locked}
                onChange={(e) => setRot(e.target.value)}
                onBlur={() =>
                  Number.isFinite(Number(rot)) &&
                  planner.dispatch({ type: "rotateItem", id, rotY: Number(rot) })
                }
                onKeyDown={(e) =>
                  e.key === "Enter" &&
                  Number.isFinite(Number(rot)) &&
                  planner.dispatch({ type: "rotateItem", id, rotY: Number(rot) })
                }
                className="w-24"
              />
            </Field>
            <Button
              size="icon"
              variant="outline"
              disabled={locked}
              onClick={() => rotate(-15)}
              aria-label={t("rotateLeft")}
            >
              <RotateCcw aria-hidden className="size-4" />
            </Button>
            <Button
              size="icon"
              variant="outline"
              disabled={locked}
              onClick={() => rotate(15)}
              aria-label={t("rotateRight")}
            >
              <RotateCw aria-hidden className="size-4" />
            </Button>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => planner.dispatch({ type: "setItemLocked", id, locked: !locked })}
            >
              {locked ? (
                <Unlock aria-hidden className="size-4" />
              ) : (
                <Lock aria-hidden className="size-4" />
              )}
              {locked ? t("unlock") : t("lock")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={locked}
              onClick={() => planner.dispatch({ type: "deleteItem", id })}
            >
              {t("remove")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("itemHint")}</p>
        </>
      ) : null}
    </section>
  );
}

export function FloorMaterialPicker({
  roomId,
  value,
}: {
  roomId: string;
  value?: string | undefined;
}) {
  const t = useTranslations("planner");
  return (
    <Field id="room-floor" label={t("floorMaterial")}>
      <Select
        id="room-floor"
        value={value ?? "oak"}
        onChange={(e) =>
          planner.dispatch({ type: "setRoomFloor", id: roomId, material: e.target.value })
        }
      >
        {Object.keys(FLOOR_MATERIALS).map((m) => (
          <option key={m} value={m}>
            {t(`floors.${m}`)}
          </option>
        ))}
      </Select>
    </Field>
  );
}

export function WallFinishPicker({
  wallIds,
  value,
  label,
}: {
  wallIds: string[];
  value?: string | undefined;
  label: string;
}) {
  const t = useTranslations("planner");
  return (
    <Field id={`wall-finish-${wallIds.length}`} label={label}>
      <Select
        id={`wall-finish-${wallIds.length}`}
        value={value ?? "white"}
        onChange={(e) =>
          planner.dispatch({ type: "setWallMaterial", ids: wallIds, material: e.target.value })
        }
      >
        {Object.keys(WALL_FINISHES).map((m) => (
          <option key={m} value={m}>
            {t(`walls.${m}`)}
          </option>
        ))}
      </Select>
    </Field>
  );
}

// ---------------------------------------------------------------------------
// Design summary: price, vendors, stock, warnings, cart, share
// ---------------------------------------------------------------------------

export function DesignSummary({
  designId,
  flush,
}: {
  designId: string | null;
  flush: () => Promise<boolean>;
}) {
  const t = useTranslations("planner");
  const locale = useLocale();
  const { scene, readOnly } = usePlanner();
  const variants = useCatalog((s) => s.variants);
  const warnings = useFitWarnings();
  const [result, setResult] = useState<{ added: number; skipped: number } | null>(null);
  const [pending, setPending] = useState(false);
  const [shareToken, setShareToken] = useState<string | null>(null);

  const lines = useMemo(() => {
    const counts = new Map<string, number>();
    for (const i of scene.floors.flatMap((f) => f.items)) {
      // Own items are never priced or sold.
      if (i.variantId) counts.set(i.variantId, (counts.get(i.variantId) ?? 0) + 1);
    }
    return [...counts.entries()].map(([variantId, quantity]) => ({
      variantId,
      quantity,
      v: variants[variantId],
    }));
  }, [scene, variants]);
  const ownCount = scene.floors.flatMap((f) => f.items).filter((i) => i.custom).length;
  const total = lines.reduce((sum, l) => sum + (l.v ? l.v.priceMinor * l.quantity : 0), 0);
  const itemCount = lines.reduce((n, l) => n + l.quantity, 0);
  const short = lines.filter((l) => l.v && l.v.stock < l.quantity);

  const addAll = useCallback(async () => {
    if (!designId) return;
    setPending(true);
    setResult(null);
    try {
      // Save first, then buy exactly what the server's bill of materials says (live prices and stock).
      await flush();
      const { data: bom } = await api.GET("/v1/designs/{id}/bom", {
        params: { path: { id: designId } },
      });
      const buyable = (bom?.lines ?? []).filter((l) => l.status === "in_stock");
      if (buyable.length === 0) {
        setResult({ added: 0, skipped: bom?.lines.length ?? 0 });
        return;
      }
      const { data } = await api.POST("/v1/cart/items/bulk", {
        body: { items: buyable.map((l) => ({ variantId: l.variantId, quantity: l.quantity })) },
      });
      await loadCart();
      const added =
        data?.cart.items
          .filter((i) => buyable.some((b) => b.variantId === i.variantId))
          .reduce((n, i) => n + i.quantity, 0) ?? 0;
      setResult({
        added: Math.min(
          added,
          buyable.reduce((n, l) => n + l.quantity, 0),
        ),
        skipped: (bom?.lines.length ?? 0) - buyable.length + (data?.skipped.length ?? 0),
      });
    } finally {
      setPending(false);
    }
  }, [designId, flush]);

  async function share(on: boolean) {
    if (!designId) return;
    if (on) {
      const { data } = await api.POST("/v1/designs/{id}/share", {
        params: { path: { id: designId } },
      });
      setShareToken(data?.token ?? null);
    } else {
      await api.DELETE("/v1/designs/{id}/share", { params: { path: { id: designId } } });
      setShareToken(null);
    }
  }

  const shareUrl =
    shareToken && typeof window !== "undefined"
      ? `${window.location.origin}/${locale}/s/${shareToken}`
      : null;

  return (
    <section className="grid gap-4" data-testid="design-summary">
      <div>
        <h2 className="font-semibold">{t("summary")}</h2>
        <p className="text-2xl font-semibold" data-testid="design-total">
          {formatPrice(total, "AED", locale)}
        </p>
        <p className="text-sm text-muted-foreground" data-testid="design-item-count">
          {t("itemCount", { count: itemCount })}
        </p>
        {ownCount ? (
          <p className="text-sm text-muted-foreground" data-testid="design-own-count">
            {t("own.inDesign", { count: ownCount })}
          </p>
        ) : null}
      </div>
      {designId && !readOnly ? <BudgetMeter designId={designId} total={total} /> : null}
      {lines.length ? (
        <ul className="grid gap-1 text-sm" data-testid="design-lines">
          {lines.map(({ variantId, quantity, v }) => (
            <li key={variantId} className="flex justify-between gap-2">
              <span className="truncate">
                {quantity} × {v ? (locale === "ar" ? v.titleAr : v.titleEn) : t("unavailable")}
              </span>
              <span dir="ltr">
                {v ? formatPrice(v.priceMinor * quantity, v.currency, locale) : "—"}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("noItems")}</p>
      )}
      {lines.length ? (
        <div className="text-sm">
          <h3 className="font-medium">{t("byVendor")}</h3>
          <p className="flex justify-between">
            <span>HomeCraft</span>
            <span dir="ltr">{formatPrice(total, "AED", locale)}</span>
          </p>
        </div>
      ) : null}
      {short.length ? (
        <Alert variant="warning">{t("stockWarning", { count: short.length })}</Alert>
      ) : null}
      {warnings.length ? (
        <Alert variant="warning" data-testid="fit-summary">
          {t("fitWarnings", { count: new Set(warnings.map((w) => w.itemId)).size })}
        </Alert>
      ) : null}
      {!readOnly && designId ? (
        <>
          <Button
            onClick={addAll}
            disabled={pending || itemCount === 0}
            data-testid="add-design-to-cart"
          >
            {pending ? t("adding") : t("addDesignToCart")}
          </Button>
          {result ? (
            <Alert
              variant={result.skipped ? "warning" : "success"}
              data-testid="design-cart-result"
            >
              {t("addedToCart", { count: result.added })}
              {result.skipped ? ` ${t("skippedItems", { count: result.skipped })}` : ""}{" "}
              <Link href="/cart" className="font-medium underline">
                {t("viewCart")}
              </Link>
            </Alert>
          ) : null}
          <div className="border-t border-border pt-3">
            <CompleteTheLook designId={designId} flush={flush} />
          </div>
          <div className="grid gap-2 border-t border-border pt-3">
            <h3 className="font-medium">{t("share")}</h3>
            {shareUrl ? (
              <>
                <Input
                  readOnly
                  value={shareUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label={t("shareLink")}
                  data-testid="share-url"
                  dir="ltr"
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void navigator.clipboard?.writeText(shareUrl)}
                  >
                    {t("copyLink")}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void share(false)}>
                    {t("stopSharing")}
                  </Button>
                </div>
              </>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void share(true)}
                data-testid="share-design"
              >
                {t("createShareLink")}
              </Button>
            )}
          </div>
        </>
      ) : null}
      <Badge className="justify-self-start">{t("pricesLive")}</Badge>
    </section>
  );
}
