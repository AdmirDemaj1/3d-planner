import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { type FitItem, checkFit, pointInPolygon } from "@homecraft/geometry";
import type { Scene } from "@homecraft/scene-schema";
import { PrismaService } from "../prisma/prisma.service.js";
import { embed, vectorLiteral } from "./embeddings.service.js";
import { ROOM_KINDS, kindOf } from "./kinds.js";
import type { AreaDto, LookGroupDto, RecItemDto } from "./recommendations.dto.js";

type Placement = FitItem["placement"];
type Variant = Awaited<ReturnType<RecommendationsService["variantsFor"]>>[number];

/**
 * Recommendations (Sprint 11) from product embeddings in pgvector: similar items, cheaper
 * alternatives, complete the look for a room, and what fits a free area of the plan. Only
 * published, in-stock products; "fits here" suggestions pass the shared fit rules against the
 * room's walls, doors and furniture, so they always respect the free space.
 */
@Injectable()
export class RecommendationsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Products nearest to a vector (or to a product), best first, with their distance.
   * The HNSW index is approximate and returns at most `hnsw.ef_search` rows (40 by default),
   * whatever the LIMIT, and the status filter runs after it: raise the search width to the limit
   * and let pgvector keep scanning until enough rows pass the filter (iterative scan).
   */
  private async nearest(
    query: { productId: string } | { vector: number[] },
    limit: number,
  ): Promise<Map<string, number>> {
    const n = Math.min(Math.max(limit, 40), 500);
    const exclude = "productId" in query ? query.productId : null;
    const rows = await this.prisma.$transaction(async (tx) => {
      let vector: string;
      if ("productId" in query) {
        const own = await tx.$queryRaw<{ v: string }[]>`
          SELECT embedding::text AS v FROM product_embeddings WHERE product_id = ${query.productId}`;
        if (!own[0]) return [];
        vector = own[0].v;
      } else vector = vectorLiteral(query.vector);
      await tx.$executeRawUnsafe(`SET LOCAL hnsw.ef_search = ${n}`);
      await tx.$executeRawUnsafe(`SET LOCAL hnsw.iterative_scan = relaxed_order`);
      return tx.$queryRawUnsafe<{ product_id: string; dist: number }[]>(
        `SELECT e.product_id, (e.embedding <=> $1::vector) AS dist
         FROM product_embeddings e JOIN products p ON p.id = e.product_id
         WHERE p.status = 'published' AND ($2::text IS NULL OR e.product_id <> $2::text)
         ORDER BY dist LIMIT ${n}`,
        vector,
        exclude,
      );
    });
    // relaxed_order may return near-ties slightly out of order: sort exactly here.
    return new Map(
      rows.map((r) => [r.product_id, Number(r.dist)] as const).sort((a, b) => a[1] - b[1]),
    );
  }

  variantsFor(productIds: string[]) {
    return this.prisma.productVariant.findMany({
      where: { productId: { in: productIds }, stock: { gt: 0 }, product: { status: "published" } },
      include: { product: { include: { category: { select: { slug: true, placement: true } } } } },
      orderBy: { priceMinor: "asc" },
    });
  }

  private card(v: Variant, dist: number): RecItemDto {
    return {
      variantId: v.id,
      productId: v.productId,
      slug: v.product.slug,
      titleEn: v.product.titleEn,
      titleAr: v.product.titleAr,
      kind: this.kind(v),
      priceMinor: v.priceMinor,
      currency: v.currency,
      widthMm: v.widthMm,
      depthMm: v.depthMm,
      heightMm: v.heightMm,
      similarity: Math.round(Math.max(0, 1 - dist) * 1000) / 1000,
    };
  }

  private kind(v: Variant): string | null {
    return kindOf({
      title: v.product.titleEn,
      category: v.product.category.slug,
      widthMm: v.widthMm,
      depthMm: v.depthMm,
      heightMm: v.heightMm,
    });
  }

  private async base(variantId: string): Promise<Variant> {
    const v = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      include: { product: { include: { category: { select: { slug: true, placement: true } } } } },
    });
    if (!v) throw new NotFoundException("Product not found");
    return v;
  }

  /** One card per product, ordered by similarity; same kind first. */
  private async ranked(
    dists: Map<string, number>,
    filter: (v: Variant) => boolean,
    kind: string | null,
    limit: number,
  ): Promise<RecItemDto[]> {
    const variants = (await this.variantsFor([...dists.keys()])).filter(filter);
    const seen = new Set<string>();
    const cards: { card: RecItemDto; same: boolean }[] = [];
    for (const v of variants) {
      if (seen.has(v.productId)) continue;
      seen.add(v.productId);
      const card = this.card(v, dists.get(v.productId) ?? 1);
      cards.push({ card, same: kind !== null && card.kind === kind });
    }
    cards.sort((a, b) => Number(b.same) - Number(a.same) || b.card.similarity - a.card.similarity);
    return cards.slice(0, limit).map((c) => c.card);
  }

  async similar(variantId: string, limit = 6): Promise<RecItemDto[]> {
    const v = await this.base(variantId);
    const dists = await this.nearest({ productId: v.productId }, 60);
    return this.ranked(dists, () => true, this.kind(v), limit);
  }

  /** Same kind, cheaper, most alike first. */
  async cheaper(variantId: string, limit = 6): Promise<RecItemDto[]> {
    const v = await this.base(variantId);
    const kind = this.kind(v);
    const dists = await this.nearest({ productId: v.productId }, 200);
    return this.ranked(
      dists,
      (o) => o.priceMinor < v.priceMinor && (!kind || this.kind(o) === kind),
      kind,
      limit,
    );
  }

  private async design(userId: string, designId: string): Promise<Scene> {
    const d = await this.prisma.design.findFirst({
      where: { id: designId, home: { ownerId: userId } },
    });
    if (!d) throw new NotFoundException("Design not found");
    return d.scene as unknown as Scene;
  }

  /** The room's taste: the mean embedding of its products, else its style profile. */
  private async roomVector(scene: Scene, roomId: string): Promise<number[]> {
    const floor = scene.floors[0]!;
    const room = floor.rooms.find((r) => r.id === roomId);
    if (!room) throw new BadRequestException("Room not found");
    const variantIds = floor.items
      .filter((i) => i.variantId && pointInPolygon([i.pos[0], i.pos[2]], room.polygon))
      .map((i) => i.variantId!);
    if (variantIds.length) {
      const rows = await this.prisma.$queryRawUnsafe<{ v: string | null }[]>(
        `SELECT avg(e.embedding)::text AS v FROM product_embeddings e
         JOIN product_variants pv ON pv.product_id = e.product_id WHERE pv.id = ANY($1::text[])`,
        variantIds,
      );
      const text = rows[0]?.v;
      if (text) return JSON.parse(text) as number[];
    }
    const style = room.style;
    return embed({
      title: "",
      category: "",
      styleTags: style?.styles ?? [],
      colours: style?.colours ?? [],
      materials: style?.materials ?? [],
      widthMm: 0,
      depthMm: 0,
      heightMm: 0,
    });
  }

  async completeTheLook(userId: string, designId: string, roomId: string): Promise<LookGroupDto[]> {
    const scene = await this.design(userId, designId);
    const floor = scene.floors[0]!;
    const room = floor.rooms.find((r) => r.id === roomId);
    if (!room) throw new BadRequestException("Room not found");
    const present = new Set<string>();
    const inRoom = floor.items.filter((i) => pointInPolygon([i.pos[0], i.pos[2]], room.polygon));
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: inRoom.flatMap((i) => (i.variantId ? [i.variantId] : [])) } },
      include: { product: { include: { category: { select: { slug: true, placement: true } } } } },
    });
    for (const v of variants) {
      const k = this.kind(v);
      if (k) present.add(k);
    }
    const wanted = (ROOM_KINDS[room.type] ?? ROOM_KINDS["living"]!).filter((k) => !present.has(k));
    const xs = room.polygon.map((p) => p[0]);
    const zs = room.polygon.map((p) => p[1]);
    const [short, long] = [
      Math.max(...xs) - Math.min(...xs),
      Math.max(...zs) - Math.min(...zs),
    ].sort((a, b) => a - b) as [number, number];
    const dists = await this.nearest({ vector: await this.roomVector(scene, roomId) }, 400);
    const all = await this.ranked(
      dists,
      (v) => {
        const [a, b] = [v.widthMm, v.depthMm].sort((x, y) => x - y) as [number, number];
        return a <= short - 300 && b <= long - 300;
      },
      null,
      400,
    );
    return wanted
      .map((kind) => ({ kind, items: all.filter((c) => c.kind === kind).slice(0, 2) }))
      .filter((g) => g.items.length)
      .slice(0, 5);
  }

  async fitsHere(
    userId: string,
    designId: string,
    area: AreaDto,
    kind?: string,
  ): Promise<RecItemDto[]> {
    const scene = await this.design(userId, designId);
    const floor = scene.floors[0]!;
    const x0 = Math.min(area.x0, area.x1);
    const x1 = Math.max(area.x0, area.x1);
    const z0 = Math.min(area.z0, area.z1);
    const z1 = Math.max(area.z0, area.z1);
    const centre: [number, number] = [Math.round((x0 + x1) / 2), Math.round((z0 + z1) / 2)];
    const room = floor.rooms.find((r) => pointInPolygon(centre, r.polygon));
    if (!room) throw new BadRequestException("Draw the area inside a room");
    // Everything already on the floor, with real sizes.
    const placed = await this.prisma.productVariant.findMany({
      where: { id: { in: floor.items.flatMap((i) => (i.variantId ? [i.variantId] : [])) } },
      include: { product: { include: { category: { select: { placement: true } } } } },
    });
    const sizes = new Map(placed.map((v) => [v.id, v]));
    const existing: FitItem[] = floor.items.flatMap((i) => {
      if (i.custom)
        return [
          {
            id: i.id,
            pos: i.pos,
            rotY: i.rotY,
            widthMm: i.custom.widthMm,
            depthMm: i.custom.depthMm,
            heightMm: i.custom.heightMm,
            placement: i.custom.placement,
            wallId: i.wallId ?? null,
          },
        ];
      const v = i.variantId ? sizes.get(i.variantId) : undefined;
      return v
        ? [
            {
              id: i.id,
              pos: i.pos,
              rotY: i.rotY,
              widthMm: v.widthMm,
              depthMm: v.depthMm,
              heightMm: v.heightMm,
              placement: (v.product.placement ?? v.product.category.placement) as Placement,
              wallId: i.wallId ?? null,
            },
          ]
        : [];
    });
    const w = x1 - x0;
    const d = z1 - z0;
    const dists = await this.nearest({ vector: await this.roomVector(scene, room.id) }, 400);
    const candidates = await this.ranked(
      dists,
      (v) => {
        const placement = v.product.placement ?? v.product.category.placement;
        return placement === "floor" && (!kind || this.kind(v) === kind);
      },
      null,
      400,
    );
    const out: RecItemDto[] = [];
    for (const c of candidates) {
      if (out.length >= 8) break;
      for (const rot of [0, 90, 180, 270]) {
        const [cw, cd] = rot % 180 === 0 ? [c.widthMm, c.depthMm] : [c.depthMm, c.widthMm];
        if (cw > w - 20 || cd > d - 20) continue;
        const item: FitItem = {
          id: "candidate",
          pos: [centre[0], 0, centre[1]],
          rotY: rot,
          widthMm: c.widthMm,
          depthMm: c.depthMm,
          heightMm: c.heightMm,
          placement: "floor",
        };
        if (checkFit(floor, [item, ...existing]).some((x) => x.itemId === "candidate")) continue;
        out.push({ ...c, pos: [centre[0], 0, centre[1]], rotY: rot });
        break;
      }
    }
    return out;
  }
}
