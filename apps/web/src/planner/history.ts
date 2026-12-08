import type { Scene } from "@homecraft/scene-schema";
import { type Command, applyCommand } from "./commands";

export const HISTORY_LIMIT = 200;

export interface HistoryState {
  scene: Scene;
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * Snapshot-based undo/redo over immutable scenes. Commands never mutate, so keeping references to
 * previous scenes is cheap (unchanged floors and walls are shared between snapshots).
 */
export function createHistory(initial: Scene, limit = HISTORY_LIMIT) {
  let past: Scene[] = [];
  let present = initial;
  let future: Scene[] = [];

  const state = (): HistoryState => ({
    scene: present,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
  });

  return {
    state,
    /** Returns true if the command changed the scene. */
    dispatch(cmd: Command, floorIndex = 0): boolean {
      const next = applyCommand(present, cmd, floorIndex);
      if (next === present) return false;
      past = [...past, present].slice(-limit);
      present = next;
      future = [];
      return true;
    },
    undo(): boolean {
      const prev = past[past.length - 1];
      if (!prev) return false;
      past = past.slice(0, -1);
      future = [present, ...future];
      present = prev;
      return true;
    },
    redo(): boolean {
      const next = future[0];
      if (!next) return false;
      future = future.slice(1);
      past = [...past, present];
      present = next;
      return true;
    },
    reset(scene: Scene): void {
      past = [];
      future = [];
      present = scene;
    },
  };
}
