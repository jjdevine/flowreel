// The laid-out diagram: plain data shared by the layout step, the renderer and
// the player. Kept apart from the layout engine so that code which only draws
// a finished scene does not have to load it.

import type { Point } from "./geometry.ts";
import type { NodeKind } from "./model.ts";
import { textWidth, truncate, wrapBalanced } from "./text.ts";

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
  /** The centre of the slot reserved for this edge's labels, or, when `labelSide` is set,
   *  the middle of its longest run, which labels sit beside. */
  labelAt: Point;
  /** Which side of the run a label sits on. Unset when the edge has a slot of its own. */
  labelSide?: "above" | "below" | "right" | "left";
  /** Extra distance from the run, when a label right beside it would cover a box. */
  labelShift?: number;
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
/** Distance between the lines of a label, and of a node's name, when they wrap. */
export const LABEL_LINE = 15;
export const NODE_LINE = 18;
/** A node's name wraps once it is wider than this. */
export const NODE_MAX_TEXT = 170;

/** Gap between a line and a label that sits beside it. */
export const LABEL_GAP = 5;

/** Centre of a label `width` wide on this edge: in its slot, or just beside its longest run,
 *  kept wholly inside the picture. The line and its arrow stay visible however short. */
export function labelCentre(
  edge: SceneEdge,
  width: number,
  scene: { width: number; height: number },
  height = LABEL_HEIGHT,
): Point {
  let [x, y] = edge.labelAt;
  if (!edge.labelSide) return [x, y];
  const shift = edge.labelShift ?? 0;
  const dy = height / 2 + LABEL_GAP + shift;
  const dx = width / 2 + LABEL_GAP + shift;
  if (edge.labelSide === "above") y -= dy;
  else if (edge.labelSide === "below") y += dy;
  else if (edge.labelSide === "right") x += dx;
  else x -= dx;
  const halfW = width / 2 + 2;
  const halfH = height / 2 + 2;
  return [
    halfW * 2 >= scene.width ? scene.width / 2 : Math.min(Math.max(x, halfW), scene.width - halfW),
    halfH * 2 >= scene.height ? scene.height / 2 : Math.min(Math.max(y, halfH), scene.height - halfH),
  ];
}

/** A node's name as the lines it is drawn on. */
export function nodeLines(label: string, maxText = NODE_MAX_TEXT): string[] {
  return wrapBalanced(label, maxText, NODE_FONT, NODE_WEIGHT, 3);
}

const NODE_HEIGHT: Record<NodeKind, number> = {
  service: 48,
  external: 48,
  actor: 48,
  queue: 48,
  store: 58,
};
const NODE_EXTRA_WIDTH: Record<NodeKind, number> = {
  service: 0,
  external: 0,
  actor: 22,
  queue: 14,
  store: 0,
};

/** The box a node is drawn in. A long name wraps, and the box grows taller instead of wider.
 *  `maxText` and `minWidth` are for a view that needs its boxes narrower than the diagram's. */
export function nodeSize(
  label: string,
  kind: NodeKind,
  maxText = NODE_MAX_TEXT,
  minWidth = 104,
): { w: number; h: number; lines: string[] } {
  const lines = nodeLines(label, maxText);
  const text = Math.max(...lines.map((line) => textWidth(line, NODE_FONT, NODE_WEIGHT)));
  return {
    w: Math.ceil(Math.max(minWidth, text + 36 + NODE_EXTRA_WIDTH[kind])),
    h: NODE_HEIGHT[kind] + (lines.length - 1) * NODE_LINE,
    lines,
  };
}

/** A label as the lines it is drawn on: up to three, each cut short if one word is too long. */
export function labelLines(text: string): string[] {
  return wrapBalanced(text, LABEL_MAX_TEXT, LABEL_FONT, LABEL_WEIGHT, 3).map((line) =>
    truncate(line, LABEL_MAX_TEXT, LABEL_FONT, LABEL_WEIGHT),
  );
}

/** The box a label is drawn in. */
export function labelPillSize(text: string): { w: number; h: number; lines: string[] } {
  const lines = labelLines(text);
  const widest = Math.max(...lines.map((line) => textWidth(line, LABEL_FONT, LABEL_WEIGHT)));
  return {
    w: Math.min(widest, LABEL_MAX_TEXT) + LABEL_PAD_X * 2,
    h: LABEL_HEIGHT + (lines.length - 1) * LABEL_LINE,
    lines,
  };
}

export function labelPillWidth(text: string): number {
  return labelPillSize(text).w;
}
