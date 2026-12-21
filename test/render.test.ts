import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { standaloneHtml } from "../src/html.ts";
import { allPaths, animatedSvg, compile, isVisible, linearize, render, renderSequence, sequenceSvg, staticSvg } from "../src/index.ts";
import { textWidth, wrapBalanced } from "../src/text.ts";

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
          expect(sequenceSvg(diagram, path, { flow })).toMatch(/^<svg[\s\S]*fr-seq-head[\s\S]*<\/svg>$/);
          expect(sequenceSvg(diagram, path, { flow, animated: true })).toMatch(/^<svg[\s\S]*@keyframes[\s\S]*<\/svg>$/);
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

const compiled = async (source: string) => {
  const result = await compile(source);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result;
};

describe("wrapping", () => {
  it("balances the lines and leaves short text alone", () => {
    expect(wrapBalanced("Order Service", 170, 14, 600)).toEqual(["Order Service"]);
    const lines = wrapBalanced("The service that keeps every record", 170, 14, 600);
    expect(lines).toHaveLength(2);
    const widths = lines.map((l) => textWidth(l, 14, 600));
    expect(Math.max(...widths)).toBeLessThanOrEqual(170);
    // Balanced: no line is a word left over.
    expect(Math.min(...widths)).toBeGreaterThan(Math.max(...widths) / 2);
  });

  it("keeps a word that is too long whole, and cuts short only past the last line", () => {
    expect(wrapBalanced("Supercalifragilisticexpialidocious provider", 100, 14, 600)).toEqual([
      "Supercalifragilisticexpialidocious",
      "provider",
    ]);
    const lines = wrapBalanced("one two three four five six seven eight nine ten eleven twelve", 60, 14, 400, 3);
    expect(lines).toHaveLength(3);
    expect(lines[2].endsWith("…")).toBe(true);
  });

  it("makes a node with a long name taller, not wider", async () => {
    const { scene, diagram } = await compiled("a: A\nb: The service that keeps every record of everything\na -> b");
    const [a, b] = scene.nodes;
    expect(b.h).toBeGreaterThan(a.h);
    expect(b.w).toBeLessThan(230);
    const svg = render(scene, diagram, [], { uid: "t" }).svg;
    expect(svg.match(/<tspan/g)!.length).toBeGreaterThanOrEqual(2);
  });

  it("writes a long message label in full, on more than one line", async () => {
    const label = "asks to save the new record with all of its attachments";
    const { scene, diagram } = await compiled(`flow F {\n  a -> b: ${label}\n}`);
    const svg = render(scene, diagram, linearize(diagram.flows[0]).steps, { uid: "t" }).svg;
    expect(svg).not.toContain("…");
    const spans = [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]);
    expect(spans.join(" ")).toBe(label);
  });

  it("writes each step's text and explanation in full in the still", async () => {
    const said = "An explanation long enough that it has to be wrapped over more than one line of the legend under the picture.";
    const { scene, diagram } = await compiled(`flow F {\n  a -> b: go\n    "${said}"\n}`);
    const svg = staticSvg(scene, diagram, linearize(diagram.flows[0]));
    const notes = [...svg.matchAll(/class="fr-legend-note"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(notes.length).toBeGreaterThan(1);
    expect(notes.join(" ")).toBe(said);
  });
});

describe("sequence view", () => {
  const SOURCE = `flow F {
  user -> api: ask
  branch "Result" {
    case "Fine" {
      api -> db: read
      db = busy
      api -> user: answer
    }
    case "Broken" {
      api -x cache: look up
      api -> api: give up
      note Nothing more happens
    }
  }
}`;

  it("gives every node of the flow a column, in the order they first appear", async () => {
    const { diagram } = await compiled(SOURCE);
    const flow = diagram.flows[0];
    const svg = renderSequence(diagram, linearize(flow).steps, { uid: "t", flow }).svg;
    const heads = [...svg.matchAll(/data-node="([^"]+)"/g)].map((m) => m[1]);
    expect(heads).toEqual(["user", "api", "db", "cache"]);
  });

  it("keeps the columns where they are whichever case is drawn", async () => {
    const { diagram } = await compiled(SOURCE);
    const flow = diagram.flows[0];
    const heads = (svg: string) => svg.match(/<g class="fr-seq-head">.*?<\/g><\/g>/)![0];
    const [a, b] = allPaths(flow).map((p) => renderSequence(diagram, linearize(flow, p.choices).steps, { uid: "t", flow }));
    expect(heads(a.svg)).toBe(heads(b.svg));
    expect(a.width).toBe(b.width);
  });

  it("plays like the diagram does: a track per moving thing, and a place to look for every step", async () => {
    const { diagram } = await compiled(SOURCE);
    const flow = diagram.flows[0];
    const steps = linearize(flow, { b0: 1 }).steps;
    const r = renderSequence(diagram, steps, { uid: "t", flow });
    expect(r.timing).toHaveLength(steps.length);
    expect(r.focus).toHaveLength(steps.length);
    for (const track of r.tracks) expect(r.svg).toContain(`id="${track.id}"`);
    expect(r.tracks.filter((t) => isVisible(t, { step: -1, p: 1 }))).toEqual([]);
    // Half-way through the first step its message is on the move; the note moves nothing.
    expect(r.tracks.filter((t) => t.motion && isVisible(t, { step: 0, p: 0.5 }))).toHaveLength(1);
    expect(r.tracks.filter((t) => t.motion && t.show.step === 3)).toHaveLength(0);
    // Each step's place is inside the picture and below the one before.
    r.focus!.forEach((box, i) => {
      expect(box[3]).toBeLessThanOrEqual(r.height);
      if (i) expect(box[1]).toBeGreaterThanOrEqual(r.focus![i - 1][3]);
    });
  });

  it("shows the whole path as a still, with headings for cases and explanations when asked", async () => {
    const { diagram } = await compiled('flow F {\n  a -> b: go\n    "Why it goes."\n  branch "Then" {\n    case "Back" {\n      b -> a: <done>\n    }\n  }\n}');
    const flow = diagram.flows[0];
    const svg = sequenceSvg(diagram, linearize(flow), { flow });
    expect(svg).toContain("THEN: BACK");
    expect(svg).toContain("Why it goes.");
    expect(svg).toContain("&lt;done&gt;");
    expect(renderSequence(diagram, linearize(flow).steps, { uid: "t", flow }).svg).not.toContain("Why it goes.");
  });
});
