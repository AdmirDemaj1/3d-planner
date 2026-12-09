import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";
import { SearchService } from "../search/search.service.js";
import { kindOf } from "./kinds.js";

export const DIMS = 64;

/** FNV-1a 32-bit hash. */
function fnv(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export interface EmbeddingInput {
  title: string;
  category: string;
  styleTags: string[];
  colours: string[];
  materials: string[];
  widthMm: number;
  depthMm: number;
  heightMm: number;
}

/**
 * A product's embedding: weighted attribute features (kind, styles, colours, materials, category,
 * title words, size class) hashed into 64 signed dimensions and L2-normalised. Deterministic and
 * free to compute; a learned text/image embedding can replace it behind the same table (ADR 0016).
 */
export function embed(p: EmbeddingInput): number[] {
  const v = new Array<number>(DIMS).fill(0);
  const add = (feature: string, weight: number) => {
    const h = fnv(feature);
    v[h % DIMS]! += (h & 0x80000000 ? -1 : 1) * weight;
  };
  const kind = kindOf(p);
  if (kind) add(`kind:${kind}`, 2.5);
  add(`category:${p.category}`, 1);
  for (const s of p.styleTags) add(`style:${s.toLowerCase()}`, 2);
  for (const c of p.colours) for (const w of c.toLowerCase().split(/\s+/)) add(`colour:${w}`, 1.5);
  for (const m of p.materials) add(`material:${m.toLowerCase()}`, 1.2);
  for (const w of p.title.toLowerCase().split(/[^a-z0-9]+/))
    if (w.length > 2) add(`word:${w}`, 0.4);
  const area = (p.widthMm * p.depthMm) / 1e6;
  add(`size:${area < 0.5 ? "s" : area < 1.5 ? "m" : area < 3 ? "l" : "xl"}`, 0.6);
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => Math.round((x / norm) * 1e6) / 1e6);
}

export const vectorLiteral = (v: number[]) => `[${v.join(",")}]`;

@Injectable()
export class EmbeddingsService implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(EmbeddingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly search: SearchService,
  ) {}

  onModuleInit(): void {
    // Every catalog change re-indexes search; embeddings follow the same events.
    this.search.onProductChanged((productId) => this.refresh(productId));
  }

  /** Backfills products without an embedding (new installs, the demo catalog), off the boot path. */
  onApplicationBootstrap(): void {
    void this.backfill().catch((error: unknown) =>
      this.logger.warn(
        `Embeddings backfill failed: ${error instanceof Error ? error.message : "unknown"}`,
      ),
    );
  }

  async backfill(): Promise<void> {
    const missing = await this.prisma.product.findMany({
      where: { embedding: null },
      select: { id: true },
      take: 5000,
    });
    for (const p of missing) await this.refresh(p.id);
    if (missing.length) this.logger.log(`Embeddings: ${missing.length} products computed`);
  }

  async refresh(productId: string): Promise<void> {
    const p = await this.prisma.product.findUnique({
      where: { id: productId },
      include: {
        category: { select: { slug: true } },
        variants: { take: 1, orderBy: { priceMinor: "asc" } },
      },
    });
    if (!p) return;
    const v = p.variants[0];
    const vector = embed({
      title: p.titleEn,
      category: p.category.slug,
      styleTags: p.styleTags,
      colours: p.colours,
      materials: p.materials,
      widthMm: v?.widthMm ?? 0,
      depthMm: v?.depthMm ?? 0,
      heightMm: v?.heightMm ?? 0,
    });
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO product_embeddings (product_id, embedding, updated_at) VALUES ($1, $2::vector, now())
       ON CONFLICT (product_id) DO UPDATE SET embedding = EXCLUDED.embedding, updated_at = now()`,
      productId,
      vectorLiteral(vector),
    );
  }
}
