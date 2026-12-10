import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { type FitItem, checkFit, pointInPolygon } from "@homecraft/geometry";
import type { PlacedItem, Scene } from "@homecraft/scene-schema";
import type { AiJob, Prisma } from "../generated/prisma/client.js";
import { validateScene } from "../homes/scene-validation.js";
import { PrismaService } from "../prisma/prisma.service.js";
import type { AcceptDesignDto, AcceptedDesignDto, CreateDesignJobDto } from "./ai-jobs.dto.js";
import { type DesignResult, designResultSchema } from "./recognition-schema.js";
import { recordVersion } from "../homes/design-history.js";

type Placement = FitItem["placement"];

export interface DesignJobInput {
  designId: string;
  roomId: string;
  brief: {
    roomUse: string;
    styles: string[];
    colours: string[];
    mustHaves: string[];
    avoid: string[];
    budgetMinMinor: number;
    budgetMaxMinor: number;
    notes: string;
  };
}

export interface StoredProposal {
  tier: "budget" | "balanced" | "premium";
  title: string;
  designId: string;
  totalMinor: number;
  rationale: string;
  warnings: string[];
  items: {
    itemId: string;
    variantId: string;
    title: string;
    kind: string;
    priceMinor: number;
    reason: string;
  }[];
}

const json = (v: unknown) => v as Prisma.InputJsonValue;

/**
 * The AI designer, API side (Sprint 10): builds the designer's request from the shopper's design
 * and the live catalog, validates the answer (rule 4: real, published, in-stock products; prices
 * from the database; total within budget; the shared fit rules), stores each proposal as a design
 * with status "ai_proposal", and applies the one the shopper accepts (rule 5).
 */
@Injectable()
export class AiDesignService {
  private readonly logger = new Logger(AiDesignService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Checks the request and returns the job input (stored on the job). */
  async prepare(userId: string, dto: CreateDesignJobDto): Promise<DesignJobInput> {
    const design = await this.prisma.design.findFirst({
      where: { id: dto.designId, home: { ownerId: userId } },
    });
    if (!design) throw new NotFoundException("Design not found");
    const scene = design.scene as unknown as Scene;
    const room = scene.floors[0]?.rooms.find((r) => r.id === dto.roomId);
    if (!room) throw new BadRequestException("Room not found in this design");
    if (dto.budgetMinMinor > dto.budgetMaxMinor) {
      throw new BadRequestException("The minimum budget is above the maximum");
    }
    return {
      designId: dto.designId,
      roomId: dto.roomId,
      brief: {
        roomUse: dto.roomUse ?? room.type,
        styles: dto.styles ?? [],
        colours: dto.colours ?? [],
        mustHaves: dto.mustHaves ?? [],
        avoid: dto.avoid ?? [],
        budgetMinMinor: dto.budgetMinMinor,
        budgetMaxMinor: dto.budgetMaxMinor,
        notes: dto.notes?.trim() ?? "",
      },
    };
  }

  /** The designer's request: room geometry, what stays, the brief and the live catalog. */
  async buildRequest(job: AiJob): Promise<Record<string, unknown>> {
    const input = job.input as unknown as DesignJobInput;
    const design = await this.prisma.design.findFirst({
      where: { id: input.designId, home: { ownerId: job.userId } },
    });
    if (!design) throw new NotFoundException("Design not found");
    const scene = design.scene as unknown as Scene;
    const floor = scene.floors[0]!;
    const room = floor.rooms.find((r) => r.id === input.roomId);
    if (!room) throw new NotFoundException("Room not found");

    const sizes = await this.itemSizes(floor.items);
    const obstacles = floor.items
      .filter((i) => pointInPolygon([i.pos[0], i.pos[2]], room.polygon))
      .flatMap((i) => {
        const s = sizes.get(i.id);
        return s
          ? [
              {
                id: i.id,
                label: s.label,
                pos: i.pos,
                rotY: i.rotY,
                widthMm: s.widthMm,
                depthMm: s.depthMm,
                heightMm: s.heightMm,
                placement: s.placement,
              },
            ]
          : [];
      });

    const variants = await this.prisma.productVariant.findMany({
      where: { stock: { gt: 0 }, product: { status: "published" } },
      include: { product: { include: { category: { select: { slug: true, placement: true } } } } },
      take: 2000,
    });
    return {
      room: {
        id: room.id,
        type: room.type,
        name: room.name ?? null,
        polygon: room.polygon,
        ceilingHeight: floor.ceilingHeight,
      },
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
      obstacles,
      brief: input.brief,
      candidates: variants.map((v) => ({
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
      currency: "AED",
    };
  }

  /** Validates the designer's answer and stores each proposal as an "ai_proposal" design. */
  async complete(
    job: AiJob,
    raw: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    const parsed = designResultSchema.safeParse(raw);
    if (!parsed.success) return null;
    const result: DesignResult = parsed.data;
    const input = job.input as unknown as DesignJobInput;
    const design = await this.prisma.design.findFirst({
      where: { id: input.designId, home: { ownerId: job.userId } },
    });
    if (!design) return null;
    const scene = design.scene as unknown as Scene;
    const floor = scene.floors[0]!;

    const ids = [...new Set(result.proposals.flatMap((p) => p.items.map((i) => i.variantId)))];
    const variants = new Map(
      (
        await this.prisma.productVariant.findMany({
          where: { id: { in: ids }, product: { status: "published" } },
          include: { product: { include: { category: { select: { placement: true } } } } },
        })
      ).map((v) => [v.id, v]),
    );
    const existingSizes = await this.itemSizes(floor.items);
    const existingFit: FitItem[] = floor.items.flatMap((i) => {
      const s = existingSizes.get(i.id);
      return s
        ? [
            {
              id: `kept:${i.id}`,
              pos: i.pos,
              rotY: i.rotY,
              widthMm: s.widthMm,
              depthMm: s.depthMm,
              heightMm: s.heightMm,
              placement: s.placement,
              wallId: i.wallId ?? null,
            },
          ]
        : [];
    });

    const proposals: StoredProposal[] = [];
    const warnings = [...result.warnings];
    for (const p of result.proposals) {
      // Real, published products only, with enough stock; prices come from the database.
      const counts = new Map<string, number>();
      for (const it of p.items) counts.set(it.variantId, (counts.get(it.variantId) ?? 0) + 1);
      const valid = p.items.filter((it) => {
        const v = variants.get(it.variantId);
        return v && v.stock >= (counts.get(it.variantId) ?? 1);
      });
      if (valid.length !== p.items.length) warnings.push(`${p.tier}:unavailable_items_removed`);
      let n = 0;
      const used = new Set(floor.items.map((i) => i.id));
      const newItems: PlacedItem[] = valid.map((it) => {
        let id: string;
        do id = `ai${++n}`;
        while (used.has(id));
        used.add(id);
        return {
          id,
          variantId: it.variantId,
          pos: it.pos,
          rotY: it.rotY % 360,
          ...(it.wallId ? { wallId: it.wallId } : {}),
        };
      });
      // The shared fit rules, again on our side: nothing that overlaps or blocks a door is saved.
      const fitItems: FitItem[] = newItems.map((item, k) => {
        const v = variants.get(valid[k]!.variantId)!;
        const placement = (
          valid[k]!.kind === "pendant"
            ? "ceiling"
            : (v.product.placement ?? v.product.category.placement)
        ) as Placement;
        return {
          id: item.id,
          pos: item.pos,
          rotY: item.rotY,
          widthMm: v.widthMm,
          depthMm: v.depthMm,
          heightMm: v.heightMm,
          placement,
          wallId: item.wallId ?? null,
        };
      });
      const problems = checkFit(floor, [...fitItems, ...existingFit]).filter(
        (w) => !w.itemId.startsWith("kept:"),
      );
      if (problems.length) {
        this.logger.warn(
          `AI design ${job.id} ${p.tier}: ${problems.length} fit problems; proposal dropped`,
        );
        warnings.push(`${p.tier}:failed_fit_check`);
        continue;
      }
      const total = valid.reduce((s, it) => s + variants.get(it.variantId)!.priceMinor, 0);
      if (total > input.brief.budgetMaxMinor) {
        warnings.push(`${p.tier}:over_budget`);
        continue;
      }
      if (newItems.length === 0) continue;
      const proposalScene = validateScene({
        ...scene,
        floors: [{ ...floor, items: [...floor.items, ...newItems] }, ...scene.floors.slice(1)],
      });
      const row = await this.prisma.design.create({
        data: {
          homeId: design.homeId,
          name: `AI · ${p.title}`,
          status: "ai_proposal",
          schemaVersion: proposalScene.schemaVersion,
          scene: json(proposalScene),
        },
      });
      proposals.push({
        tier: p.tier,
        title: p.title,
        designId: row.id,
        totalMinor: total,
        rationale: p.rationale,
        warnings: p.warnings,
        items: newItems.map((item, k) => ({
          itemId: item.id,
          variantId: item.variantId!,
          title: variants.get(item.variantId!)!.product.titleEn,
          kind: valid[k]!.kind,
          priceMinor: variants.get(item.variantId!)!.priceMinor,
          reason: valid[k]!.reason,
        })),
      });
    }
    return {
      designId: input.designId,
      roomId: input.roomId,
      brief: result.brief,
      proposals,
      warnings,
      llm: result.llm ?? null,
    };
  }

  /** Adds the chosen proposal's items to the shopper's design and removes the proposals. */
  async accept(userId: string, job: AiJob, dto: AcceptDesignDto): Promise<AcceptedDesignDto> {
    if (job.type !== "design") throw new BadRequestException("Not a design job");
    if (job.status !== "succeeded" || !job.result)
      throw new ConflictException("The design is not ready yet");
    if (job.acceptedHomeId) throw new ConflictException("A proposal was already accepted");
    const result = job.result as unknown as { designId: string; proposals: StoredProposal[] };
    const proposal = result.proposals.find((p) => p.tier === dto.tier);
    if (!proposal) throw new NotFoundException("No such proposal");
    const [target, chosen] = await Promise.all([
      this.prisma.design.findFirst({ where: { id: result.designId, home: { ownerId: userId } } }),
      this.prisma.design.findFirst({ where: { id: proposal.designId, home: { ownerId: userId } } }),
    ]);
    if (!target || !chosen) throw new NotFoundException("Design not found");
    const scene = target.scene as unknown as Scene;
    const floor = scene.floors[0]!;
    const proposalItems = new Map(
      (chosen.scene as unknown as Scene).floors[0]!.items.map((i) => [i.id, i]),
    );
    const used = new Set(floor.items.map((i) => i.id));
    let n = 0;
    const added: PlacedItem[] = proposal.items.flatMap(({ itemId }) => {
      const item = proposalItems.get(itemId);
      if (!item) return [];
      let id: string;
      do id = `ai${++n}`;
      while (used.has(id));
      used.add(id);
      return [{ ...item, id }];
    });
    const next = validateScene({
      ...scene,
      floors: [{ ...floor, items: [...floor.items, ...added] }, ...scene.floors.slice(1)],
    });
    const updated = await this.prisma.design.updateMany({
      where: { id: target.id, revision: target.revision },
      data: { scene: json(next), revision: { increment: 1 } },
    });
    if (updated.count === 0) throw new ConflictException("The design changed meanwhile; try again");
    await recordVersion(this.prisma, target.id, next, target.revision + 1, "ai_accept");
    await this.prisma.design.deleteMany({
      where: { id: { in: result.proposals.map((p) => p.designId) }, status: "ai_proposal" },
    });
    await this.prisma.aiJob.update({
      where: { id: job.id },
      data: { acceptedHomeId: target.homeId },
    });
    return { designId: target.id, revision: target.revision + 1, added: added.length };
  }

  private async itemSizes(
    items: readonly PlacedItem[],
  ): Promise<
    Map<
      string,
      { label: string; widthMm: number; depthMm: number; heightMm: number; placement: Placement }
    >
  > {
    const ids = items.flatMap((i) => (i.variantId ? [i.variantId] : []));
    const variants = new Map(
      (
        await this.prisma.productVariant.findMany({
          where: { id: { in: ids } },
          include: { product: { include: { category: { select: { placement: true } } } } },
        })
      ).map((v) => [v.id, v]),
    );
    const out = new Map<
      string,
      { label: string; widthMm: number; depthMm: number; heightMm: number; placement: Placement }
    >();
    for (const i of items) {
      if (i.custom) {
        out.set(i.id, {
          label: i.custom.name,
          widthMm: i.custom.widthMm,
          depthMm: i.custom.depthMm,
          heightMm: i.custom.heightMm,
          placement: i.custom.placement,
        });
      } else if (i.variantId && variants.has(i.variantId)) {
        const v = variants.get(i.variantId)!;
        out.set(i.id, {
          label: v.product.titleEn,
          widthMm: v.widthMm,
          depthMm: v.depthMm,
          heightMm: v.heightMm,
          placement: (v.product.placement ?? v.product.category.placement) as Placement,
        });
      }
    }
    return out;
  }
}
