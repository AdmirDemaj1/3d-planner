"use client";

import { Alert, Badge, Button, Field, Input, Select, Spinner } from "@homecraft/ui";
import { formatLength } from "@homecraft/geometry";
import { Check, Send, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import type { Schemas } from "@/lib/api";
import { publicApi } from "@/lib/api";
import { api } from "@/lib/auth/session";
import { formatPrice } from "@/lib/format";
import { type StreamEvent, useAiJob } from "@/planner/ai-jobs";
import { addVariantFitting } from "@/planner/actions";
import { ensureVariants } from "@/planner/catalog";
import type { DiffOp } from "@/planner/commands";
import { planner, usePlanner } from "@/planner/store";

type RecItem = Schemas["RecItemDto"];
type LookGroup = Schemas["LookGroupDto"];

/** One proposed change, as the API validated it (ai-chat.service ChatOp). */
export interface ChatOp extends DiffOp {
  title: string;
  priceMinor: number | null;
  deltaMinor: number;
}
interface ChatResult {
  reply: string;
  ops: ChatOp[];
  notes: string[];
  deltaMinor: number;
}
interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  ops?: ChatOp[];
  notes?: string[];
  /** For proposals: pending until the shopper applies or discards them (rule 5). */
  state?: "pending" | "applied" | "discarded";
  failed?: boolean;
}

// ---------------------------------------------------------------------------
// Budget (kept in the browser per design; the AI wizard and chat both read it)
// ---------------------------------------------------------------------------

const budgetKey = (designId: string) => `hc.budget.${designId}`;

export function useBudget(
  designId: string | null,
): [number | null, (minor: number | null) => void] {
  const [budget, setBudgetState] = useState<number | null>(null);
  useEffect(() => {
    if (!designId) return;
    const raw = localStorage.getItem(budgetKey(designId));
    setBudgetState(raw && Number(raw) > 0 ? Number(raw) : null);
  }, [designId]);
  const setBudget = (minor: number | null) => {
    if (!designId) return;
    if (minor && minor > 0) localStorage.setItem(budgetKey(designId), String(minor));
    else localStorage.removeItem(budgetKey(designId));
    setBudgetState(minor && minor > 0 ? minor : null);
    window.dispatchEvent(new Event("hc-budget"));
  };
  // Other panels showing the same budget stay in step.
  useEffect(() => {
    if (!designId) return;
    const sync = () => {
      const raw = localStorage.getItem(budgetKey(designId));
      setBudgetState(raw && Number(raw) > 0 ? Number(raw) : null);
    };
    window.addEventListener("hc-budget", sync);
    return () => window.removeEventListener("hc-budget", sync);
  }, [designId]);
  return [budget, setBudget];
}

/** The design's total against the shopper's budget; updates live as items change. */
export function BudgetMeter({ designId, total }: { designId: string; total: number }) {
  const t = useTranslations("planner.budget");
  const locale = useLocale();
  const [budget, setBudget] = useBudget(designId);
  const [draft, setDraft] = useState("");
  useEffect(() => setDraft(budget ? String(budget / 100) : ""), [budget]);
  const share = budget ? total / budget : 0;
  const over = budget !== null && total > budget;

  return (
    <section className="grid gap-2" data-testid="budget-meter">
      <Field id="design-budget" label={t("label")}>
        <Input
          id="design-budget"
          inputMode="numeric"
          dir="ltr"
          placeholder={t("placeholder")}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            const n = Math.round(Number(draft) * 100);
            setBudget(Number.isFinite(n) && n > 0 ? n : null);
          }}
        />
      </Field>
      {budget ? (
        <>
          <div
            className="h-2 overflow-hidden rounded bg-muted"
            role="meter"
            aria-valuemin={0}
            aria-valuemax={budget}
            aria-valuenow={total}
            aria-label={t("label")}
          >
            <div
              className={`h-full ${over ? "bg-destructive" : "bg-primary"}`}
              style={{ width: `${Math.min(100, Math.round(share * 100))}%` }}
            />
          </div>
          <p
            className={`text-xs ${over ? "text-destructive" : "text-muted-foreground"}`}
            data-testid="budget-status"
          >
            {over
              ? t("over", { amount: formatPrice(total - budget, "AED", locale) })
              : t("left", { amount: formatPrice(budget - total, "AED", locale) })}
          </p>
        </>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Chat assistant
// ---------------------------------------------------------------------------

/** Chat history per design, kept for the browser session (switching tabs keeps it). */
const useChat = create<{ byDesign: Record<string, ChatMessage[]> }>(() => ({ byDesign: {} }));
const NO_MESSAGES: ChatMessage[] = [];
function setMessages(designId: string, update: (m: ChatMessage[]) => ChatMessage[]) {
  useChat.setState((s) => ({
    byDesign: { ...s.byDesign, [designId]: update(s.byDesign[designId] ?? []) },
  }));
}

export function AssistantPanel({
  designId,
  flush,
}: {
  designId: string;
  flush: () => Promise<boolean>;
}) {
  const t = useTranslations("planner.assistant");
  const locale = useLocale();
  const messages = useChat((s) => s.byDesign[designId] ?? NO_MESSAGES);
  const { selection, preview } = usePlanner();
  const [budget] = useBudget(designId);
  const [input, setInput] = useState("");
  const [jobId, setJobId] = useState<string | null>(null);
  const [streamed, setStreamed] = useState("");
  const [toolName, setToolName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const handled = useRef<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const { job, error: jobError } = useAiJob(jobId, (e: StreamEvent) => {
    if (e.type === "delta") setStreamed((s) => s + e.text);
    else setToolName(e.name);
  });

  useEffect(() => {
    if (!job || !jobId || handled.current === jobId) return;
    if (job.status === "succeeded") {
      handled.current = jobId;
      const result = job.result as unknown as ChatResult;
      const ops = result.ops ?? [];
      setMessages(designId, (m) => [
        ...m,
        {
          role: "assistant",
          text: result.reply,
          ops,
          notes: result.notes,
          ...(ops.length ? { state: "pending" as const } : {}),
        },
      ]);
      if (ops.length) {
        void ensureVariants(ops.flatMap((o) => (o.variantId ? [o.variantId] : [])));
        planner.previewDiff(ops);
      }
      setJobId(null);
    } else if (job.status === "failed") {
      handled.current = jobId;
      setMessages(designId, (m) => [...m, { role: "assistant", text: t("failed"), failed: true }]);
      setJobId(null);
    }
  }, [job, jobId, designId, t]);

  useEffect(() => {
    if (jobError) setError(t("failed"));
  }, [jobError, t]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length, streamed]);

  // Leaving the panel drops the preview (nothing was applied); coming back shows it again.
  useEffect(() => {
    const open = (useChat.getState().byDesign[designId] ?? []).find((m) => m.state === "pending");
    if (open?.ops) planner.previewDiff(open.ops);
    return () => planner.clearPreview();
  }, [designId]);

  const busy = jobId !== null;
  const pendingIndex = messages.findIndex((m) => m.state === "pending");

  function decide(index: number, apply: boolean) {
    const msg = messages[index];
    if (!msg?.ops) return;
    planner.clearPreview();
    if (apply) planner.dispatch({ type: "applyDiff", ops: msg.ops });
    setMessages(designId, (m) =>
      m.map((x, i) => (i === index ? { ...x, state: apply ? "applied" : "discarded" } : x)),
    );
  }

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    // A new request supersedes an open proposal.
    if (pendingIndex >= 0) decide(pendingIndex, false);
    setError(null);
    setStreamed("");
    setToolName(null);
    const history = messages
      .filter((m) => !m.failed)
      .slice(-20)
      .map((m) => ({ role: m.role, text: m.text }));
    setMessages(designId, (m) => [...m, { role: "user", text: message }]);
    setInput("");
    // The assistant reads the saved design.
    if (!(await flush())) {
      setError(t("saveFirst"));
      return;
    }
    const { data, response } = await api.POST("/v1/ai-jobs/chat", {
      body: {
        designId,
        message,
        history,
        selection: selection ? { kind: selection.kind, id: selection.id } : null,
        ...(budget ? { budgetMaxMinor: budget } : {}),
      },
    });
    if (data) setJobId(data.id);
    else setError(response.status === 429 ? t("rateLimited") : t("failed"));
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void send(input);
  }

  const examples = ["cheaper", "desk", "minimal", "corner"] as const;

  return (
    <section className="grid gap-3" data-testid="assistant-panel">
      <div>
        <h2 className="font-semibold">{t("title")}</h2>
        <p className="text-xs text-muted-foreground">{t("intro")}</p>
      </div>
      {messages.length === 0 ? (
        <div className="flex flex-wrap gap-2">
          {examples.map((x) => (
            <button
              key={x}
              type="button"
              className="rounded-full border border-border px-3 py-1 text-xs hover:bg-muted"
              onClick={() => void send(t(`examples.${x}`))}
              disabled={busy}
            >
              {t(`examples.${x}`)}
            </button>
          ))}
        </div>
      ) : null}
      <ol className="grid gap-3" aria-live="polite" data-testid="chat-log">
        {messages.map((m, i) => (
          <li
            key={i}
            className={`grid gap-2 rounded-lg p-3 text-sm ${m.role === "user" ? "ms-6 bg-primary/10" : "me-2 bg-muted"}`}
            data-testid={`chat-${m.role}`}
          >
            <p className="whitespace-pre-wrap">{m.text}</p>
            {m.ops?.length ? (
              <div className="grid gap-2" data-testid="chat-proposal">
                <ul className="grid gap-1 text-xs">
                  {m.ops.map((o, j) => (
                    <li key={j} className="flex justify-between gap-2" data-testid="chat-op">
                      <span>
                        <Badge className="me-1">{t(`ops.${o.op}`)}</Badge>
                        {o.title}
                      </span>
                      {o.deltaMinor ? (
                        <span dir="ltr" className={o.deltaMinor < 0 ? "text-green-700" : ""}>
                          {o.deltaMinor > 0 ? "+" : "−"}
                          {formatPrice(Math.abs(o.deltaMinor), "AED", locale)}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {m.state === "pending" ? (
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => decide(i, true)} data-testid="chat-apply">
                      <Check aria-hidden className="size-4" /> {t("apply")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => decide(i, false)}
                      data-testid="chat-discard"
                    >
                      <X aria-hidden className="size-4" /> {t("discard")}
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground" data-testid="chat-decision">
                    {m.state === "applied" ? t("applied") : t("discarded")}
                  </p>
                )}
              </div>
            ) : null}
            {m.notes?.some((n) => n.startsWith("skipped:")) ? (
              <p className="text-xs text-muted-foreground">{t("skipped")}</p>
            ) : null}
          </li>
        ))}
        {busy ? (
          <li
            className="me-2 grid gap-1 rounded-lg bg-muted p-3 text-sm"
            data-testid="chat-pending"
          >
            {streamed ? <p className="whitespace-pre-wrap">{streamed}</p> : null}
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              <Spinner label={t("thinking")} />
              {toolName && t.has(`tools.${toolName}`) ? t(`tools.${toolName}`) : t("thinking")}
            </span>
          </li>
        ) : null}
      </ol>
      <div ref={bottom} />
      {preview ? (
        <p className="text-xs text-muted-foreground" data-testid="preview-note">
          {t("previewNote")}
        </p>
      ) : null}
      {error ? <Alert variant="error">{error}</Alert> : null}
      <form onSubmit={submit} className="flex gap-2">
        <Input
          aria-label={t("input")}
          placeholder={t("placeholder")}
          value={input}
          maxLength={1000}
          onChange={(e) => setInput(e.target.value)}
          disabled={busy}
          data-testid="chat-input"
        />
        <Button type="submit" disabled={busy || !input.trim()} aria-label={t("send")}>
          <Send aria-hidden className="size-4" />
        </Button>
      </form>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Recommendations
// ---------------------------------------------------------------------------

function kindLabel(t: ReturnType<typeof useTranslations>, kind: string | null): string {
  if (!kind) return "";
  return t.has(`kinds.${kind}`) ? t(`kinds.${kind}`) : kind.replace(/_/g, " ");
}

function RecRow({
  item,
  action,
  onAction,
}: {
  item: RecItem;
  action: string;
  onAction: () => void | Promise<void>;
}) {
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  return (
    <li className="flex items-center justify-between gap-2 text-sm" data-testid="rec-item">
      <div className="min-w-0">
        <p className="truncate">{locale === "ar" ? item.titleAr : item.titleEn}</p>
        <p className="text-xs text-muted-foreground" dir="ltr">
          {formatPrice(item.priceMinor, item.currency, locale)} · {formatLength(item.widthMm, "cm")}{" "}
          × {formatLength(item.depthMm, "cm")}
        </p>
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await onAction();
          setBusy(false);
        }}
      >
        {action}
      </Button>
    </li>
  );
}

/** Similar and cheaper alternatives for the selected item, with a one-click swap. */
export function AlternativeChips({ id, variantId }: { id: string; variantId: string }) {
  const t = useTranslations("planner.recs");
  const [mode, setMode] = useState<"similar" | "cheaper" | null>(null);
  const [items, setItems] = useState<RecItem[] | null>(null);

  useEffect(() => {
    setItems(null);
    if (!mode) return;
    let live = true;
    const path = mode === "similar" ? "/v1/recommendations/similar" : "/v1/recommendations/cheaper";
    publicApi
      .GET(path, { params: { query: { variantId } } })
      .then(({ data }) => live && setItems(data ?? []))
      .catch(() => live && setItems([]));
    return () => {
      live = false;
    };
  }, [mode, variantId]);

  return (
    <section className="grid gap-2" data-testid="alternatives">
      <div className="flex gap-2">
        {(["similar", "cheaper"] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => setMode(mode === m ? null : m)}
            className={`rounded-full border px-3 py-1 text-xs ${mode === m ? "border-primary bg-primary/10" : "border-border hover:bg-muted"}`}
            data-testid={`chip-${m}`}
          >
            {t(m)}
          </button>
        ))}
      </div>
      {mode ? (
        items === null ? (
          <Spinner label={t("loading")} />
        ) : items.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("none")}</p>
        ) : (
          <ul className="grid gap-2">
            {items.slice(0, 5).map((r) => (
              <RecRow
                key={r.variantId}
                item={r}
                action={t("swap")}
                onAction={async () => {
                  await ensureVariants([r.variantId]);
                  planner.dispatch({ type: "swapVariant", id, variantId: r.variantId });
                  setMode(null);
                }}
              />
            ))}
          </ul>
        )
      ) : null}
    </section>
  );
}

/** "Complete the look": kinds the room lacks, in the room's style, that fit it. */
export function CompleteTheLook({
  designId,
  flush,
}: {
  designId: string;
  flush: () => Promise<boolean>;
}) {
  const t = useTranslations("planner.recs");
  const tp = useTranslations("planner");
  const { scene, selection, readOnly } = usePlanner();
  const rooms = scene.floors[0]!.rooms;
  const [roomId, setRoomId] = useState("");
  const [groups, setGroups] = useState<LookGroup[] | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (selection?.kind === "room") setRoomId(selection.id);
    else if (!rooms.some((r) => r.id === roomId)) setRoomId(rooms[0]?.id ?? "");
  }, [selection, rooms, roomId]);

  if (readOnly || rooms.length === 0) return null;

  async function load() {
    setPending(true);
    setFailed(false);
    await flush();
    const { data } = await api.POST("/v1/recommendations/complete-the-look", {
      body: { designId, roomId },
    });
    setPending(false);
    if (data) setGroups(data);
    else setFailed(true);
  }

  return (
    <section className="grid gap-2" data-testid="complete-look">
      <h3 className="text-sm font-semibold">{t("completeTitle")}</h3>
      <div className="flex items-end gap-2">
        <Select
          aria-label={tp("room")}
          value={roomId}
          onChange={(e) => {
            setRoomId(e.target.value);
            setGroups(null);
          }}
        >
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name || tp(`roomTypes.${r.type}`)}
            </option>
          ))}
        </Select>
        <Button size="sm" variant="outline" onClick={load} disabled={pending || !roomId}>
          {t("suggest")}
        </Button>
      </div>
      {pending ? <Spinner label={t("loading")} /> : null}
      {failed ? <Alert variant="error">{t("failed")}</Alert> : null}
      {groups && !pending ? (
        groups.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("complete")}</p>
        ) : (
          <div className="grid gap-3">
            {groups.map((g) => (
              <div key={g.kind} className="grid gap-1" data-testid="look-group">
                <p className="text-xs font-medium uppercase text-muted-foreground">
                  {kindLabel(t, g.kind)}
                </p>
                <ul className="grid gap-2">
                  {g.items.slice(0, 3).map((r) => (
                    <RecRow
                      key={r.variantId}
                      item={r}
                      action={t("add")}
                      onAction={async () => {
                        const room = rooms.find((x) => x.id === roomId);
                        if (room && (await addVariantFitting(r.variantId, room.polygon))) {
                          setGroups((gs) => gs?.filter((x) => x.kind !== g.kind) ?? null);
                        }
                      }}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )
      ) : null}
    </section>
  );
}

/** Results of the "what fits here?" tool for the area the shopper drew on the plan. */
export function FitsHerePanel({
  designId,
  flush,
}: {
  designId: string;
  flush: () => Promise<boolean>;
}) {
  const t = useTranslations("planner.recs");
  const { fitsArea } = usePlanner();
  const [items, setItems] = useState<RecItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!fitsArea) return;
    let live = true;
    setItems(null);
    setFailed(false);
    void (async () => {
      await flush();
      const { data } = await api.POST("/v1/recommendations/fits-here", {
        body: { designId, area: fitsArea },
      });
      if (!live) return;
      if (data) setItems(data);
      else setFailed(true);
    })();
    return () => {
      live = false;
    };
  }, [fitsArea, designId, flush]);

  if (!fitsArea) return null;
  const w = Math.abs(fitsArea.x1 - fitsArea.x0);
  const d = Math.abs(fitsArea.z1 - fitsArea.z0);

  return (
    <section className="grid gap-2" data-testid="fits-here">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">
          {t("fitsTitle")}{" "}
          <span className="font-normal text-muted-foreground" dir="ltr">
            {formatLength(w, "cm")} × {formatLength(d, "cm")}
          </span>
        </h3>
        <button
          type="button"
          aria-label={t("close")}
          onClick={() => planner.setFitsArea(null)}
          className="rounded p-1 hover:bg-muted"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
      {failed ? (
        <Alert variant="error">{t("failed")}</Alert>
      ) : items === null ? (
        <Spinner label={t("loading")} />
      ) : items.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="fits-none">
          {t("nothingFits")}
        </p>
      ) : (
        <ul className="grid gap-2">
          {items.map((r) => (
            <RecRow
              key={r.variantId}
              item={r}
              action={t("add")}
              onAction={async () => {
                await ensureVariants([r.variantId]);
                const pos = r.pos as [number, number, number] | undefined;
                if (!pos) return;
                const ok = planner.dispatch({
                  type: "addItem",
                  variantId: r.variantId,
                  pos,
                  rotY: r.rotY ?? 0,
                  wallId: null,
                });
                if (ok) planner.setFitsArea(null);
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
