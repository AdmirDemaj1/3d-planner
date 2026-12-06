# apps/asset-worker (Sprint 2)

This Node BullMQ worker will process vendor 3D models:

1. Validate the GLB/glTF with the glTF validator.
2. Measure the bounding box and compare it to the declared W × D × H mm (±2%, otherwise reject
   with a report).
3. Normalise the model: bounding box equals the declared size, origin at bottom centre, facing +Z
   (see `docs/adr/0005-coordinate-system.md`).
4. Compress it (Draco/Meshopt, KTX2 textures), generate 2 LODs and a thumbnail, then write the
   report to `Asset3D`.

It is intentionally empty in Sprint 0.
