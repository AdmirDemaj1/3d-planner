"use client";

import type { Scene } from "@homecraft/scene-schema";
import { create } from "zustand";
import { type Command, type DiffOp, applyCommand } from "./commands";
import { createHistory } from "./history";

export type Tool = "select" | "wall" | "room" | "door" | "window" | "measure" | "fits";
export type Selection = { kind: "wall" | "opening" | "room" | "item"; id: string } | null;
export type ViewMode = "2d" | "3d" | "split";
export type Unit = "cm" | "in";

interface PlannerState {
  scene: Scene;
  canUndo: boolean;
  canRedo: boolean;
  /** Bumped on every scene change (drives autosave). */
  version: number;
  tool: Tool;
  selection: Selection;
  unit: Unit;
  wallThickness: number;
  view: ViewMode;
  /** Shared links: everything is viewable, nothing is editable. */
  readOnly: boolean;
  /** A proposed change shown as a preview (assistant diff) until accepted or discarded. */
  preview: { scene: Scene; changed: string[]; removed: string[] } | null;
  /** "Find what fits": the free area drawn on the plan (mm). */
  fitsArea: { x0: number; z0: number; x1: number; z1: number } | null;
}

let history = createHistory({ schemaVersion: 1, units: "mm", floors: [] });

export const usePlanner = create<PlannerState>(() => ({
  ...history.state(),
  version: 0,
  tool: "select",
  selection: null,
  unit: "cm",
  wallThickness: 150,
  view: "split",
  readOnly: false,
  preview: null,
  fitsArea: null,
}));

function sync(changed: boolean): void {
  if (!changed) return;
  const s = usePlanner.getState();
  const next = history.state();
  // Drop a selection whose element no longer exists.
  const floor = next.scene.floors[0];
  const sel = s.selection;
  const exists =
    !sel ||
    (sel.kind === "wall" && floor?.walls.some((w) => w.id === sel.id)) ||
    (sel.kind === "opening" && floor?.openings.some((o) => o.id === sel.id)) ||
    (sel.kind === "room" && floor?.rooms.some((r) => r.id === sel.id)) ||
    (sel.kind === "item" && floor?.items.some((i) => i.id === sel.id));
  // Any edit ends a pending preview (it was computed from the previous scene).
  usePlanner.setState({
    ...next,
    version: s.version + 1,
    selection: exists ? sel : null,
    preview: null,
  });
}

export const planner = {
  load(scene: Scene, options: { readOnly?: boolean } = {}): void {
    history = createHistory(scene);
    const unit =
      (typeof window !== "undefined" && window.localStorage.getItem("hc.unit")) === "in"
        ? "in"
        : "cm";
    usePlanner.setState({
      ...history.state(),
      version: 0,
      tool: "select",
      selection: null,
      unit,
      readOnly: options.readOnly ?? false,
      preview: null,
      fitsArea: null,
    });
  },
  dispatch(cmd: Command): boolean {
    if (usePlanner.getState().readOnly) return false;
    const changed = history.dispatch(cmd);
    sync(changed);
    return changed;
  },
  undo: () => sync(history.undo()),
  redo: () => sync(history.redo()),
  setTool: (tool: Tool) => usePlanner.setState({ tool, selection: null }),
  select: (selection: Selection) => usePlanner.setState({ selection }),
  setUnit(unit: Unit) {
    window.localStorage.setItem("hc.unit", unit);
    usePlanner.setState({ unit });
  },
  setWallThickness: (wallThickness: number) => usePlanner.setState({ wallThickness }),
  setView: (view: ViewMode) => usePlanner.setState({ view }),
  /** Shows what a diff would do without changing the design (rule 5: the shopper decides). */
  previewDiff(ops: DiffOp[]): void {
    const scene = usePlanner.getState().scene;
    const next = applyCommand(scene, { type: "applyDiff", ops });
    usePlanner.setState({
      preview: {
        scene: next,
        changed: ops.filter((o) => o.op !== "remove").map((o) => o.itemId),
        removed: ops.filter((o) => o.op === "remove").map((o) => o.itemId),
      },
    });
  },
  /** Shows another scene read-only (e.g. a version from the design's history). */
  previewScene(scene: Scene): void {
    usePlanner.setState({ preview: { scene, changed: [], removed: [] } });
  },
  clearPreview: () => usePlanner.setState({ preview: null }),
  setFitsArea: (fitsArea: PlannerState["fitsArea"]) => usePlanner.setState({ fitsArea }),
};
