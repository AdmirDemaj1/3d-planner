import { describe, expect, it } from "vitest";
import { handleAssetJob } from "./handler.js";
import type { ObjectStore } from "./storage.js";
import { boxGlb } from "./test-models.js";

class MemoryStore implements ObjectStore {
  readonly objects = new Map<string, { body: Uint8Array; contentType: string }>();
  async get(key: string) {
    const obj = this.objects.get(key);
    if (!obj) throw new Error(`missing ${key}`);
    return obj.body;
  }
  async put(key: string, body: Uint8Array, contentType: string) {
    this.objects.set(key, { body, contentType });
  }
}

const declaredMm = { width: 2000, depth: 900, height: 850 };

describe("handleAssetJob", () => {
  it("writes LOD0..LOD2 under the output prefix and returns their keys", async () => {
    const store = new MemoryStore();
    await store.put("uploads/a1/source.glb", await boxGlb([2, 0.85, 0.9]), "model/gltf-binary");
    const result = await handleAssetJob(
      { assetId: "a1", sourceKey: "uploads/a1/source.glb", outputPrefix: "assets/a1/", declaredMm },
      store,
    );
    expect(result.status).toBe("ready");
    expect(result.lodKeys).toEqual([
      "assets/a1/lod0.glb",
      "assets/a1/lod1.glb",
      "assets/a1/lod2.glb",
    ]);
    expect(result.optimizedKey).toBe("assets/a1/lod0.glb");
    expect(store.objects.get("assets/a1/lod0.glb")?.contentType).toBe("model/gltf-binary");
  });

  it("returns a rejection (no retry) without writing outputs", async () => {
    const store = new MemoryStore();
    await store.put("uploads/a2/source.glb", await boxGlb([2.2, 0.935, 0.99]), "model/gltf-binary");
    const result = await handleAssetJob(
      { assetId: "a2", sourceKey: "uploads/a2/source.glb", outputPrefix: "assets/a2/", declaredMm },
      store,
    );
    expect(result.status).toBe("rejected");
    expect(result.lodKeys).toEqual([]);
    expect([...store.objects.keys()]).toEqual(["uploads/a2/source.glb"]);
  });

  it("throws on infrastructure errors so the job is retried", async () => {
    await expect(
      handleAssetJob(
        { assetId: "a3", sourceKey: "missing.glb", outputPrefix: "assets/a3/", declaredMm },
        new MemoryStore(),
      ),
    ).rejects.toThrow(/missing/);
  });

  it("refuses malformed job data", async () => {
    await expect(handleAssetJob({ assetId: "x" }, new MemoryStore())).rejects.toThrow();
  });
});
