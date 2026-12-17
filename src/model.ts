// Syntax tree -> diagram model.
//
// Resolves names, creates nodes that were only ever mentioned, merges
// connections into one edge per pair of nodes, and turns each flow into a tree
// of steps and branch points. The result is plain JSON so it can be embedded in
// an exported page and replayed without the compiler.

import type { ArrowKind, Ast, Diagnostic, Direction, FlowStmt, MessageStmt, StateStmt } from "./parser.ts";

export type NodeKind = "service" | "store" | "queue" | "actor" | "external";

export interface NodeDef {
  id: string;
  label: string;
  kind: NodeKind;
  group?: string;
}

export interface GroupDef {
  id: string;
  label: string;
  parent?: string;
}

export interface EdgeDef {
  id: string;
  a: string;
  b: string;
  /** Arrowhead at the `b` end / the `a` end. */
  toB: boolean;
  toA: boolean;
  label?: string;
}

export type Action =
  | {
      type: "message";
      from: string;
      to: string;
      label?: string;
      arrow: ArrowKind;
      /** Edge the message travels along; null for a message from a node to itself. */
      edge: string | null;
      /** True when the message travels from the edge's `b` end to its `a` end. */
      reverse: boolean;
    }
  | { type: "state"; node: string; text: string };

export interface StepDef {
  actions: Action[];
  /** Text of a `note` step (a step with no actions). */
  note?: string;
  narration?: string;
  line: number;
}

export type FlowItem =
  | { t: "step"; step: StepDef }
  | { t: "branch"; id: string; title?: string; cases: { name: string; items: FlowItem[] }[] };

export interface FlowDef {
  name: string;
  items: FlowItem[];
}

export interface Diagram {
  title?: string;
  direction: Direction;
  nodes: NodeDef[];
  groups: GroupDef[];
  edges: EdgeDef[];
  flows: FlowDef[];
}

const KIND_ALIASES: Record<string, NodeKind> = {
  service: "service",
  store: "store",
  db: "store",
  database: "store",
  cache: "store",
  queue: "queue",
  topic: "queue",
  stream: "queue",
  actor: "actor",
  user: "actor",
  person: "actor",
  client: "actor",
  external: "external",
};

export function buildDiagram(ast: Ast): { diagram: Diagram; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const error = (message: string, line: number) => diagnostics.push({ message, line });

  const groups: GroupDef[] = [];
  const groupLines = new Map<string, number>();
  for (const g of ast.groups) {
    if (groupLines.has(g.id)) {
      error(`Group \`${g.id}\` is already defined on line ${groupLines.get(g.id)}`, g.line);
      continue;
    }
    groupLines.set(g.id, g.line);
    groups.push({ id: g.id, label: g.label, parent: g.parent });
  }

  const nodes: NodeDef[] = [];
  const nodeById = new Map<string, NodeDef>();
  const nodeLines = new Map<string, number>();
  for (const n of ast.nodes) {
    if (nodeLines.has(n.id)) {
      error(`Node \`${n.id}\` is already defined on line ${nodeLines.get(n.id)}`, n.line);
      continue;
    }
    if (groupLines.has(n.id)) {
      error(`\`${n.id}\` is already the name of a group. Give the node a different name`, n.line);
      continue;
    }
    let kind: NodeKind = "service";
    if (n.kind !== undefined) {
      const resolved = KIND_ALIASES[n.kind];
      if (resolved) kind = resolved;
      else {
        error(
          `Unknown node kind \`[${n.kind}]\`. Use service, store, queue, actor or external`,
          n.line,
        );
      }
    }
    nodeLines.set(n.id, n.line);
    const def: NodeDef = { id: n.id, label: n.label, kind, group: n.group };
    nodes.push(def);
    nodeById.set(n.id, def);
  }

  /** Look a node up, creating it if it was only ever mentioned. */
  const resolve = (id: string, line: number): boolean => {
    if (nodeById.has(id)) return true;
    if (groupLines.has(id)) {
      error(`\`${id}\` is a group. Connections and messages go between nodes`, line);
      return false;
    }
    const def: NodeDef = { id, label: id, kind: "service" };
    nodes.push(def);
    nodeById.set(id, def);
    return true;
  };

  const edges: EdgeDef[] = [];
  const edgeByPair = new Map<string, EdgeDef>();
  const findEdge = (x: string, y: string) => edgeByPair.get(`${x}\n${y}`) ?? edgeByPair.get(`${y}\n${x}`);
  const addEdge = (from: string, to: string): EdgeDef => {
    const edge: EdgeDef = { id: `e${edges.length}`, a: from, b: to, toB: false, toA: false };
    edges.push(edge);
    edgeByPair.set(`${from}\n${to}`, edge);
    return edge;
  };

  for (const e of ast.edges) {
    const okFrom = resolve(e.from, e.line);
    const okTo = resolve(e.to, e.line);
    if (!okFrom || !okTo) continue;
    if (e.from === e.to) {
      error(`A connection needs two different nodes, but both ends are \`${e.from}\``, e.line);
      continue;
    }
    const edge = findEdge(e.from, e.to) ?? addEdge(e.from, e.to);
    if (e.both) edge.toA = edge.toB = true;
    else if (edge.a === e.from) edge.toB = true;
    else edge.toA = true;
    if (e.label) edge.label = e.label;
  }

  const toAction = (s: MessageStmt | StateStmt): Action | null => {
    if (s.type === "state") {
      if (!resolve(s.node, s.line)) return null;
      return { type: "state", node: s.node, text: s.text };
    }
    const okFrom = resolve(s.from, s.line);
    const okTo = resolve(s.to, s.line);
    if (!okFrom || !okTo) return null;
    if (s.from === s.to) {
      return { type: "message", from: s.from, to: s.to, label: s.label, arrow: s.arrow, edge: null, reverse: false };
    }
    let edge = findEdge(s.from, s.to);
    if (!edge) {
      // A message between unconnected nodes implies the connection.
      edge = addEdge(s.from, s.to);
      edge.toB = true;
    }
    return {
      type: "message",
      from: s.from,
      to: s.to,
      label: s.label,
      arrow: s.arrow,
      edge: edge.id,
      reverse: edge.a !== s.from,
    };
  };

  const flows: FlowDef[] = ast.flows.map((flow) => {
    let branchCount = 0;
    const convert = (body: FlowStmt[]): FlowItem[] => {
      const items: FlowItem[] = [];
      for (const s of body) {
        if (s.type === "branch") {
          const id = `b${branchCount++}`;
          items.push({
            t: "branch",
            id,
            title: s.title,
            cases: s.cases.map((c) => ({ name: c.name, items: convert(c.body) })),
          });
        } else if (s.type === "note") {
          items.push({ t: "step", step: { actions: [], note: s.text, narration: s.narration, line: s.line } });
        } else if (s.type === "par") {
          const actions = s.items.map(toAction).filter((a): a is Action => a !== null);
          if (s.items.length === 0) error("This `par` block is empty", s.line);
          if (actions.length > 0) {
            items.push({ t: "step", step: { actions, narration: s.narration, line: s.line } });
          }
        } else {
          const action = toAction(s);
          if (action) {
            items.push({ t: "step", step: { actions: [action], narration: s.narration, line: s.line } });
          }
        }
      }
      return items;
    };
    return { name: flow.name, items: convert(flow.body) };
  });

  // A group that ends up with nothing inside it would be laid out as a stray box.
  const used = new Set<string>();
  for (const n of nodes) {
    let g = n.group;
    while (g && !used.has(g)) {
      used.add(g);
      g = groups.find((x) => x.id === g)?.parent;
    }
  }

  diagnostics.sort((a, b) => a.line - b.line);
  return {
    diagram: {
      title: ast.title,
      direction: ast.direction ?? "right",
      nodes,
      groups: groups.filter((g) => used.has(g.id)),
      edges,
      flows,
    },
    diagnostics,
  };
}
