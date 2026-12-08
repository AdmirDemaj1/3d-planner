"use client";

import type { Scene } from "@homecraft/scene-schema";
import { create } from "zustand";
import type { Command } from "./commands";
import { createHistory } from "./history";

export type Tool = "select" | "wall" | "room" | "door" | "window" | "measure";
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
  usePlanner.setState({ ...next, version: s.version + 1, selection: exists ? sel : null });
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
};
