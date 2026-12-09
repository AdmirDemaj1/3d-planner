"use client";

import { Alert, Button, Field, Input, Select, Spinner } from "@homecraft/ui";
import { formatLength } from "@homecraft/geometry";
import type { CustomItem } from "@homecraft/scene-schema";
import { Camera, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";
import type { Schemas } from "@/lib/api";
import { api, authorizedFetch } from "@/lib/auth/session";
import { OWN_ITEM_MIME, addCustomAt } from "@/planner/actions";

type OwnItem = Schemas["OwnItemDto"];
const PLACEMENTS = ["floor", "wall", "ceiling", "on_surface"] as const;

export function toCustom(item: OwnItem): CustomItem {
  return {
    name: item.name,
    widthMm: item.widthMm,
    depthMm: item.depthMm,
    heightMm: item.heightMm,
    placement: item.placement,
    ...(item.colour ? { colour: item.colour } : {}),
    ownItemId: item.id,
  };
}

/** Private photo, loaded with the user's token. */
function Photo({ url, alt }: { url: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    void authorizedFetch(url).then(async (res) => {
      if (!res.ok || cancelled) return;
      objectUrl = URL.createObjectURL(await res.blob());
      setSrc(objectUrl);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);
  if (!src) return <span className="size-10 rounded bg-muted" />;
  // eslint-disable-next-line @next/next/no-img-element -- private blob URL
  return <img src={src} alt={alt} className="size-10 rounded object-cover" />;
}

/** Reads a length in cm from a form field and returns whole mm, or null. */
function cmToMmField(value: FormDataEntryValue | null): number | null {
  const n = Number(String(value ?? "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 10) : null;
}

export function OwnItemsPanel() {
  const t = useTranslations("planner.own");
  const [items, setItems] = useState<OwnItem[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<string | null>(null);

  useEffect(() => {
    void api.GET("/v1/my-items").then(({ data }) => setItems(data ?? []));
  }, []);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const widthMm = cmToMmField(form.get("width"));
    const depthMm = cmToMmField(form.get("depth"));
    const heightMm = cmToMmField(form.get("height"));
    const name = String(form.get("name") ?? "").trim();
    if (!name || !widthMm || !depthMm || !heightMm) return setError(t("errors.size"));
    setError(null);
    const { data, response } = await api.POST("/v1/my-items", {
      body: {
        name,
        widthMm,
        depthMm,
        heightMm,
        placement: String(form.get("placement")) as OwnItem["placement"],
        colour: String(form.get("colour")),
      },
    });
    if (!data) return setError(response.status === 409 ? t("errors.limit") : t("errors.size"));
    setItems((list) => [data, ...(list ?? [])]);
    setAdding(false);
    // Put it straight into the design: that is almost always why it was created.
    if (addCustomAt(toCustom(data))) setPlaced(data.id);
  }

  async function remove(item: OwnItem) {
    if (!window.confirm(t("confirmDelete", { name: item.name }))) return;
    await api.DELETE("/v1/my-items/{id}", { params: { path: { id: item.id } } });
    setItems((list) => (list ?? []).filter((x) => x.id !== item.id));
  }

  async function setPhoto(item: OwnItem, file: File) {
    const body = new FormData();
    body.append("photo", file);
    const res = await authorizedFetch(`/v1/my-items/${item.id}/photo`, { method: "POST", body });
    if (!res.ok) return setError(t("errors.photo"));
    const updated = (await res.json()) as OwnItem;
    setItems((list) => (list ?? []).map((x) => (x.id === updated.id ? updated : x)));
  }

  return (
    <section className="grid gap-3" data-testid="own-items-panel">
      <p className="text-sm text-muted-foreground">{t("intro")}</p>
      {adding ? (
        <form
          onSubmit={create}
          className="grid gap-2 rounded-lg border border-border p-3"
          data-testid="own-item-form"
        >
          <Field id="own-name" label={t("name")}>
            <Input
              id="own-name"
              name="name"
              maxLength={80}
              required
              placeholder={t("namePlaceholder")}
            />
          </Field>
          <div className="grid grid-cols-3 gap-2">
            <Field id="own-width" label={t("width")}>
              <Input id="own-width" name="width" inputMode="decimal" dir="ltr" required />
            </Field>
            <Field id="own-depth" label={t("depth")}>
              <Input id="own-depth" name="depth" inputMode="decimal" dir="ltr" required />
            </Field>
            <Field id="own-height" label={t("height")}>
              <Input id="own-height" name="height" inputMode="decimal" dir="ltr" required />
            </Field>
          </div>
          <div className="grid grid-cols-[1fr_auto] items-end gap-2">
            <Field id="own-placement" label={t("placement")}>
              <Select id="own-placement" name="placement" defaultValue="floor">
                {PLACEMENTS.map((p) => (
                  <option key={p} value={p}>
                    {t(`placements.${p}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="own-colour" label={t("colour")}>
              <input
                id="own-colour"
                name="colour"
                type="color"
                defaultValue="#b9a88f"
                className="h-9 w-12 rounded border border-border"
              />
            </Field>
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm" data-testid="save-own-item">
              {t("saveAndPlace")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
              {t("cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <Button variant="outline" onClick={() => setAdding(true)} data-testid="add-own-item">
          {t("add")}
        </Button>
      )}
      {error ? <Alert variant="error">{error}</Alert> : null}
      {!items ? (
        <Spinner label={t("loading")} />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="grid gap-2" data-testid="own-items">
          {items.map((item) => (
            <li
              key={item.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(OWN_ITEM_MIME, JSON.stringify(toCustom(item)));
                e.dataTransfer.effectAllowed = "copy";
              }}
              className="flex cursor-grab items-center gap-2 rounded-md border border-border p-2 text-sm"
              data-testid="own-item"
            >
              {item.photoUrl ? (
                <Photo url={item.photoUrl} alt="" />
              ) : (
                <span
                  aria-hidden
                  className="size-10 rounded border border-border"
                  style={{ background: item.colour ?? "#b9a88f" }}
                />
              )}
              <span className="grid min-w-0 flex-1">
                <span className="truncate font-medium">{item.name}</span>
                <span className="text-xs text-muted-foreground" dir="ltr">
                  {formatLength(item.widthMm, "cm")} × {formatLength(item.depthMm, "cm")} ×{" "}
                  {formatLength(item.heightMm, "cm")}
                </span>
              </span>
              <label className="cursor-pointer rounded p-1 hover:bg-muted" title={t("photo")}>
                <Camera aria-hidden className="size-4" />
                <span className="sr-only">{t("photo")}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void setPhoto(item, file);
                  }}
                />
              </label>
              <Button
                size="sm"
                variant="outline"
                onClick={() => addCustomAt(toCustom(item)) && setPlaced(item.id)}
                aria-label={`${t("place")} ${item.name}`}
              >
                {placed === item.id ? "✓" : t("place")}
              </Button>
              <Button
                size="icon"
                variant="ghost"
                onClick={() => void remove(item)}
                aria-label={`${t("delete")} ${item.name}`}
              >
                <Trash2 aria-hidden className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">{t("privacy")}</p>
    </section>
  );
}
