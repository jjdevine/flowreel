// One path through a flow as a sequence diagram: a column for each node the
// flow uses, and the steps down the page in the order they happen.
//
// It is a second view of the same steps the diagram plays. The picture holds
// every step from the start, so it reads as a still and prints whole; playing
// it moves a band down the rows and draws each message on. The result has the
// same shape as render()'s, so the player and the exporter drive it unchanged.
// It needs no layout engine: columns are placed left to right, just far enough
// apart for the labels that go between them.

import { round, type Point } from "./geometry.ts";
import type { Action, Diagram, FlowDef, FlowItem, NodeDef } from "./model.ts";
import type { Step } from "./paths.ts";
import {
  BASE_CSS,
  arrowHead,
  drawOn,
  nodeMarkup,
  stepTiming,
  textBlock,
  type Pos,
  type Rendered,
  type RenderOptions,
  type StepTiming,
  type Track,
} from "./render.ts";
import { LABEL_FONT, LABEL_LINE, LABEL_WEIGHT, nodeSize } from "./scene.ts";
import { escapeXml, textWidth, truncate, wrap, wrapBalanced } from "./text.ts";
import { standaloneThemeCss } from "./theme.ts";

export interface SequenceOptions extends RenderOptions {
  /** The flow the steps come from. With it, the columns and their spacing allow for every
   *  case of the flow, so nothing moves sideways when the viewer picks another case. */
  flow?: FlowDef;
  /** Write each step's explanation under it. For stills; the player shows it itself. */
  narration?: boolean;
}

const PAD = 20;
/** Room on the left for the step numbers. */
const GUTTER = 30;
const HEAD_MAX_TEXT = 104;
const LOOP = 26;
const LOOP_DROP = 18;
const BADGE_FONT = 11;
const NOTE_FONT = 12.5;
const NOTE_LINE = 17;
const NARRATION_LINE = 16;

const SEQUENCE_CSS =
  ".fr-seq-life{stroke:var(--fr-line);stroke-width:1.25;stroke-dasharray:4 4}" +
  ".fr-seq-msg{fill:none;stroke:var(--fr-muted);stroke-width:1.5}" +
  ".fr-seq-msg.fr-async{stroke-dasharray:6 4}" +
  ".fr-seq-msg.fr-fail{stroke:var(--fr-danger)}" +
  ".fr-seq-tip{fill:var(--fr-muted)}" +
  ".fr-seq-label{font-size:12px;font-weight:500;fill:var(--fr-ink);text-anchor:middle}" +
  ".fr-seq-label.fr-start{text-anchor:start}" +
  ".fr-seq-num{font-size:11px;font-weight:600;fill:var(--fr-muted);text-anchor:end;font-variant-numeric:tabular-nums}" +
  ".fr-seq-par{stroke:var(--fr-line);stroke-width:2;stroke-linecap:round}" +
  ".fr-seq-band{fill:var(--fr-accent-soft);fill-opacity:.7}" +
  ".fr-seq-note rect{fill:var(--fr-group-fill);stroke:var(--fr-group);stroke-width:1}" +
  ".fr-seq-note text{font-size:12.5px;fill:var(--fr-ink);text-anchor:middle}" +
  ".fr-seq-rule{stroke:var(--fr-group);stroke-width:1}" +
  ".fr-seq-case{font-size:11px;font-weight:600;letter-spacing:.07em;fill:var(--fr-muted)}" +
  ".fr-seq-narr{font-size:12px;fill:var(--fr-muted);stroke:var(--fr-bg);stroke-width:4;stroke-linejoin:round;paint-order:stroke}" +
  ".fr-seq-headbg{fill:var(--fr-bg)}";

function actionsOf(items: FlowItem[]): Action[] {
  const out: Action[] = [];
  for (const item of items) {
    if (item.t === "branch") item.cases.forEach((c) => out.push(...actionsOf(c.items)));
    else out.push(...item.step.actions);
  }
  return out;
}

function branchTitles(items: FlowItem[], into = new Map<string, string | undefined>()): Map<string, string | undefined> {
  for (const item of items) {
    if (item.t !== "branch") continue;
    into.set(item.id, item.title);
    item.cases.forEach((c) => branchTitles(c.items, into));
  }
  return into;
}

/** A message's label as the lines it is written on. Rows are cheap and columns are not, so it
 *  wraps sooner here than on the diagram, and is never cut short. */
const ROW_LABEL_WIDTH = 132;
const rowLabel = (text: string) => wrapBalanced(text, ROW_LABEL_WIDTH, LABEL_FONT, LABEL_WEIGHT, 6);

const labelWidth = (lines: string[]) => Math.max(0, ...lines.map((line) => textWidth(line, LABEL_FONT, LABEL_WEIGHT)));

let uidCounter = 0;

export function renderSequence(diagram: Diagram, steps: Step[], options: SequenceOptions = {}): Rendered {
  const uid = options.uid ?? `frq${(uidCounter++).toString(36)}`;
  const theme = options.theme ?? "auto";

  // ---- columns --------------------------------------------------------

  // Every action of the flow, in every case, so the columns hold still between cases.
  const every = options.flow ? actionsOf(options.flow.items) : steps.flatMap((s) => s.actions);
  const nodeById = new Map(diagram.nodes.map((n) => [n.id, n]));
  const columns: NodeDef[] = [];
  const columnOf = new Map<string, number>();
  const join = (id: string) => {
    const node = nodeById.get(id);
    if (!node || columnOf.has(id)) return;
    columnOf.set(id, columns.length);
    columns.push(node);
  };
  for (const a of every) {
    if (a.type === "state") join(a.node);
    else {
      join(a.from);
      join(a.to);
    }
  }
  // Narrower heads than the diagram's boxes: every column costs width.
  const sizes = columns.map((n) => nodeSize(n.label, n.kind, HEAD_MAX_TEXT, 84));
  const headHeight = Math.max(0, ...sizes.map((s) => s.h));

  // How far apart two columns must be, and how much room each needs to its left and right.
  const apart: { i: number; j: number; min: number }[] = [];
  const roomLeft = sizes.map((s) => s.w / 2);
  const roomRight = sizes.map((s) => s.w / 2);
  for (let k = 1; k < columns.length; k++) {
    apart.push({ i: k - 1, j: k, min: sizes[k - 1].w / 2 + sizes[k].w / 2 + 18 });
  }
  for (const a of every) {
    if (a.type === "state") {
      const k = columnOf.get(a.node);
      if (k === undefined) continue;
      const half = (textWidth(a.text || "cleared", BADGE_FONT, 600) + 18) / 2;
      roomLeft[k] = Math.max(roomLeft[k], half);
      roomRight[k] = Math.max(roomRight[k], half);
      if (k > 0) apart.push({ i: k - 1, j: k, min: half + 14 });
      if (k < columns.length - 1) apart.push({ i: k, j: k + 1, min: half + 14 });
      continue;
    }
    const from = columnOf.get(a.from);
    const to = columnOf.get(a.to);
    if (from === undefined || to === undefined) continue;
    const text = a.label ? labelWidth(rowLabel(a.label)) : 0;
    if (from === to) {
      const reach = LOOP + 8 + text;
      if (from < columns.length - 1) apart.push({ i: from, j: from + 1, min: reach + 14 });
      else roomRight[from] = Math.max(roomRight[from], reach);
    } else {
      apart.push({ i: Math.min(from, to), j: Math.max(from, to), min: Math.max(64, text + 30) });
    }
  }
  const left = PAD + GUTTER;
  const x: number[] = [];
  for (let k = 0; k < columns.length; k++) {
    let at = left + roomLeft[k];
    for (const c of apart) if (c.j === k) at = Math.max(at, x[c.i] + c.min);
    x.push(Math.round(at));
  }

  const header = options.header;
  const headerHeight = header?.title || header?.subtitle ? (header.title && header.subtitle ? 58 : 42) : 0;
  const width = Math.ceil(
    Math.max(left + 200, headerHeight ? 480 : 0, ...x.map((at, k) => at + roomRight[k])) + PAD,
  );
  const right = width - PAD;

  // ---- rows -----------------------------------------------------------

  const tracks: Track[] = [];
  const timing: StepTiming[] = [];
  const focus: [number, number, number, number][] = [];
  const layers = { bands: [] as string[], rows: [] as string[], hot: [] as string[], marks: [] as string[], tokens: [] as string[] };
  const track = (layer: string[], show: Pos, hide: Pos | null, build: (attrs: string) => string, extra: Partial<Track> = {}) => {
    const id = `${uid}t${tracks.length}`;
    layer.push(build(`id="${id}"`));
    tracks.push({ id, show, hide, ...extra });
  };

  const titles = options.flow ? branchTitles(options.flow.items) : new Map<string, string | undefined>();
  const headTop = headerHeight + 14;
  const headBottom = headTop + headHeight;
  let y = headBottom + 14;
  let within: Step["within"] = [];

  steps.forEach((step, i) => {
    // A heading wherever the path enters a case.
    step.within.forEach((entry, depth) => {
      const before = within[depth];
      if (before && before.branch === entry.branch && before.caseName === entry.caseName) return;
      const title = titles.get(entry.branch);
      const text = `${title ? title + ": " : ""}${entry.caseName}`.toUpperCase();
      layers.rows.push(
        `<line class="fr-seq-rule" x1="${PAD}" x2="${right}" y1="${y + 4}" y2="${y + 4}"/>` +
          `<text class="fr-seq-case" x="${PAD}" y="${y + 18}" dominant-baseline="central">${escapeXml(truncate(text, width - PAD * 2, 12, 600))}</text>`,
      );
      y += 32;
    });
    within = step.within;

    const here = (p: number): Pos => ({ step: i, p });
    const after: Pos = { step: i + 1, p: 0 };
    const top = y;
    y += 7;
    const marks: number[] = [];
    let longest: number | null = null;
    let reachLeft = Infinity;
    let reachRight = -Infinity;
    const touch = (...xs: number[]) => {
      reachLeft = Math.min(reachLeft, ...xs);
      reachRight = Math.max(reachRight, ...xs);
    };

    if (step.actions.length === 0) {
      const lines = wrap(step.note ?? "", right - left - 28, NOTE_FONT, 5);
      const height = lines.length * NOTE_LINE + 12;
      layers.rows.push(
        `<g class="fr-seq-note"><rect x="${left}" y="${y}" width="${right - left}" height="${height}" rx="8"/>` +
          textBlock("", (left + right) / 2, y + height / 2, lines, NOTE_LINE) +
          `</g>`,
      );
      marks.push(y + height / 2);
      y += height;
      touch(left, right);
    }

    for (const action of step.actions) {
      if (action.type === "state") {
        const k = columnOf.get(action.node);
        if (k === undefined) continue;
        const text = action.text || "cleared";
        const w = textWidth(text, BADGE_FONT, 600) + 18;
        layers.rows.push(
          `<g class="fr-badge"><rect x="${round(x[k] - w / 2)}" y="${y}" width="${round(w)}" height="20" rx="10"/>` +
            `<text x="${x[k]}" y="${y + 10}" dominant-baseline="central">${escapeXml(text)}</text></g>`,
        );
        marks.push(y + 10);
        y += 27;
        touch(x[k] - w / 2, x[k] + w / 2);
        continue;
      }

      const from = columnOf.get(action.from);
      const to = columnOf.get(action.to);
      if (from === undefined || to === undefined) continue;
      const failCls = action.arrow === "fail" ? " fr-fail" : "";
      const lines = action.label ? rowLabel(action.label) : [];
      const dashed = action.arrow === "async";
      let points: Point[];
      let length: number;

      if (from === to) {
        // A message from a node to itself: out to the right and back.
        const text = lines.length * LABEL_LINE;
        const y0 = y + Math.max(0, (text - LOOP_DROP) / 2) + 3;
        points = [
          [x[from], y0],
          [x[from] + LOOP, y0],
          [x[from] + LOOP, y0 + LOOP_DROP],
          [x[from], y0 + LOOP_DROP],
        ];
        length = LOOP * 2 + LOOP_DROP;
        if (lines.length) {
          layers.rows.push(textBlock("fr-seq-label fr-start", x[from] + LOOP + 8, y0 + LOOP_DROP / 2, lines, LABEL_LINE));
        }
        marks.push(y0 + LOOP_DROP / 2);
        y = y0 + LOOP_DROP + Math.max(0, (text - LOOP_DROP) / 2) + 9;
        touch(x[from], x[from] + LOOP + 8 + labelWidth(lines));
      } else {
        const text = lines.length * LABEL_LINE;
        if (lines.length) {
          layers.rows.push(textBlock("fr-seq-label", (x[from] + x[to]) / 2, y + text / 2, lines, LABEL_LINE));
        }
        const lineY = y + text + (lines.length ? 5 : 8);
        points = [
          [x[from], lineY],
          [x[to], lineY],
        ];
        length = Math.abs(x[to] - x[from]);
        marks.push(lineY);
        y = lineY + 11;
        touch(x[from], x[to]);
      }
      longest = Math.max(longest ?? 0, length);

      // A failed message stops short of its target.
      const reach = action.arrow === "fail" ? Math.min(1, Math.max(0.3, (length - 22) / length)) : 1;
      const travelled: Point[] =
        reach >= 1 || from === to
          ? points
          : [points[0], [points[0][0] + (points[1][0] - points[0][0]) * reach, points[0][1]]];
      const d = travelled.map((p, k) => `${k ? "L" : "M"}${round(p[0])} ${round(p[1])}`).join(" ");
      const [endX, endY] = travelled[travelled.length - 1];
      const cross = `transform="translate(${round(endX)} ${round(endY)})"><circle r="7"/><path d="M-3 -3L3 3M3 -3L-3 3"/></g>`;
      layers.rows.push(
        `<path class="fr-seq-msg${failCls}${dashed ? " fr-async" : ""}" d="${d}"/>` +
          (action.arrow === "fail" ? `<g class="fr-cross" ${cross}` : arrowHead(travelled, "fr-seq-tip")),
      );

      const total = travelled.reduce((sum, p, k) => (k ? sum + Math.hypot(p[0] - travelled[k - 1][0], p[1] - travelled[k - 1][1]) : 0), 0);
      const draw = drawOn(total, dashed, 1);
      track(
        layers.hot,
        here(0),
        after,
        (attrs) => `<path ${attrs} class="fr-t fr-hot${failCls}" d="${d}" stroke-dasharray="${draw.array}" stroke-dashoffset="${draw.dash[0]}"/>`,
        { dash: draw.dash },
      );
      track(layers.marks, here(0.9), after, (attrs) =>
        action.arrow === "fail"
          ? `<g ${attrs} class="fr-t fr-cross" ${cross}`
          : `<g ${attrs} class="fr-t">${arrowHead(travelled, "fr-hot-head")}</g>`,
      );
      track(
        layers.tokens,
        here(0),
        here(1),
        (attrs) =>
          `<g ${attrs} class="fr-t fr-token${failCls}" transform="translate(${round(points[0][0])} ${round(points[0][1])})"><circle class="fr-halo" r="11"/><circle r="5.5"/></g>`,
        { motion: travelled },
      );
    }

    if (options.narration && step.narration) {
      const lines = wrap(step.narration, right - left, 12, 6);
      y += 2;
      lines.forEach((line, k) => {
        layers.rows.push(`<text class="fr-seq-narr" x="${left}" y="${y + 8 + k * NARRATION_LINE}" dominant-baseline="central">${escapeXml(line)}</text>`);
      });
      y += lines.length * NARRATION_LINE + 4;
    }
    y += 5;

    const numberAt = marks[0] ?? (top + y) / 2;
    layers.rows.push(`<text class="fr-seq-num" x="${left - 12}" y="${round(numberAt)}" dominant-baseline="central">${i + 1}</text>`);
    if (marks.length > 1) {
      // Several things at once: a bar ties them to the one step.
      layers.rows.push(
        `<line class="fr-seq-par" x1="${left - 6}" x2="${left - 6}" y1="${round(marks[0] - 6)}" y2="${round(marks[marks.length - 1] + 6)}"/>`,
      );
    }
    track(layers.bands, here(0), after, (attrs) => {
      return `<rect ${attrs} class="fr-t fr-seq-band" x="${PAD / 2}" y="${top}" width="${width - PAD}" height="${y - top}" rx="8"/>`;
    });
    focus.push(
      reachLeft <= reachRight ? [reachLeft - 40, top, reachRight + 40, y] : [left, top, right, y],
    );
    timing.push(stepTiming(step, diagram, longest));
    y += 3;
  });

  // ---- frame ----------------------------------------------------------

  const bottom = y + 8;
  const footerTop = bottom + 10;
  const height = Math.max(footerTop + (options.footer?.height ?? 0), 1);

  let headerSvg = "";
  if (header?.title) {
    headerSvg += `<text class="fr-title" x="${PAD}" y="32">${escapeXml(truncate(header.title, width - PAD * 2, 15, 650))}</text>`;
  }
  if (header?.subtitle) {
    headerSvg += `<text class="fr-subtitle" x="${PAD}" y="${header.title ? 51 : 30}">${escapeXml(truncate(header.subtitle, width - PAD * 2, 12))}</text>`;
  }

  const lifelines = x
    .map((at) => `<line class="fr-seq-life" x1="${at}" x2="${at}" y1="${headBottom}" y2="${bottom}"/>`)
    .join("");
  // The column heads are one group, drawn last over a backing, so that a player which
  // scrolls the picture can keep them in view by moving the group.
  const heads =
    `<g class="fr-seq-head"><rect class="fr-seq-headbg" x="0" y="${headTop - 14}" width="${width}" height="${headHeight + 22}"/>` +
    columns
      .map((n, k) =>
        nodeMarkup({ id: n.id, label: n.label, kind: n.kind, x: x[k] - sizes[k].w / 2, y: headTop + (headHeight - sizes[k].h) / 2, w: sizes[k].w, h: sizes[k].h }, sizes[k].lines),
      )
      .join("") +
    `</g>`;

  const css =
    (theme === "inherit" ? "" : standaloneThemeCss(`#${uid}`, theme)) + BASE_CSS + SEQUENCE_CSS + (options.css ?? "");
  const background = theme === "inherit" ? "" : `<rect class="fr-bg" width="${width}" height="${height}" rx="12"/>`;

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" id="${uid}" class="fr-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img"` +
    ` aria-label="${escapeXml(header?.title ?? diagram.title ?? "Sequence diagram")}">` +
    `<style>${css}</style>` +
    background +
    headerSvg +
    `<g>${layers.bands.join("")}</g>` +
    `<g>${lifelines}</g>` +
    `<g>${layers.rows.join("")}</g>` +
    `<g>${layers.hot.join("")}</g>` +
    `<g>${layers.marks.join("")}</g>` +
    `<g>${layers.tokens.join("")}</g>` +
    heads +
    (options.footer ? options.footer.build(footerTop, width) : "") +
    `</svg>`;

  return { svg, width, height, tracks, timing, focus };
}
