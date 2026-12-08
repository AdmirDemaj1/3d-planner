import { Document, NodeIO } from "@gltf-transform/core";

/**
 * Builds a box-shaped GLB of the given size in metres, as a vendor's exporter would.
 * `offset` moves the box away from the origin; `rotateY90` turns it a quarter turn.
 */
export async function boxGlb(
  sizeM: [x: number, y: number, z: number],
  options: { offset?: [number, number, number]; rotateY90?: boolean } = {},
): Promise<Uint8Array> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const [x, y, z] = sizeM.map((v) => v / 2) as [number, number, number];
  // 8 corners, 12 triangles.
  const positions = new Float32Array([
    -x,
    -y,
    -z,
    x,
    -y,
    -z,
    x,
    y,
    -z,
    -x,
    y,
    -z,
    -x,
    -y,
    z,
    x,
    -y,
    z,
    x,
    y,
    z,
    -x,
    y,
    z,
  ]);
  const indices = new Uint16Array([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 0, 4,
    7, 0, 7, 3,
  ]);
  const position = doc.createAccessor().setType("VEC3").setArray(positions).setBuffer(buffer);
  const index = doc.createAccessor().setType("SCALAR").setArray(indices).setBuffer(buffer);
  const material = doc.createMaterial("fabric").setBaseColorFactor([0.6, 0.6, 0.62, 1]);
  const prim = doc
    .createPrimitive()
    .setAttribute("POSITION", position)
    .setIndices(index)
    .setMaterial(material);
  const mesh = doc.createMesh("box").addPrimitive(prim);
  const node = doc.createNode("box").setMesh(mesh);
  if (options.offset) node.setTranslation(options.offset);
  if (options.rotateY90) node.setRotation([0, Math.SQRT1_2, 0, Math.SQRT1_2]);
  doc.createScene("scene").addChild(node);
  return new NodeIO().writeBinary(doc);
}
