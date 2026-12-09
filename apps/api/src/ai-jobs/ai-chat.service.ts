import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { type FitItem, checkFit } from "@homecraft/geometry";
import type { PlacedItem, Scene } from "@homecraft/scene-schema";
import { z } from "zod";
import type { AiJob } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";

type Placement = FitItem["placement"];

export const chatInputSchema = z.object({
  designId: z.string().regex(/^[0-9a-f-]{36}$/i),
  message: z.string().trim().min(1).max(1000),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(4000) }))
    .max(20)
    .default([]),
  selection: z
    .object({ kind: z.enum(["item", "room"]), id: z.string().max(64) })
    .nullable()
    .optional(),
  budgetMaxMinor: z.int().min(0).max(100_000_000).nullable().optional(),
});
export type ChatInput = z.infer<typeof chatInputSchema>;

const opSchema = z.object({
  op: z.enum(["add", "remove", "replace", "move"]),
  itemId: z.string().min(1).max(64),
  variantId: z.string().max(64).nullable().optional(),
  pos: z.tuple([z.int(), z.int(), z.int()]).nullable().optional(),
  rotY: z.number().min(0).max(360).nullable().optional(),
  wallId: z.string().max(64).nullable().optional(),
});
const chatResultSchema = z.object({
  reply: z.string().max(4000),
  ops: z.array(opSchema).max(12),
  notes: z.array(z.string().max(80)).max(20),
  llm: z
    .object({ model: z.string(), inputTokens: z.int(), outputTokens: z.int(), costUsd: z.number() })
    .nullable()
    .optional(),
});

export interface ChatOp {
  op: "add" | "remove" | "replace" | "move";
  itemId: string;
  variantId?: string;
  pos?: [number, number, number];
  rotY?: number;
  wallId?: string | null;
  title: string;
  priceMinor: number | null;
  /** Price difference this change makes (minor units). */
  deltaMinor: number;
}

interface Sized {
  title: string;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  placement: Placement;
  priceMinor: number | null;
  colours: string[];
  styleTags: string[];
  published: boolean;
  stock: number;
}

/**
 * The planner chat (Sprint 11), API side: builds the assistant's request from the shopper's design
 * and the live catalog, and validates the proposed changes (rule 4) before the shopper sees them.
 * Nothing is saved: the browser previews the diff and applies it only when the shopper accepts
 * (rule 5).
 */
@Injectable()
export class AiChatService {
  constructor(private readonly prisma: PrismaService) {}

  async prepare(userId: string, raw: unknown): Promise<ChatInput> {
    const parsed = chatInputSchema.safeParse(raw);
    if (!parsed.success) throw new BadRequestException("Invalid chat message");
    const design = await this.prisma.design.findFirst({
      where: { id: parsed.data.designId, home: { ownerId: userId } },
    });
    if (!design) throw new NotFoundException("Design not found");
    return parsed.data;
  }

  private async load(job: AiJob): Promise<{ input: ChatInput; scene: Scene }> {
    const input = job.input as unknown as ChatInput;
    const design = await this.prisma.design.findFirst({
      where: { id: input.designId, home: { ownerId: job.userId } },
    });
    if (!design) throw new NotFoundException("Design not found");
    return { input, scene: design.scene as unknown as Scene };
  }

  private async variants(ids: string[]): Promise<Map<string, Sized>> {
    const rows = await this.prisma.productVariant.findMany({
      where: { id: { in: ids } },
      include: { product: { include: { category: { select: { placement: true } } } } },
    });
    return new Map(
      rows.map((v) => [
        v.id,
        {
          title: v.product.titleEn,
          widthMm: v.widthMm,
          depthMm: v.depthMm,
          heightMm: v.heightMm,
          placement: (v.product.placement ?? v.product.category.placement) as Placement,
          priceMinor: v.priceMinor,
          colours: v.product.colours,
          styleTags: v.product.styleTags,
          published: v.product.status === "published",
          stock: v.stock,
        },
      ]),
    );
  }

  async buildRequest(job: AiJob): Promise<Record<string, unknown>> {
    const { input, scene } = await this.load(job);
    const floor = scene.floors[0]!;
    const sizes = await this.variants(
      floor.items.flatMap((i) => (i.variantId ? [i.variantId] : [])),
    );
    const items = floor.items.flatMap((i): Record<string, unknown>[] => {
      if (i.custom) {
        return [
          {
            id: i.id,
            customName: i.custom.name,
            title: i.custom.name,
            pos: i.pos,
            rotY: i.rotY,
            wallId: i.wallId ?? null,
            locked: i.locked ?? false,
            widthMm: i.custom.widthMm,
            depthMm: i.custom.depthMm,
            heightMm: i.custom.heightMm,
            placement: i.custom.placement,
          },
        ];
      }
      const v = i.variantId ? sizes.get(i.variantId) : undefined;
      if (!v) return [];
      return [
        {
          id: i.id,
          variantId: i.variantId,
          title: v.title,
          pos: i.pos,
          rotY: i.rotY,
          wallId: i.wallId ?? null,
          locked: i.locked ?? false,
          widthMm: v.widthMm,
          depthMm: v.depthMm,
          heightMm: v.heightMm,
          placement: v.placement,
          priceMinor: v.priceMinor,
          colours: v.colours,
          styleTags: v.styleTags,
        },
      ];
    });
    const catalog = await this.prisma.productVariant.findMany({
      where: { stock: { gt: 0 }, product: { status: "published" } },
      include: { product: { include: { category: { select: { slug: true, placement: true } } } } },
      take: 2000,
    });
    return {
      scene: {
        ceilingHeight: floor.ceilingHeight,
        walls: floor.walls.map((w) => ({ id: w.id, a: w.a, b: w.b, thickness: w.thickness })),
        openings: floor.openings.map((o) => ({
          id: o.id,
          wallId: o.wallId,
          type: o.type,
          offset: o.offset,
          width: o.width,
          height: o.height,
          sillHeight: o.sillHeight ?? null,
          swing: o.swing ?? null,
        })),
        rooms: floor.rooms.map((r) => ({
          id: r.id,
          type: r.type,
          name: r.name ?? null,
          polygon: r.polygon,
          styleSummary: r.style?.summary ?? null,
        })),
        items,
      },
      selection: input.selection ?? null,
      message: input.message,
      history: input.history,
      budgetMaxMinor: input.budgetMaxMinor ?? null,
      candidates: catalog.map((v) => ({
        variantId: v.id,
        title: v.product.titleEn,
        category: v.product.category.slug,
        placement: v.product.placement ?? v.product.category.placement,
        widthMm: v.widthMm,
        depthMm: v.depthMm,
        heightMm: v.heightMm,
        priceMinor: v.priceMinor,
        stock: v.stock,
        styleTags: v.product.styleTags,
        colours: v.product.colours,
        materials: v.product.materials,
      })),
    };
  }

  /** Validates the proposed diff against the current design and the live catalog. */
  async complete(
    job: AiJob,
    raw: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    const parsed = chatResultSchema.safeParse(raw);
    if (!parsed.success) return null;
    const { scene } = await this.load(job);
    const floor = scene.floors[0]!;
    const byId = new Map(floor.items.map((i) => [i.id, i]));
    const ids = [
      ...new Set([
        ...parsed.data.ops.flatMap((o) => (o.variantId ? [o.variantId] : [])),
        ...floor.items.flatMap((i) => (i.variantId ? [i.variantId] : [])),
      ]),
    ];
    const sizes = await this.variants(ids);
    const notes = [...parsed.data.notes];

    // Apply the ops one by one to a copy, keeping only those that are valid.
    let items: PlacedItem[] = [...floor.items];
    const accepted: ChatOp[] = [];
    const fitOf = (i: PlacedItem): FitItem | null => {
      if (i.custom)
        return {
          id: i.id,
          pos: i.pos,
          rotY: i.rotY,
          widthMm: i.custom.widthMm,
          depthMm: i.custom.depthMm,
          heightMm: i.custom.heightMm,
          placement: i.custom.placement,
          wallId: i.wallId ?? null,
        };
      const v = i.variantId ? sizes.get(i.variantId) : undefined;
      return v
        ? {
            id: i.id,
            pos: i.pos,
            rotY: i.rotY,
            widthMm: v.widthMm,
            depthMm: v.depthMm,
            heightMm: v.heightMm,
            placement: v.placement,
            wallId: i.wallId ?? null,
          }
        : null;
    };
    for (const o of parsed.data.ops) {
      const current = byId.get(o.itemId);
      if (o.op !== "add" && (!current || current.locked)) {
        notes.push(`skipped:${o.op}:${current ? "locked" : "unknown_item"}`);
        continue;
      }
      if (
        (o.op === "add" || o.op === "replace") &&
        (!o.variantId ||
          !sizes.get(o.variantId)?.published ||
          (sizes.get(o.variantId)?.stock ?? 0) < 1)
      ) {
        notes.push(`skipped:${o.op}:unavailable_product`);
        continue;
      }
      if (o.op === "replace" && current?.custom) {
        notes.push("skipped:replace:own_item");
        continue;
      }
      let next: PlacedItem[];
      let changed: PlacedItem | null = null;
      if (o.op === "remove") next = items.filter((i) => i.id !== o.itemId);
      else if (o.op === "add") {
        if (!o.pos) continue;
        changed = {
          id: o.itemId,
          variantId: o.variantId!,
          pos: o.pos,
          rotY: o.rotY ?? 0,
          ...(o.wallId ? { wallId: o.wallId } : {}),
        };
        next = [...items, changed];
      } else {
        const pos = o.pos ?? current!.pos;
        changed = {
          ...current!,
          pos,
          rotY: o.rotY ?? current!.rotY,
          ...(o.op === "replace" ? { variantId: o.variantId! } : {}),
          ...(o.wallId ? { wallId: o.wallId } : {}),
        };
        next = items.map((i) => (i.id === o.itemId ? changed! : i));
      }
      if (changed) {
        const fits = next.flatMap((i) => {
          const f = fitOf(i);
          return f ? [f] : [];
        });
        if (checkFit(floor, fits).some((w) => w.itemId === changed!.id)) {
          notes.push(`skipped:${o.op}:does_not_fit`);
          continue;
        }
      }
      items = next;
      const before = current?.variantId ? (sizes.get(current.variantId)?.priceMinor ?? 0) : 0;
      const after =
        o.op === "remove" ? 0 : o.variantId ? (sizes.get(o.variantId)?.priceMinor ?? 0) : before;
      const title = o.variantId
        ? (sizes.get(o.variantId)?.title ?? "")
        : current?.custom
          ? current.custom.name
          : current?.variantId
            ? (sizes.get(current.variantId)?.title ?? "")
            : "";
      accepted.push({
        op: o.op,
        itemId: o.itemId,
        ...(o.variantId ? { variantId: o.variantId } : {}),
        ...(o.pos ? { pos: o.pos } : {}),
        ...(o.rotY !== undefined && o.rotY !== null ? { rotY: o.rotY } : {}),
        wallId: o.wallId ?? null,
        title,
        priceMinor: o.variantId ? (sizes.get(o.variantId)?.priceMinor ?? null) : null,
        deltaMinor: o.op === "move" ? 0 : after - before,
      });
    }
    return {
      reply: parsed.data.reply,
      ops: accepted,
      notes,
      deltaMinor: accepted.reduce((s, o) => s + o.deltaMinor, 0),
      llm: parsed.data.llm ?? null,
    };
  }
}
