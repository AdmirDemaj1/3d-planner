import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LAUNCH_CATEGORY_SLUGS } from "../lib/launch-categories";
import { locales } from "./routing";

type Messages = { [key: string]: string | Messages };

function load(locale: string): Messages {
  return JSON.parse(
    readFileSync(new URL(`../../messages/${locale}.json`, import.meta.url), "utf8"),
  ) as Messages;
}

function keys(obj: Messages, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === "string" ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`),
  );
}

describe("translations", () => {
  const en = load("en");

  it.each(locales.filter((l) => l !== "en"))("%s has exactly the same keys as en", (locale) => {
    expect(keys(load(locale)).sort()).toEqual(keys(en).sort());
  });

  it.each(locales)("%s has no empty strings", (locale) => {
    const empty = keys(load(locale)).filter((k) => {
      const value = k
        .split(".")
        .reduce<Messages | string>((o, p) => (o as Messages)[p]!, load(locale));
      return typeof value === "string" && value.trim() === "";
    });
    expect(empty).toEqual([]);
  });
});

describe("launch categories placeholder", () => {
  it("has the 21 launch categories from the plan, each with a unique slug and a name", () => {
    expect(LAUNCH_CATEGORY_SLUGS).toHaveLength(21);
    expect(new Set(LAUNCH_CATEGORY_SLUGS).size).toBe(21);
    const names = load("en")["categories"] as Messages;
    expect(Object.keys(names).sort()).toEqual([...LAUNCH_CATEGORY_SLUGS].sort());
  });
});
