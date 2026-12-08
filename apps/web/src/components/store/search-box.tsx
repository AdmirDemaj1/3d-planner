"use client";

import { Search } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "@/i18n/navigation";
import { type Schemas, publicApi } from "@/lib/api";

type Suggestion = Schemas["SuggestionDto"];

/** Header search with typo-tolerant suggestions (ARIA combobox pattern). */
export function SearchBox() {
  const t = useTranslations("store");
  const locale = useLocale();
  const router = useRouter();
  const listId = useId();
  const [value, setValue] = useState("");
  const [items, setItems] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const text = value.trim();
    if (text.length < 2) {
      setItems([]);
      return;
    }
    const handle = setTimeout(() => {
      publicApi
        .GET("/v1/products/suggest", { params: { query: { q: text } } })
        .then(({ data }) => {
          setItems(data ?? []);
          setActive(-1);
          setOpen(true);
        })
        .catch(() => setItems([]));
    }, 200);
    return () => clearTimeout(handle);
  }, [value]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    setOpen(false);
    const chosen = items[active];
    if (chosen) router.push(`/p/${chosen.slug}`);
    else if (value.trim()) router.push(`/search?q=${encodeURIComponent(value.trim())}`);
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (!open || items.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i <= 0 ? items.length - 1 : i - 1));
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  const showList = open && items.length > 0;
  return (
    <form ref={rootRef} role="search" onSubmit={submit} className="relative w-full max-w-sm">
      <Search
        aria-hidden
        className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <input
        type="search"
        role="combobox"
        aria-label={t("searchLabel")}
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        placeholder={t("searchPlaceholder")}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onFocus={() => items.length && setOpen(true)}
        onKeyDown={onKey}
        className="h-10 w-full rounded-full border border-border bg-muted ps-9 pe-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="search-input"
      />
      <ul
        id={listId}
        role="listbox"
        hidden={!showList}
        className="absolute inset-x-0 top-full z-30 mt-1 rounded-md border border-border bg-background p-1 shadow-lg"
      >
        {items.map((s, i) => (
          <li
            key={s.slug}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => {
              e.preventDefault();
              setOpen(false);
              router.push(`/p/${s.slug}`);
            }}
            className={`cursor-pointer rounded px-3 py-2 text-sm ${i === active ? "bg-muted" : "hover:bg-muted"}`}
          >
            {locale === "ar" ? s.titleAr : s.titleEn}
          </li>
        ))}
      </ul>
    </form>
  );
}
