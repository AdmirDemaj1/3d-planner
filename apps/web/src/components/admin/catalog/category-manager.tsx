"use client";

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Input,
  Select,
  Spinner,
} from "@homecraft/ui";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { type ApiFailure, type Schemas, publicApi, toFailure } from "@/lib/api";
import { api } from "@/lib/auth/session";
import { useErrorMessage } from "@/lib/auth/use-error-message";

type Category = Schemas["CategoryDto"];
const PLACEMENTS = ["floor", "wall", "ceiling", "on_surface", "outdoor"] as const;

function Row({
  category,
  index,
  total,
  onMove,
  onSaved,
  onDelete,
}: {
  category: Category;
  index: number;
  total: number;
  onMove: (from: number, to: number) => void;
  onSaved: () => void;
  onDelete: (id: string) => void;
}) {
  const t = useTranslations("adminCatalog");
  const errorMessage = useErrorMessage();
  const [failure, setFailure] = useState<ApiFailure | null>(null);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const { error, response } = await api.PATCH("/v1/admin/categories/{id}", {
      params: { path: { id: category.id } },
      body: {
        nameEn: String(f.get("nameEn")),
        nameAr: String(f.get("nameAr")),
        placement: String(f.get("placement")) as Category["placement"],
      },
    });
    if (response.ok) {
      setFailure(null);
      onSaved();
    } else setFailure(toFailure(error, response));
  }

  return (
    <li className="grid gap-2 py-3" data-testid="category-row">
      <form onSubmit={save} className="grid items-end gap-2 md:grid-cols-[auto_1fr_1fr_10rem_auto]">
        <div className="flex gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={index === 0}
            onClick={() => onMove(index, index - 1)}
            aria-label={t("moveUp")}
          >
            <ArrowUp aria-hidden className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={index === total - 1}
            onClick={() => onMove(index, index + 1)}
            aria-label={t("moveDown")}
          >
            <ArrowDown aria-hidden className="size-4" />
          </Button>
        </div>
        <Field id={`en-${category.id}`} label={`${t("nameEn")} · /${category.slug}`}>
          <Input
            id={`en-${category.id}`}
            name="nameEn"
            dir="ltr"
            defaultValue={category.nameEn}
            required
            minLength={2}
            maxLength={80}
          />
        </Field>
        <Field id={`ar-${category.id}`} label={t("nameAr")}>
          <Input
            id={`ar-${category.id}`}
            name="nameAr"
            dir="rtl"
            defaultValue={category.nameAr}
            required
            minLength={2}
            maxLength={80}
          />
        </Field>
        <Field id={`pl-${category.id}`} label={t("placement")}>
          <Select id={`pl-${category.id}`} name="placement" defaultValue={category.placement}>
            {PLACEMENTS.map((p) => (
              <option key={p} value={p}>
                {t(`placements.${p}`)}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex gap-1">
          <Button type="submit" variant="outline" size="sm">
            {t("save")}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => onDelete(category.id)}>
            {t("delete")}
          </Button>
        </div>
      </form>
      {failure ? <Alert variant="error">{errorMessage(failure)}</Alert> : null}
    </li>
  );
}

function Manager() {
  const t = useTranslations("adminCatalog");
  const errorMessage = useErrorMessage();
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await publicApi.GET("/v1/categories");
    setCategories(data ?? []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function move(from: number, to: number) {
    if (!categories) return;
    const next = [...categories];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    setCategories(next);
    const { data, error, response } = await api.POST("/v1/admin/categories/reorder", {
      body: { ids: next.map((c) => c.id) },
    });
    if (data) setCategories(data);
    else {
      setFailure(toFailure(error, response));
      await load();
    }
  }

  async function remove(id: string) {
    if (!window.confirm(t("confirmDeleteCategory"))) return;
    const { error, response } = await api.DELETE("/v1/admin/categories/{id}", {
      params: { path: { id } },
    });
    if (response.ok) {
      setFailure(null);
      await load();
    } else setFailure(toFailure(error, response));
  }

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const { error, response } = await api.POST("/v1/admin/categories", {
      body: {
        slug: String(f.get("slug")),
        nameEn: String(f.get("nameEn")),
        nameAr: String(f.get("nameAr")),
        placement: String(f.get("placement")) as Category["placement"],
      },
    });
    if (response.ok) {
      form.reset();
      setFailure(null);
      setNotice(t("categoryAdded"));
      await load();
    } else setFailure(toFailure(error, response));
  }

  if (!categories) return <Spinner label={t("loading")} />;
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold">{t("categoriesTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("categoriesIntro")}</p>
      </div>
      {failure ? (
        <Alert variant="error">{errorMessage(failure, { 409: "categoryInUse" })}</Alert>
      ) : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      <ul className="divide-y divide-border" data-testid="category-list">
        {categories.map((c, i) => (
          <Row
            key={`${c.id}-${c.sortOrder}`}
            category={c}
            index={i}
            total={categories.length}
            onMove={move}
            onSaved={() => setNotice(t("saved"))}
            onDelete={remove}
          />
        ))}
      </ul>
      <Card>
        <CardHeader>
          <CardTitle>{t("addCategory")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={add} className="grid items-end gap-3 md:grid-cols-4">
            <Field id="new-slug" label={t("slug")} hint={t("slugHint")}>
              <Input
                id="new-slug"
                name="slug"
                dir="ltr"
                required
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                maxLength={80}
              />
            </Field>
            <Field id="new-en" label={t("nameEn")}>
              <Input id="new-en" name="nameEn" dir="ltr" required minLength={2} maxLength={80} />
            </Field>
            <Field id="new-ar" label={t("nameAr")}>
              <Input id="new-ar" name="nameAr" dir="rtl" required minLength={2} maxLength={80} />
            </Field>
            <Field id="new-pl" label={t("placement")}>
              <Select id="new-pl" name="placement" defaultValue="floor">
                {PLACEMENTS.map((p) => (
                  <option key={p} value={p}>
                    {t(`placements.${p}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Button type="submit" className="justify-self-start">
              {t("addCategory")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

export function CategoryManager() {
  return <RequireAuth roles={["admin"]}>{() => <Manager />}</RequireAuth>;
}
