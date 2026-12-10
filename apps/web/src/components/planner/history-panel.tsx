"use client";

import { Alert, Badge, Button, Spinner } from "@homecraft/ui";
import type { Scene } from "@homecraft/scene-schema";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import type { Schemas } from "@/lib/api";
import { api } from "@/lib/auth/session";
import { planner } from "@/planner/store";

type Version = Schemas["DesignVersionDto"];

/**
 * The design's history (Sprint 13): snapshots newest first. Preview shows one on the plan
 * (read-only); Restore makes it the current design, keeping the present state in the history.
 */
export function HistoryPanel({
  designId,
  flush,
  restore,
  onClose,
}: {
  designId: string;
  flush: () => Promise<boolean>;
  restore: (versionId: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const t = useTranslations("planner.history");
  const format = useFormatter();
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    // The newest snapshot holds the last save: save pending edits first.
    await flush();
    const { data } = await api.GET("/v1/designs/{id}/versions", {
      params: { path: { id: designId } },
    });
    setVersions(data ?? []);
  }, [designId, flush]);

  useEffect(() => {
    void load();
  }, [load]);

  // Leaving the panel ends any preview.
  useEffect(() => () => planner.clearPreview(), []);

  async function preview(v: Version) {
    if (previewing === v.id) {
      planner.clearPreview();
      setPreviewing(null);
      return;
    }
    setBusy(v.id);
    const { data } = await api.GET("/v1/designs/{id}/versions/{versionId}", {
      params: { path: { id: designId, versionId: v.id } },
    });
    setBusy(null);
    if (!data) return setFailed(true);
    planner.previewScene(data.scene as unknown as Scene);
    setPreviewing(v.id);
  }

  async function doRestore(v: Version) {
    if (!window.confirm(t("confirm"))) return;
    setBusy(v.id);
    setFailed(false);
    planner.clearPreview();
    setPreviewing(null);
    const ok = await restore(v.id);
    setBusy(null);
    if (!ok) return setFailed(true);
    await load();
  }

  return (
    <section className="grid gap-3" data-testid="history-panel">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{t("title")}</h2>
        <Button size="sm" variant="ghost" onClick={onClose}>
          {t("close")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t("intro")}</p>
      {failed ? <Alert variant="error">{t("failed")}</Alert> : null}
      {versions === null ? (
        <Spinner label={t("loading")} />
      ) : (
        <ol className="grid gap-2" data-testid="history-list">
          {versions.map((v, i) => (
            <li
              key={v.id}
              className={`grid gap-1 rounded-md border p-2 text-sm ${previewing === v.id ? "border-primary bg-primary/5" : "border-border"}`}
              data-testid="history-version"
            >
              <div className="flex items-center justify-between gap-2">
                <span>
                  {format.dateTime(new Date(v.updatedAt), {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </span>
                {i === 0 ? <Badge>{t("current")}</Badge> : null}
              </div>
              <p className="text-xs text-muted-foreground">
                {t(`reasons.${v.reason}`)} · {t("items", { count: v.itemCount })}
              </p>
              {i > 0 ? (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void preview(v)}
                    disabled={busy !== null}
                    aria-pressed={previewing === v.id}
                    data-testid="history-preview"
                  >
                    {previewing === v.id ? t("stopPreview") : t("preview")}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => void doRestore(v)}
                    disabled={busy !== null}
                    data-testid="history-restore"
                  >
                    {t("restore")}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
