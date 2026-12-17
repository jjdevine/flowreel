import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { standaloneHtml } from "../src/html.ts";
import { allPaths, animatedSvg, compile, isVisible, linearize, render, staticSvg } from "../src/index.ts";

const examples = join(import.meta.dirname, "../examples");
const load = async (name: string) => {
  const result = await compile(readFileSync(join(examples, name), "utf8"));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result;
};

describe("examples", () => {
  for (const file of readdirSync(examples).filter((f) => f.endsWith(".reel"))) {
    it(`${file} compiles and every path exports`, async () => {
      const { diagram, scene } = await load(file);
      expect(scene.nodes).toHaveLength(diagram.nodes.length);
      for (const edge of scene.edges) expect(edge.points.length).toBeGreaterThanOrEqual(2);
      for (const node of scene.nodes) {
        expect(node.x).toBeGreaterThanOrEqual(0);
        expect(node.x + node.w).toBeLessThanOrEqual(scene.width);
        expect(node.y + node.h).toBeLessThanOrEqual(scene.height);
      }
      for (const flow of diagram.flows) {
        for (const p of allPaths(flow)) {
          const path = linearize(flow, p.choices);
          expect(animatedSvg(scene, diagram, path)).toMatch(/^<svg[\s\S]*@keyframes[\s\S]*<\/svg>$/);
          expect(staticSvg(scene, diagram, path)).toMatch(/^<svg[\s\S]*fr-num[\s\S]*<\/svg>$/);
        }
      }
    });
  }
});

describe("render", () => {
  it("gives every track an element, and shows the right ones at rest", async () => {
    const { diagram, scene } = await load("checkout.reel");
    const path = linearize(diagram.flows[0]);
    const r = render(scene, diagram, path.steps, { uid: "t" });
    expect(r.timing).toHaveLength(path.steps.length);
    for (const track of r.tracks) expect(r.svg).toContain(`id="${track.id}"`);

    // Before the start nothing dynamic shows.
    expect(r.tracks.filter((t) => isVisible(t, { step: -1, p: 1 }))).toEqual([]);

    // Resting on step 1: its highlight shows, no token does, and step 0's edge has left a trail.
    const atRest = r.tracks.filter((t) => isVisible(t, { step: 1, p: 1 }));
    expect(atRest.some((t) => t.motion)).toBe(false);
    expect(atRest.filter((t) => t.dash && t.show.step === 1)).toHaveLength(1);
    expect(atRest.filter((t) => t.dash && t.show.step === 0)).toHaveLength(0);

    // Half-way through step 1 its token is on the move.
    const moving = r.tracks.filter((t) => isVisible(t, { step: 1, p: 0.5 }));
    expect(moving.filter((t) => t.motion)).toHaveLength(1);
  });

  it("keeps a state badge until the node's state changes again", async () => {
    const result = await compile("flow F {\n  db = pending\n  a -> db\n  db = paid\n  a -> db\n}");
    if (!result.ok) throw new Error("did not compile");
    const steps = linearize(result.diagram.flows[0]).steps;
    const r = render(result.scene, result.diagram, steps, { uid: "t" });
    const badges = r.tracks.filter((t) => r.svg.includes(`id="${t.id}" class="fr-t fr-badge"`));
    expect(badges.map((b) => [b.show.step, b.hide?.step ?? null])).toEqual([
      [0, 2],
      [2, null],
    ]);
  });

  it("lays the diagram out the same whichever path is drawn", async () => {
    const { diagram, scene } = await load("checkout.reel");
    const flow = diagram.flows[0];
    const nodeMarkup = (svg: string) => svg.match(/<g class="fr-nodes">.*?<\/g><g>/)![0];
    const [a, b] = allPaths(flow).map((p) => render(scene, diagram, linearize(flow, p.choices).steps, { uid: "t" }).svg);
    expect(nodeMarkup(a)).toBe(nodeMarkup(b));
  });

  it("escapes text from the source", async () => {
    const result = await compile('a: "<script>alert(1)</script>"\nflow "F" {\n  a -> b: <b>&\n}');
    if (!result.ok) throw new Error("did not compile");
    const path = linearize(result.diagram.flows[0]);
    const svg = animatedSvg(result.scene, result.diagram, path);
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;b&gt;&amp;");
    const html = standaloneHtml(result, "/* player */");
    expect(html).not.toContain("<script>alert");
  });

  it("reports problems instead of throwing", async () => {
    const result = await compile("a => b");
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0].line).toBe(1);
  });
});
