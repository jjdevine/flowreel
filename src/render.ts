// Scene + one path through a flow -> SVG markup and an animation timeline.
//
// The SVG contains the static diagram plus one hidden element ("track") for
// everything a step can reveal: the highlighted edge, the travelling token, the
// message label, node highlights and state badges. Each track records when it
// appears and disappears as a position (step, progress). The interactive player
// and the CSS exporter both drive the same tracks, so they always agree.

import {
  endDirection,
  pointAt,
  polylineLength,
  round,
  roundedPath,
  type Point,
} from "./geometry.ts";
import {
  LABEL_HEIGHT,
  LABEL_LINE,
  NODE_LINE,
  labelCentre,
  labelPillSize,
  nodeLines,
  type Scene,
  type SceneNode,
} from "./scene.ts";
import type { Diagram } from "./model.ts";
import { stepCaptions, type Step } from "./paths.ts";
import { escapeXml, textWidth, truncate, wrap } from "./text.ts";
import { FONT_STACK, standaloneThemeCss, type ThemeChoice } from "./theme.ts";

/** A moment in playback: `p` runs 0..1 while step `step` plays; step -1 is "before the start". */
export interface Pos {
  step: number;
  p: number;
}

export interface Track {
  id: string;
  show: Pos;
  /** null: stays until the end of the path. */
  hide: Pos | null;
  /** Move the element along this polyline while its step plays. */
  motion?: Point[];
  /** Animate stroke-dashoffset between these values while its step plays. */
  dash?: [number, number];
}

export interface StepTiming {
  /** Milliseconds the step's motion takes. */
  travel: number;
  /** Milliseconds to rest on the step afterwards when playing automatically. */
  hold: number;
}

export interface Rendered {
  svg: string;
  width: number;
  height: number;
  tracks: Track[];
  timing: StepTiming[];
  /** Where each step happens, as left, top, right, bottom, when that is not simply the nodes
   *  it names. The player keeps this in view when the picture is larger than its frame. */
  focus?: [number, number, number, number][];
}

export interface RenderOptions {
  /** Prefix for element ids, so several diagrams can share a page. */
  uid?: string;
  /** "inherit" leaves colours to the surrounding page (the player sets them). */
  theme?: ThemeChoice | "inherit";
  /** Title block above the diagram. */
  header?: { title?: string; subtitle?: string };
  /** Draw step captions under the diagram (for exports with no player UI). */
  captions?: boolean;
  /** Extra CSS appended to the SVG's stylesheet (the exporter's keyframes). */
  css?: string;
  /** Extra markup drawn over the diagram, in diagram coordinates. */
  overlay?: string;
  /** Extra block under the diagram: its height, and markup given its top edge and width. */
  footer?: { height: number; build: (top: number, width: number) => string };
}

export function comparePos(a: Pos, b: Pos): number {
  return a.step - b.step || a.p - b.p;
}

export function isVisible(track: Track, at: Pos): boolean {
  return comparePos(at, track.show) >= 0 && (track.hide === null || comparePos(at, track.hide) < 0);
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const HEAD_LENGTH = 9;
const HEAD_HALF_WIDTH = 4.5;

function rectPath(x: number, y: number, w: number, h: number, r: number): string {
  const R = Math.min(r, w / 2, h / 2);
  return (
    `M${round(x + R)} ${round(y)}H${round(x + w - R)}A${R} ${R} 0 0 1 ${round(x + w)} ${round(y + R)}` +
    `V${round(y + h - R)}A${R} ${R} 0 0 1 ${round(x + w - R)} ${round(y + h)}` +
    `H${round(x + R)}A${R} ${R} 0 0 1 ${round(x)} ${round(y + h - R)}` +
    `V${round(y + R)}A${R} ${R} 0 0 1 ${round(x + R)} ${round(y)}Z`
  );
}

const STORE_RY = 7;
const QUEUE_RX = 7;

/** Closed outline of a node, used for both its box and its highlight. */
export function nodeOutline(n: SceneNode): string {
  const { x, y, w, h } = n;
  if (n.kind === "store") {
    const rx = w / 2;
    return (
      `M${round(x)} ${round(y + STORE_RY)}A${round(rx)} ${STORE_RY} 0 0 1 ${round(x + w)} ${round(y + STORE_RY)}` +
      `V${round(y + h - STORE_RY)}A${round(rx)} ${STORE_RY} 0 0 1 ${round(x)} ${round(y + h - STORE_RY)}Z`
    );
  }
  if (n.kind === "queue") {
    const ry = h / 2;
    return (
      `M${round(x + QUEUE_RX)} ${round(y)}H${round(x + w - QUEUE_RX)}` +
      `A${QUEUE_RX} ${round(ry)} 0 0 1 ${round(x + w - QUEUE_RX)} ${round(y + h)}` +
      `H${round(x + QUEUE_RX)}A${QUEUE_RX} ${round(ry)} 0 0 1 ${round(x + QUEUE_RX)} ${round(y)}Z`
    );
  }
  return rectPath(x, y, w, h, n.kind === "actor" ? h / 2 : 10);
}

/** Text on one or more lines, centred as a block on `y`. */
export function textBlock(cls: string, x: number, y: number, lines: string[], lineHeight: number): string {
  if (lines.length < 2) {
    return `<text class="${cls}" x="${round(x)}" y="${round(y)}" dominant-baseline="central">${escapeXml(lines[0] ?? "")}</text>`;
  }
  const top = y - ((lines.length - 1) * lineHeight) / 2;
  const spans = lines
    .map((line, k) => `<tspan x="${round(x)}" y="${round(top + k * lineHeight)}" dominant-baseline="central">${escapeXml(line)}</tspan>`)
    .join("");
  return `<text class="${cls}">${spans}</text>`;
}

export function nodeMarkup(n: SceneNode, lines = nodeLines(n.label)): string {
  const cx = n.x + n.w / 2;
  const cy = n.y + n.h / 2;
  let detail = "";
  let tx = cx;
  let ty = cy;
  if (n.kind === "store") {
    detail = `<path class="fr-node-detail" d="M${round(n.x)} ${round(n.y + STORE_RY)}A${round(n.w / 2)} ${STORE_RY} 0 0 0 ${round(n.x + n.w)} ${round(n.y + STORE_RY)}"/>`;
    ty = cy + 4;
  } else if (n.kind === "queue") {
    const ex = n.x + n.w - QUEUE_RX;
    detail = `<path class="fr-node-detail" d="M${round(ex)} ${round(n.y)}A${QUEUE_RX} ${round(n.h / 2)} 0 0 0 ${round(ex)} ${round(n.y + n.h)}"/>`;
    tx = cx - 4;
  } else if (n.kind === "actor") {
    const ix = n.x + 23;
    detail =
      `<circle class="fr-icon" cx="${round(ix)}" cy="${round(cy - 5)}" r="3.6"/>` +
      `<path class="fr-icon" d="M${round(ix - 7)} ${round(cy + 9)}a7 7 0 0 1 14 0"/>`;
    tx = cx + 10;
  }
  return (
    `<g class="fr-node fr-kind-${n.kind}" data-node="${escapeXml(n.id)}">` +
    `<path class="fr-node-box" d="${nodeOutline(n)}"/>${detail}` +
    textBlock("fr-node-label", tx, ty, lines, NODE_LINE) +
    `</g>`
  );
}

export function arrowHead(points: Point[], cls: string): string {
  const [tx, ty] = points[points.length - 1];
  const [dx, dy] = endDirection(points);
  const bx = tx - dx * HEAD_LENGTH;
  const by = ty - dy * HEAD_LENGTH;
  const px = -dy * HEAD_HALF_WIDTH;
  const py = dx * HEAD_HALF_WIDTH;
  return `<polygon class="${cls}" points="${round(tx)},${round(ty)} ${round(bx + px)},${round(by + py)} ${round(bx - px)},${round(by - py)}"/>`;
}

/** A message label: `width` and `height` may be larger than the text needs, to cover what is under it. */
function pill(cx: number, cy: number, width: number, height: number, text: string, cls: string): string {
  return (
    `<rect class="fr-pill ${cls}" x="${round(cx - width / 2)}" y="${round(cy - height / 2)}" width="${round(width)}" height="${height}" rx="${LABEL_HEIGHT / 2}"/>` +
    textBlock(`fr-pill-text ${cls}`, cx, cy, labelPillSize(text).lines, LABEL_LINE)
  );
}

/** The dash pattern that draws a line `length` long on as its step plays, as far as `reach` (0..1). */
export function drawOn(length: number, dashed: boolean, reach: number): { array: string; dash: [number, number] } {
  let array: string;
  let from: number;
  if (dashed) {
    const n = Math.max(1, Math.ceil(length / 10));
    array = "6 4 ".repeat(n - 1) + `6 ${round(4 + length + 10)}`;
    from = n * 10;
  } else {
    array = `${round(length)} ${round(length)}`;
    from = length;
  }
  return { array, dash: [round(from), round(from - length * reach)] };
}

/** How long a step moves for, and how long it then rests: longer the more there is to read.
 *  `longest` is its longest route, or null when nothing travels. */
export function stepTiming(step: Step, diagram: Pick<Diagram, "nodes">, longest: number | null): StepTiming {
  const captionChars = stepCaptions(step, diagram).join(" ").length;
  return {
    travel: longest === null ? 300 : Math.round(clamp(longest / 0.45, 650, 1400)),
    hold: Math.round(clamp(900 + captionChars * 26 + (step.narration?.length ?? 0) * 18, 1100, 6500)),
  };
}

/** A connection's permanent label, on a backing that breaks the line under it. */
export function edgeLabel(e: { label?: string; labelAt: Point }): string {
  if (!e.label) return "";
  const { w, h, lines } = labelPillSize(e.label);
  const [lx, ly] = e.labelAt;
  return (
    `<rect class="fr-edge-label-bg" x="${round(lx - w / 2)}" y="${round(ly - h / 2)}" width="${round(w)}" height="${h}" rx="4"/>` +
    textBlock("fr-edge-label", lx, ly, lines, LABEL_LINE)
  );
}

/** The first `fraction` of a polyline, by length. */
function slice(points: Point[], fraction: number): Point[] {
  if (fraction >= 1) return points;
  const total = polylineLength(points);
  const out: Point[] = [points[0]];
  let remaining = total * fraction;
  for (let i = 1; i < points.length; i++) {
    const seg = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    if (remaining <= seg) {
      out.push(pointAt([points[i - 1], points[i]], seg === 0 ? 0 : remaining / seg));
      return out;
    }
    out.push(points[i]);
    remaining -= seg;
  }
  return out;
}

export const BASE_CSS = `
.fr-svg{font-family:var(--fr-font,${FONT_STACK})}
.fr-bg{fill:var(--fr-bg)}
.fr-title{font-size:15px;font-weight:650;fill:var(--fr-ink)}
.fr-subtitle{font-size:12px;fill:var(--fr-muted)}
.fr-group-box{fill:var(--fr-group-fill);stroke:var(--fr-group);stroke-width:1.25}
.fr-group-label{font-size:11px;font-weight:600;letter-spacing:.07em;fill:var(--fr-muted);stroke:var(--fr-bg);stroke-width:5;stroke-linejoin:round;paint-order:stroke}
.fr-edge{fill:none;stroke:var(--fr-line);stroke-width:1.5}
.fr-head{fill:var(--fr-line)}
.fr-edge-label-bg{fill:var(--fr-bg)}
.fr-edge-label{font-size:12px;fill:var(--fr-muted);text-anchor:middle}
.fr-node-box{fill:var(--fr-surface);stroke:var(--fr-border);stroke-width:1.5}
.fr-node-detail{fill:none;stroke:var(--fr-border);stroke-width:1.5}
.fr-kind-external .fr-node-box{fill:var(--fr-bg);stroke-dasharray:5 4}
.fr-node-label{font-size:14px;font-weight:600;fill:var(--fr-ink);text-anchor:middle}
.fr-icon{fill:none;stroke:var(--fr-muted);stroke-width:1.6;stroke-linecap:round}
.fr-t{opacity:0}
.fr-trail{fill:none;stroke:var(--fr-accent);stroke-width:1.5;stroke-opacity:.6}
.fr-hot{fill:none;stroke:var(--fr-accent);stroke-width:2.75}
.fr-hot-head{fill:var(--fr-accent)}
.fr-glow path{fill:none;stroke:var(--fr-accent);stroke-width:2.5}
.fr-glow path.fr-halo{stroke:var(--fr-accent-soft);stroke-width:9}
.fr-pill{fill:var(--fr-accent)}
.fr-pill-text{font-size:12px;font-weight:500;fill:var(--fr-on-accent);text-anchor:middle}
.fr-token circle{fill:var(--fr-accent);stroke:var(--fr-surface);stroke-width:1.5}
.fr-token circle.fr-halo{fill:var(--fr-accent-soft);stroke:none}
.fr-fail.fr-hot{stroke:var(--fr-danger)}
.fr-fail.fr-pill{fill:var(--fr-danger)}
.fr-fail circle{fill:var(--fr-danger)}
.fr-fail circle.fr-halo{fill:var(--fr-danger-soft)}
.fr-cross circle{fill:var(--fr-bg);stroke:var(--fr-danger);stroke-width:2}
.fr-cross path{fill:none;stroke:var(--fr-danger);stroke-width:2;stroke-linecap:round}
.fr-badge rect{fill:var(--fr-state-bg);stroke:var(--fr-state-border);stroke-width:1}
.fr-badge text{font-size:11px;font-weight:600;fill:var(--fr-state-ink);text-anchor:middle}
.fr-count{font-size:12px;font-weight:600;fill:var(--fr-accent);font-variant-numeric:tabular-nums}
.fr-cap{font-size:13px;font-weight:600;fill:var(--fr-ink)}
.fr-narr{font-size:12px;fill:var(--fr-muted)}
`.replace(/\n/g, "");

/** Width of the picture: the diagram's own, or wider when it carries a header, captions or a legend. */
export function frameWidth(scene: { width: number }, framed: boolean): number {
  return Math.max(scene.width, framed ? 480 : 0, 1);
}

let uidCounter = 0;

export function render(scene: Scene, diagram: Diagram, steps: Step[], options: RenderOptions = {}): Rendered {
  const uid = options.uid ?? `fr${(uidCounter++).toString(36)}`;
  const theme = options.theme ?? "auto";
  const tracks: Track[] = [];
  const timing: StepTiming[] = [];
  const layers = {
    trail: [] as string[],
    hot: [] as string[],
    glow: [] as string[],
    marks: [] as string[],
    badges: [] as string[],
    labels: [] as string[],
    tokens: [] as string[],
    captions: [] as string[],
  };
  const nodeById = new Map(scene.nodes.map((n) => [n.id, n]));
  const edgeById = new Map(scene.edges.map((e) => [e.id, e]));

  const track = (
    layer: string[],
    show: Pos,
    hide: Pos | null,
    build: (attrs: string) => string,
    extra: Partial<Track> = {},
  ) => {
    const id = `${uid}t${tracks.length}`;
    layer.push(build(`id="${id}"`));
    tracks.push({ id, show, hide, ...extra });
  };

  // ---- static diagram -------------------------------------------------

  const groupsSvg = scene.groups
    .map(
      (g) =>
        `<rect class="fr-group-box" x="${round(g.x)}" y="${round(g.y)}" width="${round(g.w)}" height="${round(g.h)}" rx="14"/>`,
    )
    .join("");
  // Group names go above the edges, with a halo, so no edge strikes through them.
  const groupLabelsSvg = scene.groups
    .map(
      (g) =>
        `<text class="fr-group-label" x="${round(g.x + 16)}" y="${round(g.y + 24)}">${escapeXml(truncate(g.label.toUpperCase(), g.w - 32, 12, 600))}</text>`,
    )
    .join("");

  const edgesSvg = scene.edges
    .map((e) => {
      let out = `<path class="fr-edge" d="${roundedPath(e.points)}"/>`;
      if (e.toB) out += arrowHead(e.points, "fr-head");
      if (e.toA) out += arrowHead([...e.points].reverse(), "fr-head");
      return out + edgeLabel(e);
    })
    .join("");

  const nodesSvg = scene.nodes.map((n) => nodeMarkup(n)).join("");

  // ---- tracks ---------------------------------------------------------

  // When each node's state badge is replaced, so the old one can step aside.
  const stateSteps = new Map<string, number[]>();
  steps.forEach((step, i) => {
    for (const a of step.actions) {
      if (a.type !== "state") continue;
      const list = stateSteps.get(a.node) ?? [];
      list.push(i);
      stateSteps.set(a.node, list);
    }
  });
  const trailed = new Set<string>();

  steps.forEach((step, i) => {
    const here = (p: number): Pos => ({ step: i, p });
    const after: Pos = { step: i + 1, p: 0 };
    const hasMessage = step.actions.some((a) => a.type === "message");
    const glow = new Map<string, number>();
    const light = (node: string, p: number) => glow.set(node, Math.min(glow.get(node) ?? 1, p));
    let longest = 0;

    for (const action of step.actions) {
      if (action.type === "state") {
        const node = nodeById.get(action.node);
        if (!node) continue;
        const arrive = hasMessage ? 0.85 : 0;
        light(node.id, arrive);
        if (!action.text) continue;
        const later = (stateSteps.get(node.id) ?? []).find((s) => s > i);
        const text = truncate(action.text, Math.max(40, node.w - 28), 11, 600);
        const w = textWidth(text, 11, 600) + 18;
        const bx = node.x + node.w - 8 - w;
        const by = node.y - 11;
        track(
          layers.badges,
          here(arrive),
          later === undefined ? null : { step: later, p: arrive },
          (attrs) =>
            `<g ${attrs} class="fr-t fr-badge"><rect x="${round(bx)}" y="${round(by)}" width="${round(w)}" height="20" rx="10"/>` +
            `<text x="${round(bx + w / 2)}" y="${round(by + 10)}" dominant-baseline="central">${escapeXml(text)}</text></g>`,
        );
        continue;
      }

      const failCls = action.arrow === "fail" ? " fr-fail" : "";
      const from = nodeById.get(action.from);
      const edge = action.edge ? edgeById.get(action.edge) : undefined;

      if (!edge) {
        // A message from a node to itself: the token circles the node.
        if (!from) continue;
        light(from.id, 0);
        const m = 7;
        const cx = from.x + from.w / 2;
        const orbit: Point[] = [
          [cx, from.y - m],
          [from.x + from.w + m, from.y - m],
          [from.x + from.w + m, from.y + from.h + m],
          [from.x - m, from.y + from.h + m],
          [from.x - m, from.y - m],
          [cx, from.y - m],
        ];
        longest = Math.max(longest, polylineLength(orbit) * 0.6);
        track(
          layers.tokens,
          here(0),
          here(1),
          (attrs) =>
            `<g ${attrs} class="fr-t fr-token${failCls}" transform="translate(${round(orbit[0][0])} ${round(orbit[0][1])})"><circle class="fr-halo" r="11"/><circle r="5.5"/></g>`,
          { motion: orbit },
        );
        if (action.label) {
          const { w, h } = labelPillSize(action.label);
          track(layers.labels, here(0), after, (attrs) => {
            return `<g ${attrs} class="fr-t">${pill(cx, from.y + from.h + 8 + h / 2, w, h, action.label!, failCls)}</g>`;
          });
        }
        continue;
      }

      const points = action.reverse ? [...edge.points].reverse() : edge.points;
      const length = polylineLength(points);
      longest = Math.max(longest, length);
      // A failed message stops short of its target.
      const reach = action.arrow === "fail" ? clamp((length - 22) / length, 0.3, 1) : 1;
      const travelled = slice(points, reach);

      const draw = drawOn(length, action.arrow === "async", reach);
      track(
        layers.hot,
        here(0),
        after,
        (attrs) =>
          `<path ${attrs} class="fr-t fr-hot${failCls}" d="${roundedPath(points)}" stroke-dasharray="${draw.array}" stroke-dashoffset="${draw.dash[0]}"/>`,
        { dash: draw.dash },
      );

      if (!trailed.has(edge.id)) {
        trailed.add(edge.id);
        track(layers.trail, here(1), null, (attrs) => {
          return `<path ${attrs} class="fr-t fr-trail" d="${roundedPath(edge.points)}"/>`;
        });
      }

      track(
        layers.tokens,
        here(0),
        here(1),
        (attrs) =>
          `<g ${attrs} class="fr-t fr-token${failCls}" transform="translate(${round(points[0][0])} ${round(points[0][1])})"><circle class="fr-halo" r="11"/><circle r="5.5"/></g>`,
        { motion: travelled },
      );

      light(action.from, 0);
      if (action.arrow === "fail") {
        const [mx, my] = travelled[travelled.length - 1];
        track(
          layers.marks,
          here(0.9),
          after,
          (attrs) =>
            `<g ${attrs} class="fr-t fr-cross" transform="translate(${round(mx)} ${round(my)})"><circle r="8.5"/><path d="M-3.5 -3.5L3.5 3.5M3.5 -3.5L-3.5 3.5"/></g>`,
        );
      } else {
        light(action.to, 0.85);
        track(layers.marks, here(0.9), after, (attrs) => {
          return `<g ${attrs} class="fr-t">${arrowHead(points, "fr-hot-head")}</g>`;
        });
      }

      if (action.label) {
        const own = labelPillSize(action.label);
        // Cover the connection's own label, which sits in the same slot.
        const under = edge.label ? labelPillSize(edge.label) : own;
        const w = Math.max(own.w, under.w);
        const h = Math.max(own.h, under.h);
        track(layers.labels, here(0), after, (attrs) => {
          const [cx, cy] = labelCentre(edge, w, scene, h);
          return `<g ${attrs} class="fr-t">${pill(cx, cy, w, h, action.label!, failCls)}</g>`;
        });
      }
    }

    for (const [nodeId, p] of glow) {
      const node = nodeById.get(nodeId);
      if (!node) continue;
      const d = nodeOutline(node);
      track(layers.glow, here(p), after, (attrs) => {
        return `<g ${attrs} class="fr-t fr-glow"><path class="fr-halo" d="${d}"/><path d="${d}"/></g>`;
      });
    }

    timing.push(stepTiming(step, diagram, hasMessage ? longest : null));
  });

  // ---- frame: header, captions, sizing --------------------------------

  const header = options.header;
  const headerHeight = header?.title || header?.subtitle ? (header.title && header.subtitle ? 58 : 42) : 0;
  const anyNarration = steps.some((s) => s.narration);
  const captionHeight = options.captions ? (anyNarration ? 86 : 48) : 0;
  const width = frameWidth(scene, Boolean(options.captions || options.footer || headerHeight));
  const footerTop = headerHeight + scene.height + captionHeight;
  const height = Math.max(footerTop + (options.footer?.height ?? 0), 1);
  const offsetX = (width - scene.width) / 2;

  let headerSvg = "";
  if (header?.title) {
    headerSvg += `<text class="fr-title" x="30" y="32">${escapeXml(truncate(header.title, width - 60, 15, 650))}</text>`;
  }
  if (header?.subtitle) {
    const y = header.title ? 51 : 30;
    headerSvg += `<text class="fr-subtitle" x="30" y="${y}">${escapeXml(truncate(header.subtitle, width - 60, 12))}</text>`;
  }

  if (options.captions) {
    const top = headerHeight + scene.height;
    const textX = 30;
    const total = steps.length;
    steps.forEach((step, i) => {
      const count = `${i + 1} / ${total}`;
      const countWidth = textWidth(count, 12, 600) + 12;
      const line = truncate(stepCaptions(step, diagram).join("  ·  "), width - 60 - countWidth, 13, 600);
      let inner =
        `<text class="fr-count" x="${textX}" y="${top + 18}">${count}</text>` +
        `<text class="fr-cap" x="${round(textX + countWidth)}" y="${top + 18}">${escapeXml(line)}</text>`;
      if (step.narration) {
        wrap(step.narration, width - 60, 12, 2).forEach((l, k) => {
          inner += `<text class="fr-narr" x="${textX}" y="${top + 40 + k * 17}">${escapeXml(l)}</text>`;
        });
      }
      track(layers.captions, { step: i, p: 0 }, { step: i + 1, p: 0 }, (attrs) => {
        return `<g ${attrs} class="fr-t">${inner}</g>`;
      });
    });
  }

  const css =
    (theme === "inherit" ? "" : standaloneThemeCss(`#${uid}`, theme)) + BASE_CSS + (options.css ?? "");
  const background =
    theme === "inherit" ? "" : `<rect class="fr-bg" width="${width}" height="${height}" rx="12"/>`;

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" id="${uid}" class="fr-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img"` +
    ` aria-label="${escapeXml(header?.title ?? diagram.title ?? "Architecture diagram")}">` +
    `<style>${css}</style>` +
    background +
    headerSvg +
    `<g transform="translate(${round(offsetX)} ${headerHeight})">` +
    `<g class="fr-groups">${groupsSvg}</g>` +
    `<g class="fr-edges">${edgesSvg}</g>` +
    `<g>${groupLabelsSvg}</g>` +
    `<g>${layers.trail.join("")}</g>` +
    `<g>${layers.hot.join("")}</g>` +
    `<g class="fr-nodes">${nodesSvg}</g>` +
    `<g>${layers.glow.join("")}</g>` +
    `<g>${layers.marks.join("")}</g>` +
    `<g>${layers.badges.join("")}</g>` +
    `<g>${layers.labels.join("")}</g>` +
    `<g>${layers.tokens.join("")}</g>` +
    (options.overlay ?? "") +
    `</g>` +
    `<g>${layers.captions.join("")}</g>` +
    (options.footer ? options.footer.build(footerTop, width) : "") +
    `</svg>`;

  return { svg, width, height, tracks, timing };
}
