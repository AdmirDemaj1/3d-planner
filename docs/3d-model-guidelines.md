# 3D model guidelines (PBR material standard)

For whoever prepares product models for HomeCraft: the house vendor's catalog team today, other
vendors later. A model that follows these rules looks right next to every other product, in
daylight and at night, and loads fast on a phone.

## Files

- **Format:** glTF 2.0 binary (`.glb`). Embedded textures. Draco or meshopt compression is fine;
  the asset pipeline re-compresses anyway.
- **One product per file**, one variant per file (a different colour is a different file or a
  different material on the same mesh).
- **Size limit after optimisation:** 5 MB. The pipeline simplifies heavier models and makes two
  lower levels of detail (LOD1 at 50 %, LOD2 at 15 % of the triangles) automatically.
- **Triangles:** aim for under 50 000 for large furniture, under 10 000 for small decor.

## Scale, origin and orientation

- **Units are metres.** The bounding box must match the product's declared width × depth × height
  within ±2 %. The pipeline measures every model against the declared size and reports any
  difference; in the planner the product always occupies exactly its declared size.
- **Origin:** bottom centre of the bounding box (the product stands on y = 0).
- **Front faces +Z.** Width runs along X, depth along Z, height along Y.
- No cameras, lights or animations in the file.

## Materials: metallic-roughness PBR

Use the glTF core material (`pbrMetallicRoughness`) only. Specular-glossiness and unlit
materials are not supported.

| Map                | Content                                            | Colour space | Notes                                                                            |
| ------------------ | -------------------------------------------------- | ------------ | -------------------------------------------------------------------------------- |
| Base colour        | Albedo only: no baked light, shadow or highlights  | sRGB         | Values between 30 and 240 (sRGB); pure black or white look wrong under any light |
| Metallic-roughness | Roughness in G, metallic in B                      | Linear       | Metallic is 0 or 1 (raw metal); mixed values only at transitions                 |
| Normal             | Tangent-space, OpenGL convention (+Y up)           | Linear       | Fine surface detail: weave, wood grain, stitching                                |
| Occlusion          | Ambient occlusion in R                             | Linear       | Optional; may share the metallic-roughness texture                               |
| Emissive           | Only for parts that give light (lamp shades, LEDs) | sRGB         | Lighting products: see below                                                     |

Reference values for common materials:

| Material                     | Metallic | Roughness | Base colour hint                            |
| ---------------------------- | -------- | --------- | ------------------------------------------- |
| Fabric (cotton, linen, wool) | 0        | 0.8–1.0   | Measured fabric colour, no sheen painted in |
| Velvet                       | 0        | 0.6–0.8   | Use the normal map for the pile             |
| Leather                      | 0        | 0.4–0.6   |                                             |
| Oak, walnut (oiled)          | 0        | 0.5–0.7   | Grain in base colour and normal             |
| Lacquered wood, painted MDF  | 0        | 0.2–0.4   |                                             |
| Brushed steel, brass         | 1        | 0.3–0.5   | Base colour is the metal's tint             |
| Polished chrome              | 1        | 0.05–0.15 |                                             |
| Marble                       | 0        | 0.1–0.3   |                                             |
| Glass                        | 0        | 0–0.1     | Alpha blend, base colour alpha 0.1–0.3      |
| Rattan, jute                 | 0        | 0.8–1.0   | Alpha mask for open weave                   |

- **Textures:** power-of-two sizes, at most 2048 × 2048 (the pipeline caps LOD0 at 2048, LOD1 at
  1024, LOD2 at 512). Reuse one texture set across parts where possible.
- **Alpha:** `MASK` for cut-outs (weave, leaves), `BLEND` only for glass. Never leave a solid part
  in `BLEND` mode: it sorts badly and casts no shadow.
- **Double-sided:** only for thin single-layer parts (leaves, fabric edges).

## Lighting products

- The bulb or diffuser gets an emissive material (warm white, `#ffd9a8`, strength 1). The tour
  adds a real light at the product's top (lamps) or bottom (pendants) in the evening and night
  presets, so do not model light cones or glow geometry.

## How it is shown

- The planner and the tour light every product with the same image-based studio environment and a
  sun; the high quality preset adds soft shadows and ambient occlusion. Products without a model
  are shown as boxes at their exact size.
- Quality presets (low / medium / high) are picked from the device; shoppers can change them.
  A model that relies on high-preset effects to look right will look wrong on phones: bake
  nothing, keep materials honest.

## Checklist before upload

- [ ] `.glb`, metres, origin bottom centre, front +Z
- [ ] Bounding box within ±2 % of the declared W × D × H
- [ ] Metallic-roughness materials, maps in the right colour spaces
- [ ] No baked lighting in the base colour
- [ ] Textures ≤ 2048, power of two
- [ ] Under 5 MB after compression, triangle budget respected
- [ ] Passes the [glTF validator](https://github.khronos.org/glTF-Validator/) with no errors
