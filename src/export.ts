// Exports that need no JavaScript to view.
//
// animatedSvg: one path through a flow as a self-playing, looping SVG driven by
//   CSS keyframes. It plays when used as an <img>, so it works in READMEs.
// staticSvg: the same path as a still image with numbered steps and a legend,
//   for print, PDFs and anywhere animation is unwelcome.
// sequenceSvg: the same path as a sequence diagram, still or self-playing.

import { easeInOut, easeInOutInverse, pointAt, polylineLength, round, vertexFractions } from "./geometry.ts";
import type { Scene } from "./scene.ts";
import type { Diagram, FlowDef } from "./model.ts";
import { stepCaptions, type Path } from "./paths.ts";
import { edgeLabel, frameWidth, render, type Pos, type Rendered } from "./render.ts";
import { labelPillSize } from "./scene.ts";
import { renderSequence } from "./sequence.ts";
import { escapeXml, truncate, wrap } from "./text.ts";
import type { ThemeChoice } from "./theme.ts";

export interface ExportOptions {
  theme?: ThemeChoice;
  /** Shown above the diagram. Defaults to the diagram's title. */
  title?: string;
  /** Second line of the header, e.g. the flow and the chosen cases. */
  subtitle?: string;
  /** Playback speed multiplier for the animated export. */
  speed?: number;
  uid?: string;
}

const INTRO = 700;
const FADE = 160;
const OUTRO_REST = 1600;
const OUTRO_FADE = 350;
const OUTRO_BLANK = 250;

export function animatedSvg(scene: Scene, diagram: Diagram, path: Path, options: ExportOptions = {}): string {
  const uid = options.uid ?? "fr";
  const base = {
    uid,
    theme: options.theme ?? "auto",
    header: { title: options.title ?? diagram.title, subtitle: options.subtitle },
    captions: true,
  } as const;
  const first = render(scene, diagram, path.steps, base);
  return render(scene, diagram, path.steps, { ...base, css: keyframesCss(first, uid, options.speed ?? 1) }).svg;
}

export interface SequenceExportOptions extends ExportOptions {
  /** The flow the path runs through: keeps the columns the same for every case of it. */
  flow?: FlowDef;
  /** Play it, as animatedSvg does. Default: a still, with each step's explanation under it. */
  animated?: boolean;
}

export function sequenceSvg(diagram: Diagram, path: Path, options: SequenceExportOptions = {}): string {
  const base = {
    uid: options.uid ?? "fr",
    theme: options.theme ?? "auto",
    header: { title: options.title ?? diagram.title, subtitle: options.subtitle },
    flow: options.flow,
    narration: !options.animated,
  } as const;
  const first = renderSequence(diagram, path.steps, base);
  if (!options.animated) return first.svg;
  return renderSequence(diagram, path.steps, { ...base, css: keyframesCss(first, base.uid, options.speed ?? 1) }).svg;
}

function keyframesCss(rendered: Rendered, uid: string, speed: number): string {
  const { tracks, timing } = rendered;
  const starts: number[] = [];
  let clock = INTRO;
  for (const t of timing) {
    starts.push(clock);
    clock += (t.travel + t.hold) / speed;
  }
  const end = clock + OUTRO_REST;
  const total = end + OUTRO_FADE + OUTRO_BLANK;
  const timeOf = (pos: Pos): number => {
    if (pos.step < 0) return 0;
    if (pos.step >= timing.length) return clock;
    return starts[pos.step] + (pos.p * timing[pos.step].travel) / speed;
  };

  const frames = (name: string, property: string, stops: [number, string][]): string => {
    const byPercent = new Map<string, string>();
    for (const [time, value] of stops) {
      const percent = (Math.min(Math.max(time, 0), total) / total) * 100;
      byPercent.set(`${Number(percent.toFixed(3))}%`, value);
    }
    let css = `@keyframes ${name}{`;
    for (const [percent, value] of byPercent) css += `${percent}{${property}:${value}}`;
    return css + "}";
  };

  let css = "";
  tracks.forEach((track, n) => {
    const ts = timeOf(track.show);
    // Fade out before the hand-over, so the next step's text never overlaps this one's.
    const fadeOut = track.hide ? FADE : OUTRO_FADE;
    const gone = track.hide ? timeOf(track.hide) : end + OUTRO_FADE;
    const leaving = Math.max(gone - fadeOut, ts + FADE);
    const names = [`${uid}o${n}`];
    css += frames(names[0], "opacity", [
      [0, "0"],
      [ts, "0"],
      [ts + FADE, "1"],
      [leaving, "1"],
      [leaving + fadeOut, "0"],
      [total, "0"],
    ]);

    if (track.motion || track.dash) {
      const travel = timing[track.show.step].travel / speed;
      // Sample the eased motion, and hit every corner of the route exactly.
      const fractions = new Set<number>();
      for (let k = 0; k <= 10; k++) fractions.add(k / 10);
      if (track.motion) for (const f of vertexFractions(track.motion)) fractions.add(easeInOutInverse(f));
      const samples = [...fractions].sort((a, b) => a - b);

      if (track.motion) {
        const points = track.motion;
        const at = (p: number) => {
          const [x, y] = pointAt(points, p);
          return `translate(${round(x)}px,${round(y)}px)`;
        };
        const stops: [number, string][] = [[0, at(0)]];
        for (const u of samples) stops.push([ts + u * travel, at(easeInOut(u))]);
        stops.push([total, at(1)]);
        names.push(`${uid}m${n}`);
        css += frames(names[names.length - 1], "transform", stops);
      }
      if (track.dash) {
        const [from, to] = track.dash;
        const at = (p: number) => String(round(from + (to - from) * p));
        const stops: [number, string][] = [[0, at(0)]];
        for (const u of samples) stops.push([ts + u * travel, at(easeInOut(u))]);
        stops.push([total, at(1)]);
        names.push(`${uid}d${n}`);
        css += frames(names[names.length - 1], "stroke-dashoffset", stops);
      }
    }
    const duration = `${Math.round(total)}ms linear infinite`;
    css += `#${track.id}{animation:${names.map((name) => `${name} ${duration}`).join(",")}}`;
  });
  // Without motion, show the plain diagram rather than a frozen mid-step frame.
  css += `@media (prefers-reduced-motion:reduce){#${uid} .fr-t{animation:none}}`;
  return css;
}

const STATIC_CSS =
  ".fr-used{fill:none;stroke:var(--fr-accent);stroke-width:1.75}" +
  ".fr-num circle{fill:var(--fr-accent);stroke:var(--fr-bg);stroke-width:2}" +
  ".fr-num.fr-fail circle{fill:var(--fr-danger)}" +
  ".fr-num text{font-size:10.5px;font-weight:700;fill:var(--fr-on-accent);text-anchor:middle}" +
  ".fr-legend{font-size:13px;fill:var(--fr-ink)}" +
  ".fr-legend-note{font-size:12px;fill:var(--fr-muted)}" +
  ".fr-legend-case{font-size:11px;font-weight:600;letter-spacing:.07em;text-transform:uppercase;fill:var(--fr-muted)}";

const LEGEND_ROW = 24;
const LEGEND_LINE = 17;
const NARRATION_LINE = 16;

function numberBadge(x: number, y: number, n: number, fail = false): string {
  return (
    `<g class="fr-num${fail ? " fr-fail" : ""}" transform="translate(${round(x)} ${round(y)})">` +
    `<circle r="9.5"/><text dominant-baseline="central">${n}</text></g>`
  );
}

export function staticSvg(scene: Scene, diagram: Diagram, path: Path, options: ExportOptions = {}): string {
  const nodeById = new Map(scene.nodes.map((n) => [n.id, n]));
  const edgeById = new Map(scene.edges.map((e) => [e.id, e]));

  // Gather what to number: messages per edge, and marks that sit on a node.
  const onEdge = new Map<string, { n: number; fail: boolean }[]>();
  const onNode = new Map<string, { n: number; fail: boolean; where: "state" | "self" }[]>();
  path.steps.forEach((step, i) => {
    for (const a of step.actions) {
      if (a.type === "message" && a.edge) {
        const list = onEdge.get(a.edge) ?? [];
        if (!list.some((x) => x.n === i + 1)) list.push({ n: i + 1, fail: a.arrow === "fail" });
        onEdge.set(a.edge, list);
      } else {
        const id = a.type === "state" ? a.node : a.from;
        const list = onNode.get(id) ?? [];
        list.push({
          n: i + 1,
          fail: a.type === "message" && a.arrow === "fail",
          where: a.type === "state" ? "state" : "self",
        });
        onNode.set(id, list);
      }
    }
  });

  let overlay = "";
  let badges = "";
  for (const [edgeId, list] of onEdge) {
    const edge = edgeById.get(edgeId);
    if (!edge) continue;
    overlay += `<path class="fr-used" d="${edge.points.map((p, k) => `${k ? "L" : "M"}${round(p[0])} ${round(p[1])}`).join(" ")}"/>`;
    if (edge.label) {
      // The connection's own label is in the middle of the line: draw it again over the
      // coloured line, and put the numbers in a row above it.
      overlay += edgeLabel(edge);
      const [lx, ly] = edge.labelAt;
      const above = ly - labelPillSize(edge.label).h / 2 - 10;
      list.forEach((item, k) => {
        badges += numberBadge(lx + (k - (list.length - 1) / 2) * 21, above, item.n, item.fail);
      });
      continue;
    }
    const length = Math.max(polylineLength(edge.points), 1);
    const gap = Math.min(22, (length * 0.8) / list.length);
    list.forEach((item, k) => {
      const t = 0.5 + ((k - (list.length - 1) / 2) * gap) / length;
      const [x, y] = pointAt(edge.points, Math.min(0.94, Math.max(0.06, t)));
      badges += numberBadge(x, y, item.n, item.fail);
    });
  }
  for (const [nodeId, list] of onNode) {
    const node = nodeById.get(nodeId);
    if (!node) continue;
    const states = list.filter((x) => x.where === "state");
    const selves = list.filter((x) => x.where === "self");
    states.forEach((item, k) => {
      badges += numberBadge(node.x + node.w - 12 - k * 21, node.y, item.n, item.fail);
    });
    selves.forEach((item, k) => {
      badges += numberBadge(node.x + node.w / 2 + (k - (selves.length - 1) / 2) * 21, node.y + node.h, item.n, item.fail);
    });
  }

  // Legend rows: a heading wherever the path enters a case, then the steps. Nothing is cut
  // short: this is the form that gets printed, so long text wraps and each step's
  // explanation is written under it.
  const width = frameWidth(scene, true);
  const room = width - 90;
  type Row =
    | { kind: "case"; text: string; height: number }
    | { kind: "step"; n: number; lines: string[]; narration: string[]; fail: boolean; height: number };
  const rows: Row[] = [];
  path.steps.forEach((step, i) => {
    for (const b of path.branches) {
      if (b.atStep === i) rows.push({ kind: "case", text: `${b.title ? b.title + ": " : ""}${b.cases[b.chosen]}`, height: LEGEND_ROW });
    }
    const lines = wrap(stepCaptions(step, diagram).join("  ·  "), room, 13, 4);
    const narration = step.narration ? wrap(step.narration, room, 12, 6) : [];
    rows.push({
      kind: "step",
      n: i + 1,
      lines,
      narration,
      fail: step.actions.some((a) => a.type === "message" && a.arrow === "fail"),
      height: LEGEND_ROW + (lines.length - 1) * LEGEND_LINE + narration.length * NARRATION_LINE + (narration.length ? 4 : 0),
    });
  });

  return render(scene, diagram, [], {
    uid: options.uid ?? "fr",
    theme: options.theme ?? "auto",
    header: { title: options.title ?? diagram.title, subtitle: options.subtitle },
    css: STATIC_CSS,
    overlay: overlay + badges,
    footer: {
      height: rows.reduce((sum, row) => sum + row.height, 0) + 22,
      build: (top) => {
        let y = top + 12;
        let out = "";
        for (const row of rows) {
          if (row.kind === "case") {
            out += `<text class="fr-legend-case" x="30" y="${y}" dominant-baseline="central">${escapeXml(truncate(row.text, width - 60, 11.5, 600))}</text>`;
          } else {
            out += numberBadge(40, y, row.n, row.fail);
            row.lines.forEach((line, k) => {
              out += `<text class="fr-legend" x="60" y="${y + k * LEGEND_LINE}" dominant-baseline="central">${escapeXml(line)}</text>`;
            });
            const under = y + (row.lines.length - 1) * LEGEND_LINE + 19;
            row.narration.forEach((line, k) => {
              out += `<text class="fr-legend-note" x="60" y="${under + k * NARRATION_LINE}" dominant-baseline="central">${escapeXml(line)}</text>`;
            });
          }
          y += row.height;
        }
        return out;
      },
    },
  }).svg;
}
