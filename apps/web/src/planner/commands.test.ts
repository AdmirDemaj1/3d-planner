import { formatAreaM2, polygonAreaMm2, wallLength } from "@homecraft/geometry";
import { type Scene, scene as sceneSchema } from "@homecraft/scene-schema";
import { describe, expect, it } from "vitest";
import { type Command, applyCommand, vertices } from "./commands";
import { createHistory } from "./history";

const empty: Scene = {
  schemaVersion: 1,
  units: "mm",
  floors: [{ id: "f1", ceilingHeight: 2700, walls: [], openings: [], rooms: [], items: [] }],
};

const RECT: [number, number][] = [
  [0, 0],
  [4200, 0],
  [4200, 3600],
  [0, 3600],
];
const drawRoom = (scene = empty) =>
  applyCommand(scene, { type: "addWalls", points: RECT, closed: true, thickness: 150 });
const floor = (s: Scene) => s.floors[0]!;
const valid = (s: Scene) => expect(sceneSchema.safeParse(s).success).toBe(true);

describe("planner commands", () => {
  it("Sprint 6 acceptance: drawing a 4.20 × 3.60 m room shows 15.12 m²", () => {
    const s = drawRoom();
    expect(floor(s).walls).toHaveLength(4);
    expect(floor(s).rooms).toHaveLength(1);
    expect(formatAreaM2(polygonAreaMm2(floor(s).rooms[0]!.polygon))).toBe("15.12 m²");
    valid(s);
  });

  it("an open polyline makes walls but no room; closing it with one more wall makes the room", () => {
    const open = applyCommand(empty, {
      type: "addWalls",
      points: RECT,
      closed: false,
      thickness: 150,
    });
    expect(floor(open).walls).toHaveLength(3);
    expect(floor(open).rooms).toHaveLength(0);
    const closed = applyCommand(open, {
      type: "addWalls",
      points: [
        [0, 3600],
        [0, 0],
      ],
      closed: false,
      thickness: 150,
    });
    expect(floor(closed).rooms).toHaveLength(1);
  });

  it("ignores walls shorter than 10 cm and no-op commands (same scene object)", () => {
    expect(
      applyCommand(empty, {
        type: "addWalls",
        points: [
          [0, 0],
          [50, 0],
        ],
        closed: false,
        thickness: 150,
      }),
    ).toBe(empty);
    const s = drawRoom();
    expect(applyCommand(s, { type: "deleteWall", id: "nope" })).toBe(s);
    expect(applyCommand(s, { type: "moveVertex", from: [0, 0], to: [0, 0] })).toBe(s);
  });

  it("setting a wall's length moves the shared corner, keeping the room closed", () => {
    const s = drawRoom();
    const top = floor(s).walls[0]!;
    const resized = applyCommand(s, { type: "updateWall", id: top.id, length: 5000 });
    expect(wallLength(floor(resized).walls[0]!)).toBe(5000);
    expect(floor(resized).rooms).toHaveLength(1);
    expect(vertices(floor(resized))).toHaveLength(4);
  });

  it("dragging a vertex moves every wall joined there", () => {
    const s = applyCommand(drawRoom(), {
      type: "moveVertex",
      from: [4200, 3600],
      to: [5000, 4000],
    });
    expect(
      floor(s).walls.filter(
        (w) => (w.a[0] === 5000 && w.a[1] === 4000) || (w.b[0] === 5000 && w.b[1] === 4000),
      ),
    ).toHaveLength(2);
    expect(floor(s).rooms).toHaveLength(1);
  });

  it("room names and types survive wall edits", () => {
    let s = drawRoom();
    const roomId = floor(s).rooms[0]!.id;
    s = applyCommand(s, {
      type: "updateRoom",
      id: roomId,
      patch: { name: "Living", type: "living" },
    });
    s = applyCommand(s, { type: "updateWall", id: floor(s).walls[0]!.id, length: 4800 });
    expect(floor(s).rooms[0]).toMatchObject({ id: roomId, name: "Living", type: "living" });
  });

  it("places doors and windows on walls, refuses overlaps, and removes them with their wall", () => {
    let s = drawRoom();
    const wall = floor(s).walls[0]!;
    s = applyCommand(s, {
      type: "addOpening",
      wallId: wall.id,
      kind: "door",
      centreOffset: 1000,
      width: 900,
      height: 2100,
    });
    expect(floor(s).openings[0]).toMatchObject({ type: "door", offset: 550, swing: "in-left" });
    const overlapping = applyCommand(s, {
      type: "addOpening",
      wallId: wall.id,
      kind: "window",
      centreOffset: 1200,
      width: 1200,
      height: 1200,
    });
    expect(overlapping).toBe(s);
    s = applyCommand(s, {
      type: "addOpening",
      wallId: wall.id,
      kind: "window",
      centreOffset: 3000,
      width: 1200,
      height: 1200,
      sillHeight: 900,
    });
    expect(floor(s).openings).toHaveLength(2);
    valid(s);
    s = applyCommand(s, { type: "deleteWall", id: wall.id });
    expect(floor(s).openings).toHaveLength(0);
    expect(floor(s).rooms).toHaveLength(0);
  });

  it("shortening a wall re-places or drops openings that no longer fit", () => {
    let s = drawRoom();
    const wall = floor(s).walls[0]!;
    s = applyCommand(s, {
      type: "addOpening",
      wallId: wall.id,
      kind: "door",
      centreOffset: 3500,
      width: 900,
      height: 2100,
    });
    s = applyCommand(s, { type: "updateWall", id: wall.id, length: 2000 });
    const door = floor(s).openings[0]!;
    expect(door.offset + door.width).toBeLessThanOrEqual(2000);
    s = applyCommand(s, { type: "updateWall", id: wall.id, length: 800 });
    expect(floor(s).openings).toHaveLength(0);
    valid(s);
  });

  it("ceiling height is clamped and openings never exceed it", () => {
    let s = drawRoom();
    s = applyCommand(s, {
      type: "addOpening",
      wallId: floor(s).walls[0]!.id,
      kind: "door",
      centreOffset: 1000,
      width: 900,
      height: 2400,
    });
    s = applyCommand(s, { type: "setCeilingHeight", value: 2200 });
    expect(floor(s).ceilingHeight).toBe(2200);
    expect(floor(s).openings[0]!.height).toBeLessThanOrEqual(2200);
    expect(floor(applyCommand(s, { type: "setCeilingHeight", value: 100 })).ceilingHeight).toBe(
      2000,
    );
    valid(s);
  });
});

describe("undo/redo works for every action", () => {
  const base = drawRoom();
  const wall = floor(base).walls[0]!;
  const withDoor = applyCommand(base, {
    type: "addOpening",
    wallId: wall.id,
    kind: "door",
    centreOffset: 1000,
    width: 900,
    height: 2100,
  });
  const doorId = floor(withDoor).openings[0]!.id;
  const roomId = floor(base).rooms[0]!.id;

  const cases: [string, Scene, Command][] = [
    ["addWalls", empty, { type: "addWalls", points: RECT, closed: true, thickness: 150 }],
    ["updateWall length", base, { type: "updateWall", id: wall.id, length: 5000 }],
    ["updateWall thickness", base, { type: "updateWall", id: wall.id, thickness: 250 }],
    ["moveVertex", base, { type: "moveVertex", from: [0, 0], to: [-500, -500] }],
    ["deleteWall", base, { type: "deleteWall", id: wall.id }],
    [
      "addOpening",
      base,
      {
        type: "addOpening",
        wallId: wall.id,
        kind: "window",
        centreOffset: 2000,
        width: 1200,
        height: 1200,
      },
    ],
    [
      "updateOpening",
      withDoor,
      { type: "updateOpening", id: doorId, patch: { width: 1000, swing: "out-right" } },
    ],
    ["deleteOpening", withDoor, { type: "deleteOpening", id: doorId }],
    [
      "updateRoom",
      base,
      { type: "updateRoom", id: roomId, patch: { name: "Study", type: "office" } },
    ],
    ["setCeilingHeight", base, { type: "setCeilingHeight", value: 3000 }],
  ];

  it.each(cases)(
    "%s: undo restores the exact previous scene, redo re-applies it",
    (_name, start, cmd) => {
      const history = createHistory(start);
      history.dispatch(cmd);
      const after = history.state().scene;
      expect(after).not.toEqual(start);
      history.undo();
      expect(history.state().scene).toEqual(start);
      history.redo();
      expect(history.state().scene).toEqual(after);
    },
  );

  it("a new action after undo clears the redo stack; history is capped", () => {
    const history = createHistory(empty, 3);
    history.dispatch({ type: "addWalls", points: RECT, closed: true, thickness: 150 });
    history.undo();
    expect(history.state().canRedo).toBe(true);
    history.dispatch({ type: "setCeilingHeight", value: 3000 });
    expect(history.state().canRedo).toBe(false);
    for (let i = 0; i < 5; i++)
      history.dispatch({ type: "setCeilingHeight", value: 2500 + i * 10 });
    let undos = 0;
    while (history.state().canUndo) {
      history.undo();
      undos++;
    }
    expect(undos).toBe(3);
  });
});
