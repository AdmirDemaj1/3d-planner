"use client";

import { useTranslations } from "next-intl";
import type { ApiFailure } from "../api";

/**
 * Turns an API failure into a localised sentence. The API's own messages are English-only, so the
 * UI maps status codes and error codes to translated text. `overrides` maps status → message key.
 */
export function useErrorMessage() {
  const t = useTranslations("errors");
  return (
    failure: ApiFailure | null,
    overrides: Partial<Record<number, string>> = {},
  ): string | null => {
    if (!failure) return null;
    const key = overrides[failure.status];
    if (key) return t(key);
    switch (failure.status) {
      case 0:
        return t("network");
      case 400:
        return failure.code === "VALIDATION_FAILED" ? t("validation") : t("generic");
      case 401:
        return t("signInRequired");
      case 403:
        return t("forbidden");
      case 409:
        return t("conflict");
      case 413:
        return t("fileTooLarge");
      case 415:
        return t("fileType");
      case 429:
        return t("rateLimited");
      default:
        return t("generic");
    }
  };
}
