// The laid-out diagram: plain data shared by the layout step, the renderer and
// the player. Kept apart from the layout engine so that code which only draws
// a finished scene does not have to load it.

import type { Point } from "./geometry.ts";
import type { NodeKind } from "./model.ts";
import { textWidth } from "./text.ts";

export interface SceneNode {
  id: string;
  label: string;
  kind: NodeKind;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SceneGroup {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SceneEdge {
  id: string;
  a: string;
  b: string;
  toA: boolean;
  toB: boolean;
  /** Route from the `a` end to the `b` end. */
  points: Point[];
  label?: string;
  /** Where labels on this edge are centred: its reserved slot, or its longest run. */
  labelAt: Point;
}

export interface Scene {
  width: number;
  height: number;
  nodes: SceneNode[];
  groups: SceneGroup[];
  edges: SceneEdge[];
}

export const NODE_FONT = 14;
export const NODE_WEIGHT = 600;
export const LABEL_FONT = 12;
export const LABEL_WEIGHT = 500;
export const LABEL_MAX_TEXT = 190;
export const LABEL_PAD_X = 9;
export const LABEL_HEIGHT = 22;

export function labelPillWidth(text: string): number {
  return Math.min(textWidth(text, LABEL_FONT, LABEL_WEIGHT), LABEL_MAX_TEXT) + LABEL_PAD_X * 2;
}
