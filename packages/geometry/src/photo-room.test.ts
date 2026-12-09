import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type PhotoTaps,
  PhotoRoomError,
  photoFloorPoint,
  photoProject,
  reconstructPhotoRoom,
} from "./photo-room.js";

interface Fixture {
  measurement: { kind: "wall_length"; mm: number; wall: number };
  photos: {
    camera: { f: number; cx: number; cy: number; rWc: number[][] };
    floor: [number, number][];
    wall: number;
    ceiling: { corner: number; point: [number, number] } | null;
  }[];
  expected: { widthMm: number; depthMm: number; ceilingMm: number | null };
}

// Written by services/vision tests from a rendered room with known cameras: both languages must agree.
const fixture = JSON.parse(
  readFileSync(new URL("../fixtures/photo-room.json", import.meta.url), "utf8"),
) as Fixture;
const photos: PhotoTaps[] = fixture.photos;

describe("room from photos (shared fixture with services/vision)", () => {
  it("reconstructs the same room as the Python implementation", () => {
    const est = reconstructPhotoRoom(photos, fixture.measurement);
    expect(est.widthMm).toBe(fixture.expected.widthMm);
    expect(est.depthMm).toBe(fixture.expected.depthMm);
    expect(est.ceilingMm).toBe(fixture.expected.ceilingMm);
  });

  it("projects floor points back to the pixels they came from", () => {
    const p = photos[0]!;
    const [u, v] = p.floor[0]!;
    const q = photoFloorPoint(p.camera, u, v)!;
    const back = photoProject(p.camera, [q[0], 0, q[1]])!;
    expect(back[0]).toBeCloseTo(u, 6);
    expect(back[1]).toBeCloseTo(v, 6);
  });

  it("refuses rooms it cannot measure", () => {
    expect(() =>
      reconstructPhotoRoom(
        photos.filter((p) => p.wall % 2 === 0),
        { kind: "wall_length", mm: 3000, wall: 0 },
      ),
    ).toThrow(PhotoRoomError);
    const noCeiling = photos.map((p) => ({ ...p, ceiling: null }));
    expect(() => reconstructPhotoRoom(noCeiling, { kind: "ceiling_height", mm: 2600 })).toThrow(
      /ceiling/,
    );
    expect(
      reconstructPhotoRoom(noCeiling, { kind: "wall_length", mm: 3000, wall: 0 }).warnings,
    ).toContain("assumed_equal_camera_height");
  });
});
