import { describe, expect, it } from "vitest";
import { parse } from "../src/parser.ts";

const ok = (source: string) => {
  const { ast, diagnostics } = parse(source);
  expect(diagnostics).toEqual([]);
  return ast;
};

describe("parser: structure", () => {
  it("reads nodes, kinds, title and direction", () => {
    const ast = ok(`
      title Checkout
      direction down
      api: API Gateway
      db: Orders DB [store]
      worker
    `);
    expect(ast.title).toBe("Checkout");
    expect(ast.direction).toBe("down");
    expect(ast.nodes.map((n) => [n.id, n.label, n.kind])).toEqual([
      ["api", "API Gateway", undefined],
      ["db", "Orders DB", "store"],
      ["worker", "worker", undefined],
    ]);
  });

  it("puts nodes in the group they are declared in", () => {
    const ast = ok(`
      group backend: Order platform {
        orders: Order Service
        group data {
          db
        }
      }
      api
    `);
    expect(ast.groups).toMatchObject([
      { id: "backend", label: "Order platform", parent: undefined },
      { id: "data", label: "data", parent: "backend" },
    ]);
    expect(ast.nodes.map((n) => n.group)).toEqual(["backend", "data", undefined]);
  });

  it("reads connections, chains and two-way arrows", () => {
    const ast = ok(`
      a -> b -> c: HTTPS
      c <-> d
    `);
    expect(ast.edges.map((e) => [e.from, e.to, e.label, e.both])).toEqual([
      ["a", "b", "HTTPS", false],
      ["b", "c", "HTTPS", false],
      ["c", "d", undefined, true],
    ]);
  });

  it("allows hyphenated names and arrows without spaces", () => {
    const ast = ok("order-service->payment-api");
    expect(ast.edges[0]).toMatchObject({ from: "order-service", to: "payment-api" });
  });

  it("ignores comments but keeps # inside labels and quotes", () => {
    const ast = ok(`
      # a comment
      a -> b: issue#42   # trailing
      c: "Tier # one"
    `);
    expect(ast.edges[0].label).toBe("issue#42");
    expect(ast.nodes[0].label).toBe("Tier # one");
  });

  it("lets keywords be used as node names", () => {
    const ast = ok(`
      flow: Flow Service
      note -> flow
    `);
    expect(ast.nodes[0].id).toBe("flow");
    expect(ast.edges[0]).toMatchObject({ from: "note", to: "flow" });
  });
});

describe("parser: flows", () => {
  it("reads messages with each arrow kind", () => {
    const ast = ok(`
      flow "Arrows" {
        a -> b: call
        a --> b: event
        a -x b: timeout
        a -> a: think
      }
    `);
    expect(ast.flows[0].name).toBe("Arrows");
    expect(ast.flows[0].body.map((s) => s.type === "message" && s.arrow)).toEqual(["sync", "async", "fail", "sync"]);
  });

  it("reads state, notes and narration", () => {
    const ast = ok(`
      flow F {
        "Sets the scene."
        a -> b: call
          "Explains the call."
          "In two lines."
        db = pending
        note Waits 30 seconds
      }
    `);
    const body = ast.flows[0].body;
    expect(body[0]).toMatchObject({ type: "note", text: "Sets the scene." });
    expect(body[1]).toMatchObject({ type: "message", narration: "Explains the call. In two lines." });
    expect(body[2]).toMatchObject({ type: "state", node: "db", text: "pending" });
    expect(body[3]).toMatchObject({ type: "note", text: "Waits 30 seconds" });
  });

  it("reads par blocks and nested branches", () => {
    const ast = ok(`
      flow F {
        par {
          a -> b
          a --> c
        }
        branch "Outcome" {
          case "Yes" {
            b -> a: ok
            branch {
              case Inner {
                a -> c
              }
            }
          }
          case "No" {
            b -x a
          }
        }
      }
    `);
    const [par, branch] = ast.flows[0].body;
    expect(par.type === "par" && par.items.length).toBe(2);
    if (branch.type !== "branch") throw new Error("expected a branch");
    expect(branch.title).toBe("Outcome");
    expect(branch.cases.map((c) => c.name)).toEqual(["Yes", "No"]);
    expect(branch.cases[0].body[1]).toMatchObject({ type: "branch", cases: [{ name: "Inner" }] });
  });

  it("expands a chain into one message per hop", () => {
    const ast = ok(`
      flow F {
        a -> b -> c: forward
      }
    `);
    expect(ast.flows[0].body).toMatchObject([
      { from: "a", to: "b", label: "forward" },
      { from: "b", to: "c", label: "forward" },
    ]);
  });
});

describe("parser: problems", () => {
  const problems = (source: string) => parse(source).diagnostics.map((d) => `${d.line}: ${d.message}`);

  it("reports the line of something that is not a statement", () => {
    expect(problems("a -> b\na => b\n")).toMatchObject([expect.stringMatching(/^2: Not a statement/)]);
  });

  it("reports an unclosed block at the line that opened it", () => {
    expect(problems('a\nflow "F" {\n  a -> b\n')).toMatchObject([expect.stringMatching(/^2: This flow block is never closed/)]);
  });

  it("reports a stray closing brace", () => {
    expect(problems("a\n}\n")).toMatchObject([expect.stringMatching(/^2: Unexpected `}`/)]);
  });

  it("explains message arrows used outside a flow", () => {
    expect(problems("a --> b")).toMatchObject([expect.stringMatching(/only works inside a flow/)]);
  });

  it("explains a case outside a branch and an empty branch", () => {
    const found = problems('flow F {\n  case "x" {\n  }\n  branch {\n  }\n}\n');
    expect(found[0]).toMatch(/^2: `case` only works directly inside/);
    expect(found[1]).toMatch(/^4: A branch needs at least one/);
  });

  it("keeps going after a problem so every one is reported", () => {
    expect(problems("a => b\nc => d\ne -> f")).toHaveLength(2);
  });
});
