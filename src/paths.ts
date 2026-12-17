// A flow is a tree: steps, and branch points whose cases hold more steps.
// Choosing one case at every branch point gives a single straight path, which
// is what the player and the exporters animate.

import type { Action, Diagram, FlowDef, FlowItem, StepDef } from "./model.ts";

/** Chosen case index per branch id. Branches without an entry use case 0. */
export type Choices = Record<string, number>;

export interface Step extends StepDef {
  index: number;
  /** The cases this step sits inside, outermost first. */
  within: { branch: string; caseName: string }[];
}

export interface BranchPoint {
  id: string;
  title?: string;
  cases: string[];
  chosen: number;
  /** Index of the first step after the branch point on this path. */
  atStep: number;
  depth: number;
}

export interface Path {
  steps: Step[];
  /** Branch points met along this path, in order. */
  branches: BranchPoint[];
}

export function linearize(flow: FlowDef, choices: Choices = {}): Path {
  const steps: Step[] = [];
  const branches: BranchPoint[] = [];
  const walk = (items: FlowItem[], within: Step["within"]) => {
    for (const item of items) {
      if (item.t === "step") {
        steps.push({ ...item.step, index: steps.length, within });
        continue;
      }
      if (item.cases.length === 0) continue;
      const chosen = Math.min(Math.max(choices[item.id] ?? 0, 0), item.cases.length - 1);
      branches.push({
        id: item.id,
        title: item.title,
        cases: item.cases.map((c) => c.name),
        chosen,
        atStep: steps.length,
        depth: within.length,
      });
      const picked = item.cases[chosen];
      walk(picked.items, [...within, { branch: item.id, caseName: picked.name }]);
    }
  };
  walk(flow.items, []);
  return { steps, branches };
}

/** Every distinct route through the flow, as the choices that select it. */
export function allPaths(flow: FlowDef): { choices: Choices; names: string[] }[] {
  const expand = (items: FlowItem[], start: { choices: Choices; names: string[] }[]) => {
    let acc = start;
    for (const item of items) {
      if (item.t !== "branch" || item.cases.length === 0) continue;
      const next: typeof acc = [];
      for (const partial of acc) {
        item.cases.forEach((c, i) => {
          const seed = [{ choices: { ...partial.choices, [item.id]: i }, names: [...partial.names, c.name] }];
          next.push(...expand(c.items, seed));
        });
      }
      acc = next;
    }
    return acc;
  };
  return expand(flow.items, [{ choices: {}, names: [] }]);
}

/** Compact form of the choices along a path, e.g. "1.0", for URLs and the CLI. */
export function encodePath(path: Path): string {
  return path.branches.map((b) => b.chosen).join(".");
}

/** Inverse of encodePath: read case indices in the order branch points are met. */
export function decodePath(flow: FlowDef, encoded: string): Choices {
  const wanted = encoded
    .split(".")
    .filter((s) => s !== "")
    .map((s) => parseInt(s, 10) || 0);
  const choices: Choices = {};
  for (let i = 0; i < wanted.length; i++) {
    const branch = linearize(flow, choices).branches[i];
    if (!branch) break;
    choices[branch.id] = wanted[i];
  }
  return choices;
}

const ARROW_GLYPH = { sync: "→", async: "⇢", fail: "→" } as const;

export function actionCaption(action: Action, label: (id: string) => string): string {
  if (action.type === "state") return `${label(action.node)} is now ${action.text || "cleared"}`;
  const text = action.label ? `: ${action.label}` : "";
  if (action.from === action.to) return `${label(action.from)}${text || ": works internally"}`;
  const suffix = action.arrow === "fail" ? " (fails)" : "";
  return `${label(action.from)} ${ARROW_GLYPH[action.arrow]} ${label(action.to)}${text}${suffix}`;
}

/** One human-readable line per action in the step (or the note text). */
export function stepCaptions(step: StepDef, diagram: Pick<Diagram, "nodes">): string[] {
  if (step.actions.length === 0) return [step.note ?? ""];
  const label = (id: string) => diagram.nodes.find((n) => n.id === id)?.label ?? id;
  return step.actions.map((a) => actionCaption(a, label));
}
