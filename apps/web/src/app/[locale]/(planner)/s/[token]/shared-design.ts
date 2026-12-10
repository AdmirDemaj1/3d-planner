import type { Scene } from "@homecraft/scene-schema";
import { cache } from "react";
import { planPreview } from "@/lib/plan-preview";
import { serverApi } from "@/lib/server-api";

/** A shared design and a top view of its plan, fetched once per request (server side). */
export const getSharedDesign = cache(async (token: string) => {
  try {
    const { data } = await serverApi.GET("/v1/shared/{token}", { params: { path: { token } } });
    if (!data) return null;
    const scene = data.scene as unknown as Scene;
    const ids = [
      ...new Set(
        scene.floors.flatMap((f) => f.items.flatMap((i) => (i.variantId ? [i.variantId] : []))),
      ),
    ];
    const variants = new Map<string, { widthMm: number; depthMm: number }>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data: found } = await serverApi.GET("/v1/products/variants", {
        params: { query: { ids: ids.slice(i, i + 200).join(",") } },
      });
      for (const v of found ?? []) variants.set(v.variantId, v);
    }
    const items = scene.floors.reduce((n, f) => n + f.items.length, 0);
    const rooms = scene.floors.reduce((n, f) => n + f.rooms.length, 0);
    return { design: data, items, rooms, plan: planPreview(scene, (id) => variants.get(id)) };
  } catch {
    return null;
  }
});
