// Diagram model -> scene: absolute positions for every node, group and edge.
//
// The layout is computed once for the whole diagram, including every edge any
// flow will ever use. Nothing moves when a flow plays; steps only reveal and
// highlight what is already placed.
//
// Room is reserved only for a connection's permanent label, which is always on
// screen. A message label is shown for one step at a time, so it is drawn over
// the middle of its route's longest run instead. Reserving a slot for every
// message made each connection a column of its own and roughly doubled the
// area of a diagram.

import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import { longestRunMiddle, type Point } from "./geometry.ts";
import type { Diagram, FlowItem, NodeKind } from "./model.ts";
import {
  LABEL_HEIGHT,
  NODE_FONT,
  NODE_WEIGHT,
  labelPillWidth,
  type Scene,
  type SceneEdge,
  type SceneGroup,
  type SceneNode,
} from "./scene.ts";
import { textWidth } from "./text.ts";

export type { Scene, SceneEdge, SceneGroup, SceneNode };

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

/** Widest label that any flow (or the connection itself) puts on each edge. */
function widestLabels(diagram: Diagram): Map<string, number> {
  const slots = new Map<string, number>();
  const grow = (edge: string, text: string) => {
    slots.set(edge, Math.max(slots.get(edge) ?? 0, labelPillWidth(text)));
  };
  for (const e of diagram.edges) if (e.label) grow(e.id, e.label);
  const walk = (items: FlowItem[]) => {
    for (const item of items) {
      if (item.t === "branch") item.cases.forEach((c) => walk(c.items));
      else {
        for (const a of item.step.actions) {
          if (a.type === "message" && a.edge && a.label) grow(a.edge, a.label);
        }
      }
    }
  };
  diagram.flows.forEach((f) => walk(f.items));
  return slots;
}

const DIRECTION = { right: "RIGHT", down: "DOWN", left: "LEFT", up: "UP" } as const;

export async function layout(diagram: Diagram): Promise<Scene> {
  if (diagram.nodes.length === 0) return { width: 0, height: 0, nodes: [], groups: [], edges: [] };

  const widest = widestLabels(diagram);
  const elkNodes = new Map<string, ElkNode>();
  for (const n of diagram.nodes) {
    const width = Math.max(104, textWidth(n.label, NODE_FONT, NODE_WEIGHT) + 36 + NODE_EXTRA_WIDTH[n.kind]);
    elkNodes.set(n.id, { id: n.id, width: Math.ceil(width), height: NODE_HEIGHT[n.kind] });
  }
  // Spacing is read per container, so groups need the same settings as the root.
  const spacing = {
    "elk.edgeRouting": "ORTHOGONAL",
    "elk.spacing.nodeNode": "28",
    "elk.spacing.edgeNode": "16",
    "elk.spacing.edgeEdge": "12",
    "elk.spacing.edgeLabel": "4",
    "elk.spacing.labelNode": "12",
    // Wide enough between layers that a short message label has a run to sit on.
    "elk.layered.spacing.nodeNodeBetweenLayers": "60",
    "elk.layered.spacing.edgeNodeBetweenLayers": "14",
    "elk.layered.spacing.edgeEdgeBetweenLayers": "12",
    "elk.edgeLabels.inline": "true",
  };
  for (const g of diagram.groups) {
    elkNodes.set(g.id, {
      id: g.id,
      children: [],
      layoutOptions: { ...spacing, "elk.padding": "[top=42,left=22,bottom=24,right=22]" },
    });
  }

  const root: ElkNode = {
    id: "__root",
    children: [],
    layoutOptions: {
      ...spacing,
      "elk.algorithm": "layered",
      "elk.direction": DIRECTION[diagram.direction],
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.padding": "[top=30,left=30,bottom=30,right=30]",
      // Follow the order of the source, so edits move things predictably.
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.feedbackEdges": "true",
    },
  };
  // Attach in declaration order so the layout follows the order of the source.
  for (const g of diagram.groups) {
    const parent = g.parent ? elkNodes.get(g.parent) : root;
    (parent ?? root).children!.push(elkNodes.get(g.id)!);
  }
  for (const n of diagram.nodes) {
    const parent = n.group ? elkNodes.get(n.group) : root;
    (parent ?? root).children!.push(elkNodes.get(n.id)!);
  }

  root.edges = diagram.edges.map((e): ElkExtendedEdge => {
    // Only a permanent label gets a slot: see the note at the top of this file.
    const slot = e.label ? labelPillWidth(e.label) : undefined;
    return {
      id: e.id,
      sources: [e.a],
      targets: [e.b],
      labels: slot
        ? [
            {
              text: e.id,
              width: Math.ceil(slot),
              // Taller than the pill, so the edge keeps clear of its neighbours.
              height: LABEL_HEIGHT + 18,
              layoutOptions: { "elk.edgeLabels.inline": "true" },
            },
          ]
        : [],
    };
  });

  const elk = new ELK();
  const result = await elk.layout(root);

  const kindOf = new Map(diagram.nodes.map((n) => [n.id, n]));
  const groupOf = new Map(diagram.groups.map((g) => [g.id, g]));
  const origin = new Map<string, Point>([["__root", [0, 0]]]);
  const nodes: SceneNode[] = [];
  const groups: SceneGroup[] = [];
  const elkEdges: ElkExtendedEdge[] = [];

  const visit = (n: ElkNode, ox: number, oy: number) => {
    for (const child of n.children ?? []) {
      const x = ox + (child.x ?? 0);
      const y = oy + (child.y ?? 0);
      const box = { x, y, w: child.width ?? 0, h: child.height ?? 0 };
      const group = groupOf.get(child.id);
      const node = kindOf.get(child.id);
      if (group) {
        groups.push({ id: group.id, label: group.label, ...box });
        origin.set(child.id, [x, y]);
        visit(child, x, y);
      } else if (node) {
        nodes.push({ id: node.id, label: node.label, kind: node.kind, ...box });
      }
    }
    elkEdges.push(...((n.edges ?? []) as ElkExtendedEdge[]));
  };
  visit(result, 0, 0);

  const width = Math.ceil(result.width ?? 0);
  const height = Math.ceil(result.height ?? 0);
  /** Keep a label of the given width wholly inside the picture. */
  const inside = ([x, y]: Point, labelWidth: number): Point => {
    const halfW = labelWidth / 2 + 4;
    const halfH = LABEL_HEIGHT / 2 + 4;
    return [
      halfW * 2 >= width ? width / 2 : Math.min(Math.max(x, halfW), width - halfW),
      halfH * 2 >= height ? height / 2 : Math.min(Math.max(y, halfH), height - halfH),
    ];
  };

  const nodeBox = new Map(nodes.map((n) => [n.id, n]));
  const edges: SceneEdge[] = diagram.edges.map((e) => {
    const laid = elkEdges.find((x) => x.id === e.id);
    // Edge coordinates are relative to the group that contains both ends.
    const container = (laid as { container?: string } | undefined)?.container ?? "__root";
    const [ox, oy] = origin.get(container) ?? [0, 0];
    const points: Point[] = [];
    for (const section of laid?.sections ?? []) {
      points.push([section.startPoint.x + ox, section.startPoint.y + oy]);
      for (const bend of section.bendPoints ?? []) points.push([bend.x + ox, bend.y + oy]);
      points.push([section.endPoint.x + ox, section.endPoint.y + oy]);
    }
    if (points.length < 2) {
      // Should not happen, but a straight line beats a missing edge.
      const a = nodeBox.get(e.a)!;
      const b = nodeBox.get(e.b)!;
      points.length = 0;
      points.push([a.x + a.w / 2, a.y + a.h / 2], [b.x + b.w / 2, b.y + b.h / 2]);
    }
    const label = laid?.labels?.[0];
    const labelAt: Point =
      label && label.x !== undefined && label.y !== undefined
        ? [label.x + ox + (label.width ?? 0) / 2, label.y + oy + (label.height ?? 0) / 2]
        : inside(longestRunMiddle(points), widest.get(e.id) ?? 0);
    return { id: e.id, a: e.a, b: e.b, toA: e.toA, toB: e.toB, points, label: e.label, labelAt };
  });

  return {
    width,
    height,
    nodes,
    groups,
    edges,
  };
}
