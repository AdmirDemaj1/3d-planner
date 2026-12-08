import {
  type AssetJobData,
  type AssetJobResult,
  assetJobData,
  assetJobResult,
} from "@homecraft/jobs";
import { processModel } from "./pipeline.js";
import type { ObjectStore } from "./storage.js";

/**
 * Processes one asset job. Model problems (invalid file, wrong scale, too large) are returned as a
 * "rejected" result and never retried; infrastructure errors (storage down) throw so BullMQ retries.
 */
export async function handleAssetJob(raw: unknown, store: ObjectStore): Promise<AssetJobResult> {
  const data: AssetJobData = assetJobData.parse(raw);
  const source = await store.get(data.sourceKey);
  const { result, lods } = await processModel(source, data.declaredMm);

  const lodKeys: string[] = [];
  for (const [i, glb] of lods.entries()) {
    const key = `${data.outputPrefix}lod${i}.glb`;
    await store.put(key, glb, "model/gltf-binary");
    lodKeys.push(key);
  }

  return assetJobResult.parse({
    ...result,
    lodKeys,
    ...(lodKeys[0] ? { optimizedKey: lodKeys[0], optimizedBytes: lods[0]!.byteLength } : {}),
  });
}
