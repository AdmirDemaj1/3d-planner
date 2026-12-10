import type { Scene } from "@homecraft/scene-schema";
import type { Prisma } from "../generated/prisma/client.js";
import type { PrismaService } from "../prisma/prisma.service.js";

/** Autosaves within this window update the newest snapshot instead of adding one. */
export const HISTORY_WINDOW_MS = 5 * 60 * 1000;
/** Snapshots kept per design (the oldest are dropped). */
export const HISTORY_KEEP = 50;

export type VersionReason = "created" | "autosave" | "before_restore" | "restore" | "ai_accept";

const itemCount = (scene: Scene) => scene.floors.reduce((n, f) => n + f.items.length, 0);

/**
 * Records a design's scene in its history (Sprint 13). A burst of autosaves becomes one entry:
 * an autosave less than HISTORY_WINDOW_MS after the newest autosave entry updates that entry.
 * Every other reason (created, restore, AI accepted…) always adds an entry, so a restore point is
 * never overwritten.
 */
export async function recordVersion(
  prisma: PrismaService,
  designId: string,
  scene: Scene,
  revision: number,
  reason: VersionReason,
  now = new Date(),
): Promise<void> {
  const data = {
    revision,
    schemaVersion: scene.schemaVersion,
    scene: scene as unknown as Prisma.InputJsonValue,
    itemCount: itemCount(scene),
  };
  const latest = await prisma.designVersion.findFirst({
    where: { designId },
    orderBy: { createdAt: "desc" },
    select: { id: true, reason: true, createdAt: true },
  });
  if (
    reason === "autosave" &&
    latest?.reason === "autosave" &&
    now.getTime() - latest.createdAt.getTime() < HISTORY_WINDOW_MS
  ) {
    await prisma.designVersion.update({ where: { id: latest.id }, data });
    return;
  }
  await prisma.designVersion.create({ data: { ...data, designId, reason, createdAt: now } });
  const old = await prisma.designVersion.findMany({
    where: { designId },
    orderBy: { createdAt: "desc" },
    skip: HISTORY_KEEP,
    select: { id: true },
  });
  if (old.length)
    await prisma.designVersion.deleteMany({ where: { id: { in: old.map((v) => v.id) } } });
}
