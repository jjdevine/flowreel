import { describe, expect, it } from "vitest";
import { buildDiagram } from "../src/model.ts";
import { allPaths, decodePath, encodePath, linearize, stepCaptions } from "../src/paths.ts";
import { parse } from "../src/parser.ts";

const build = (source: string) => {
  const parsed = parse(source);
  expect(parsed.diagnostics).toEqual([]);
  return buildDiagram(parsed.ast);
};
const diagramOf = (source: string) => {
  const { diagram, diagnostics } = build(source);
  expect(diagnostics).toEqual([]);
  return diagram;
};

describe("model", () => {
  it("creates nodes that are only mentioned", () => {
    const d = diagramOf("api: API\napi -> orders\nflow F {\n  orders -> db\n}");
    expect(d.nodes.map((n) => [n.id, n.label])).toEqual([
      ["api", "API"],
      ["orders", "orders"],
      ["db", "db"],
    ]);
  });

  it("keeps one edge per pair of nodes and records arrow ends", () => {
    const d = diagramOf("a -> b\nb -> a\nc <-> d\ne -> f");
    expect(d.edges.map((e) => [e.a, e.b, e.toA, e.toB])).toEqual([
      ["a", "b", true, true],
      ["c", "d", true, true],
      ["e", "f", false, true],
    ]);
  });

  it("sends replies back along the same edge", () => {
    const d = diagramOf("a -> b\nflow F {\n  a -> b: ask\n  b -> a: answer\n}");
    const actions = linearize(d.flows[0]).steps.map((s) => s.actions[0]);
    expect(actions).toMatchObject([
      { edge: "e0", reverse: false },
      { edge: "e0", reverse: true },
    ]);
    expect(d.edges).toHaveLength(1);
  });

  it("adds a connection when a flow uses one that was not declared", () => {
    const d = diagramOf("flow F {\n  a -> b\n}");
    expect(d.edges).toMatchObject([{ a: "a", b: "b", toB: true, toA: false }]);
  });

  it("gives a self-message no edge", () => {
    const d = diagramOf("flow F {\n  a -> a: retry\n}");
    expect(d.edges).toEqual([]);
    expect(linearize(d.flows[0]).steps[0].actions[0]).toMatchObject({ edge: null });
  });

  it("maps kind aliases and rejects unknown kinds", () => {
    expect(diagramOf("a [db]\nb [topic]\nc [user]").nodes.map((n) => n.kind)).toEqual(["store", "queue", "actor"]);
    expect(build("a [blob]").diagnostics[0].message).toMatch(/Unknown node kind/);
  });

  it("reports duplicate names and groups used as endpoints", () => {
    expect(build("a: One\na: Two").diagnostics[0]).toMatchObject({ line: 2 });
    expect(build("group g {\n  a\n}\ng -> a").diagnostics[0].message).toMatch(/is a group/);
  });

  it("drops groups with nothing in them", () => {
    expect(diagramOf("group g {\n}\na").groups).toEqual([]);
  });
});

const BRANCHY = `
flow F {
  a -> b: start
  branch "Outer" {
    case "One" {
      b -> c: one
      branch "Inner" {
        case "X" {
          c -> a: x
        }
        case "Y" {
          c -> a: y
        }
      }
    }
    case "Two" {
      b -> a: two
    }
  }
  a -> a: done
}`;

describe("paths", () => {
  const flow = diagramOf(BRANCHY).flows[0];
  const labels = (choices = {}) =>
    linearize(flow, choices).steps.map((s) => (s.actions[0] as { label?: string }).label);

  it("takes the first case of each branch by default", () => {
    expect(labels()).toEqual(["start", "one", "x", "done"]);
  });

  it("follows the chosen cases", () => {
    expect(labels({ b0: 0, b1: 1 })).toEqual(["start", "one", "y", "done"]);
    expect(labels({ b0: 1 })).toEqual(["start", "two", "done"]);
  });

  it("lists only the branch points on the route taken", () => {
    expect(linearize(flow, { b0: 1 }).branches.map((b) => [b.id, b.chosen, b.atStep])).toEqual([["b0", 1, 1]]);
    expect(linearize(flow).branches.map((b) => [b.id, b.atStep, b.depth])).toEqual([
      ["b0", 1, 0],
      ["b1", 2, 1],
    ]);
  });

  it("enumerates every route", () => {
    expect(allPaths(flow).map((p) => p.names.join("/"))).toEqual(["One/X", "One/Y", "Two"]);
  });

  it("round-trips the compact path form", () => {
    for (const p of allPaths(flow)) {
      const encoded = encodePath(linearize(flow, p.choices));
      expect(linearize(flow, decodePath(flow, encoded)).steps).toEqual(linearize(flow, p.choices).steps);
    }
    expect(encodePath(linearize(flow, { b0: 0, b1: 1 }))).toBe("0.1");
  });

  it("ignores out-of-range choices", () => {
    expect(labels({ b0: 9 })).toEqual(["start", "two", "done"]);
  });

  it("describes steps in words", () => {
    const d = diagramOf("api: API\ndb: Orders DB\nflow F {\n  api -> db: insert\n  api --> db\n  api -x db: timeout\n  db = saved\n  note Done\n}");
    expect(linearize(d.flows[0]).steps.map((s) => stepCaptions(s, d)[0])).toEqual([
      "API → Orders DB: insert",
      "API ⇢ Orders DB",
      "API → Orders DB: timeout (fails)",
      "Orders DB is now saved",
      "Done",
    ]);
  });
});
