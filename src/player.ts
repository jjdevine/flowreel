// The interactive player: draws a compiled diagram into a page and lets the
// viewer pick a flow, choose a case at each branch point, and play, step or
// scrub through the result. It needs only the compiled data, not the compiler.

import { easeInOut, pointAt, round } from "./geometry.ts";
import type { Compiled } from "./index.ts";
import { linearize, stepCaptions, type Choices, type Path } from "./paths.ts";
import { sequenceSvg, staticSvg } from "./export.ts";
import { comparePos, isVisible, render, type Pos, type Rendered, type Track } from "./render.ts";
import { renderSequence } from "./sequence.ts";
import { FONT_STACK, themeVars } from "./theme.ts";

export type PlayerData = Compiled;

export interface StepEvent {
  flow: number;
  /** -1 before the first step. */
  step: number;
  /** Source line of the current step, if any. */
  line: number | null;
  path: Path;
}

/** The flow drawn on the diagram of the system, or as a sequence diagram. */
export type PlayerView = "diagram" | "sequence";

export interface PlayerState {
  flow: number;
  /** Chosen cases, per flow index. */
  choices: Choices[];
  step: number;
  view: PlayerView;
}

export interface PlayerOptions {
  state?: Partial<PlayerState>;
  autoplay?: boolean;
  /** Show the list of steps under the controls. Default true. */
  outline?: boolean;
  onStep?: (event: StepEvent) => void;
}

export interface Player {
  /** Show new data. Keeps the viewer's place unless `reset` is set. */
  setData(data: PlayerData, reset?: boolean): void;
  getState(): PlayerState;
  getPath(): Path;
  play(): void;
  pause(): void;
  next(): void;
  prev(): void;
  goTo(step: number): void;
  destroy(): void;
}

export const PLAYER_CSS = `
.fr-player{${themeVars("light")};--fr-ui-font:${FONT_STACK};color:var(--fr-ink);font:14px/1.45 var(--fr-ui-font);display:flex;flex-direction:column;gap:12px;min-width:0;outline:none}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .fr-player{${themeVars("dark")}}}
:root[data-theme="dark"] .fr-player{${themeVars("dark")}}
.fr-player *{box-sizing:border-box}
.fr-player button,.fr-player select{font:inherit;color:inherit}
.fr-player :focus-visible{outline:2px solid var(--fr-accent);outline-offset:2px}
.fr-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.fr-flows{display:flex;flex-wrap:wrap;gap:6px}
.fr-bar[hidden],.fr-flows[hidden],.fr-views[hidden],.fr-branches[hidden],.fr-outline[hidden]{display:none}
.fr-views{margin-left:auto}
.fr-print{display:none}
@media print{
.fr-player>:not(.fr-print){display:none}
.fr-print{display:block}
.fr-print svg{display:block;max-width:100%;height:auto;margin:0 auto 14px;break-inside:avoid;page-break-inside:avoid}
}
.fr-flow{border:1px solid var(--fr-group);background:transparent;border-radius:999px;padding:5px 13px;cursor:pointer;font-weight:500}
.fr-flow[aria-selected="true"]{background:var(--fr-ink);border-color:var(--fr-ink);color:var(--fr-bg)}
.fr-frame{min-width:0;background:var(--fr-bg);border:1px solid var(--fr-group);border-radius:12px;overflow:hidden}
.fr-view{position:relative;min-width:0}
.fr-stage{overflow:auto;min-width:0}
.fr-stage.fr-tall{scrollbar-gutter:stable}
.fr-stage svg{display:block;margin:0 auto;height:auto}
.fr-zoom{position:absolute;top:8px;right:8px;border:1px solid var(--fr-group);background:var(--fr-surface);border-radius:7px;padding:3px 9px;font-size:12px;cursor:pointer}
.fr-zoom[hidden]{display:none}
.fr-stage .fr-t{transition:opacity .16s linear}
.fr-empty{padding:36px 20px;text-align:center;color:var(--fr-muted)}
.fr-caption{display:grid;grid-template-columns:auto 1fr;column-gap:10px;align-items:baseline;align-content:start;height:5.3em;padding:8px 12px;border-bottom:1px solid var(--fr-group);background:var(--fr-surface);overflow:hidden}
.fr-count{font-size:12px;font-weight:600;color:var(--fr-accent);font-variant-numeric:tabular-nums;white-space:nowrap}
.fr-lines{font-weight:600;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fr-lines div{display:inline}
.fr-lines div+div::before{content:" · ";color:var(--fr-muted)}
.fr-narration{grid-column:2;margin:2px 0 0;color:var(--fr-muted);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
.fr-controls{display:flex;align-items:center;gap:6px}
.fr-btn{width:34px;height:34px;flex:none;display:grid;place-items:center;border:1px solid var(--fr-group);background:var(--fr-surface);border-radius:8px;cursor:pointer;padding:0}
.fr-btn:disabled{opacity:.4;cursor:default}
.fr-btn.fr-main{width:42px;background:var(--fr-accent);border-color:transparent;color:var(--fr-on-accent)}
.fr-btn svg{width:16px;height:16px;fill:currentColor}
.fr-scrub{flex:1;min-width:60px;accent-color:var(--fr-accent);margin:0 6px}
.fr-speed{height:34px;border:1px solid var(--fr-group);background:var(--fr-surface);border-radius:8px;padding:0 6px}
.fr-branches{display:flex;flex-wrap:wrap;gap:8px 18px}
.fr-branch{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px}
.fr-branch-title{font-size:12px;color:var(--fr-muted)}
.fr-seg{display:inline-flex;flex-wrap:wrap;border:1px solid var(--fr-group);border-radius:8px;overflow:hidden;background:var(--fr-surface)}
.fr-seg button{border:0;background:transparent;padding:5px 11px;cursor:pointer;font-size:13px}
.fr-seg button+button{border-left:1px solid var(--fr-group)}
.fr-seg button[aria-pressed="true"]{background:var(--fr-accent);color:var(--fr-on-accent)}
.fr-outline{list-style:none;margin:0;padding:6px 0 0;border-top:1px solid var(--fr-group);max-height:264px;overflow-y:auto;position:relative}
.fr-outline li{margin:0}
.fr-case{font-size:11px;font-weight:600;letter-spacing:.07em;text-transform:uppercase;color:var(--fr-muted);padding:8px 8px 3px}
.fr-step{display:grid;grid-template-columns:26px 1fr;gap:6px;width:100%;text-align:left;border:0;background:transparent;border-radius:6px;padding:4px 8px;cursor:pointer;font-size:13px}
.fr-step:hover{background:var(--fr-group-fill)}
.fr-step span:first-child{color:var(--fr-muted);font-variant-numeric:tabular-nums;text-align:right}
.fr-step[aria-current="step"]{background:var(--fr-accent-soft);font-weight:600}
.fr-step[aria-current="step"] span:first-child{color:var(--fr-accent)}
.fr-step.fr-done{color:var(--fr-muted)}
`;

const ICONS = {
  restart: '<svg viewBox="0 0 16 16"><path d="M3 2.5h1.8v11H3zM13.5 2.5v11L5.8 8z"/></svg>',
  prev: '<svg viewBox="0 0 16 16"><path d="M11.5 2.5v11L3.8 8z"/></svg>',
  next: '<svg viewBox="0 0 16 16"><path d="M4.5 2.5v11L12.2 8z"/></svg>',
  play: '<svg viewBox="0 0 16 16"><path d="M4 2v12l10-6z"/></svg>',
  pause: '<svg viewBox="0 0 16 16"><path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z"/></svg>',
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

function installCss(): void {
  if (document.querySelector("style[data-flowreel]")) return;
  const style = document.createElement("style");
  style.setAttribute("data-flowreel", "");
  style.textContent = PLAYER_CSS;
  document.head.append(style);
}

let instances = 0;
const SCRUB_UNITS = 100;

export function createPlayer(container: HTMLElement, initial: PlayerData, options: PlayerOptions = {}): Player {
  installCss();
  const uid = `frp${instances++}`;
  let data = initial;
  let flowIndex = 0;
  let choices: Choices[] = [];
  let path: Path = { steps: [], branches: [] };
  let rendered: Rendered = { svg: "", width: 0, height: 0, tracks: [], timing: [] };
  let trackEls: (SVGElement | null)[] = [];
  let pos: Pos = { step: -1, p: 1 };
  let shownStep = Number.NaN;
  let playing = false;
  let speed = 1;
  let raf = 0;
  let timer = 0;
  let destroyed = false;
  /** null: decide from the space available. */
  let zoomChoice: boolean | null = null;
  let zoomed = false;
  /** Screen pixels per unit of the picture, as last sized. */
  let scale = 1;
  let view: PlayerView = "diagram";

  const reducedMotion = () =>
    typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---- DOM ------------------------------------------------------------

  const flows = el("div", { class: "fr-flows", role: "tablist", "aria-label": "Flows" });
  const stage = el("div", { class: "fr-stage" });
  const zoomBtn = el("button", { class: "fr-zoom", type: "button" });
  const viewport = el("div", { class: "fr-view" }, [stage, zoomBtn]);
  const count = el("span", { class: "fr-count" });
  const lines = el("div", { class: "fr-lines" });
  const narration = el("p", { class: "fr-narration" });
  // The current step sits in a strip of fixed height at the top of the frame: beside the
  // picture, so it can be read while watching, and outside the part that scrolls when the
  // picture is shown at full size. The height is fixed so the picture never jumps.
  const caption = el("div", { class: "fr-caption", "aria-live": "polite" }, [count, lines, narration]);
  const frame = el("div", { class: "fr-frame" }, [caption, viewport]);

  const button = (cls: string, label: string, icon: string, onClick: () => void) => {
    const b = el("button", { class: `fr-btn ${cls}`, type: "button", "aria-label": label, title: label });
    b.innerHTML = icon;
    b.addEventListener("click", onClick);
    return b;
  };
  const restartBtn = button("", "Back to start", ICONS.restart, () => api.goTo(-1));
  const prevBtn = button("", "Previous step", ICONS.prev, () => api.prev());
  const playBtn = button("fr-main", "Play", ICONS.play, () => (playing ? api.pause() : api.play()));
  const nextBtn = button("", "Next step", ICONS.next, () => api.next());
  const scrub = el("input", { class: "fr-scrub", type: "range", min: "0", max: "0", step: "1", "aria-label": "Position in flow" });
  const speedSel = el("select", { class: "fr-speed", "aria-label": "Playback speed" });
  for (const s of [0.5, 1, 1.5, 2]) {
    const o = el("option", { value: String(s) }, [`${s}×`]);
    if (s === 1) o.selected = true;
    speedSel.append(o);
  }
  const controls = el("div", { class: "fr-controls" }, [restartBtn, prevBtn, playBtn, nextBtn, scrub, speedSel]);
  const branches = el("div", { class: "fr-branches" });
  const outline = el("ol", { class: "fr-outline", "aria-label": "Steps" });
  const views = el("span", { class: "fr-seg fr-views", role: "group", "aria-label": "View" });
  const bar = el("div", { class: "fr-bar" }, [flows, views]);
  // Filled just before the page is printed: every flow as a still. See fillPrint.
  const printBox = el("div", { class: "fr-print" });
  const root = el("div", { class: "fr-player", tabindex: "0" }, [bar, frame, controls, branches, outline, printBox]);
  if (options.outline === false) outline.hidden = true;
  container.replaceChildren(root);

  // ---- sizing --------------------------------------------------------

  /** Fit the whole diagram, or show it at full size and scroll with the action. */
  let sizedFor = "";
  const applyZoom = (force = true) => {
    const svg = stage.querySelector("svg");
    if (!svg || !rendered.width) {
      zoomBtn.hidden = true;
      return;
    }
    const availableWidth = stage.clientWidth;
    const maxHeight = Math.max(280, Math.round(window.innerHeight * 0.58));
    const key = `${availableWidth}x${maxHeight}`;
    if (!force && key === sizedFor) return;
    sizedFor = key;
    // A sequence diagram is read down the page, so only its width has to fit: the rows scroll.
    const tall = view === "sequence";
    const fitWidth = availableWidth > 0 ? availableWidth / rendered.width : 1;
    const fit = tall ? fitWidth : Math.min(fitWidth, maxHeight / rendered.height);
    // Below this scale labels get hard to read, so prefer full size.
    zoomed = fit < 0.98 && (zoomChoice ?? fit < 0.72);
    scale = zoomed ? 1 : Math.min(1, fit);
    svg.style.width = `${Math.floor(rendered.width * scale)}px`;
    stage.style.maxHeight = zoomed || tall ? `${maxHeight}px` : "";
    zoomBtn.hidden = fit >= 0.98;
    zoomBtn.textContent = zoomed ? "Fit all" : "Full size";
    follow();
  };

  /** A sequence diagram scrolled down would lose its column heads: carry them along. */
  const pinHeads = () => {
    stage.querySelector(".fr-seq-head")?.setAttribute("transform", `translate(0 ${round(stage.scrollTop / scale)})`);
  };

  /** In full-size mode, keep the moving token (or the step's nodes) in view. */
  const follow = () => {
    if (!zoomed && view !== "sequence") return;
    let box: [number, number, number, number] | null = null;
    if (pos.p < 1) {
      const track = rendered.tracks.find((t) => t.motion && t.show.step === pos.step);
      if (track?.motion) {
        const [x, y] = pointAt(track.motion, easeInOut(pos.p));
        box = [x, y, x, y];
      }
    }
    const step = path.steps[pos.step];
    if (!box && rendered.focus) box = rendered.focus[pos.step] ?? null;
    else if (!box && step) {
      const ids = new Set<string>();
      for (const a of step.actions) {
        if (a.type === "state") ids.add(a.node);
        else ids.add(a.from).add(a.to);
      }
      const boxes = data.scene.nodes.filter((n) => ids.has(n.id));
      if (boxes.length === 0) return;
      const span = (list: typeof boxes): [number, number, number, number] => [
        Math.min(...list.map((n) => n.x)),
        Math.min(...list.map((n) => n.y)),
        Math.max(...list.map((n) => n.x + n.w)),
        Math.max(...list.map((n) => n.y + n.h)),
      ];
      box = span(boxes);
      if (box[2] - box[0] > stage.clientWidth * 0.7 || box[3] - box[1] > stage.clientHeight * 0.7) {
        // Too far apart to show both ends: favour where the message arrives.
        const last = step.actions[step.actions.length - 1];
        const target = boxes.find((n) => n.id === (last.type === "state" ? last.node : last.to));
        box = span([target ?? boxes[0]]);
      }
    }
    if (!box) return;
    const nudge = (lo: number, hi: number, scroll: number, view: number): number => {
      const margin = Math.min(130, view * 0.25);
      if (lo - margin < scroll) return Math.max(0, lo - margin);
      if (hi + margin > scroll + view) return hi + margin - view;
      return scroll;
    };
    stage.scrollLeft = nudge(box[0] * scale, box[2] * scale, stage.scrollLeft, stage.clientWidth);
    stage.scrollTop = nudge(box[1] * scale, box[3] * scale, stage.scrollTop, stage.clientHeight);
  };

  // ---- playback -------------------------------------------------------

  const stop = () => {
    if (raf) cancelAnimationFrame(raf);
    if (timer) clearTimeout(timer);
    raf = 0;
    timer = 0;
  };

  const setPlaying = (value: boolean) => {
    playing = value;
    playBtn.innerHTML = value ? ICONS.pause : ICONS.play;
    const label = value ? "Pause" : "Play";
    playBtn.setAttribute("aria-label", label);
    playBtn.title = label;
  };

  /** How far through its own step's motion a track is, 0..1. */
  const progressOf = (track: Track): number => {
    if (pos.step === track.show.step) return easeInOut(pos.p);
    return comparePos(pos, track.show) < 0 ? 0 : 1;
  };

  const paint = () => {
    rendered.tracks.forEach((track, i) => {
      const node = trackEls[i];
      if (!node) return;
      const visible = isVisible(track, pos);
      node.style.opacity = visible ? "1" : "0";
      if (!visible && pos.step !== track.show.step) return;
      if (track.motion) {
        const [x, y] = pointAt(track.motion, progressOf(track));
        node.setAttribute("transform", `translate(${round(x)} ${round(y)})`);
      }
      if (track.dash) {
        const p = progressOf(track);
        node.setAttribute("stroke-dashoffset", String(round(track.dash[0] + (track.dash[1] - track.dash[0]) * p)));
      }
    });
    scrub.value = String(Math.round((pos.step + pos.p) * SCRUB_UNITS));
    follow();
    if (pos.step !== shownStep) describe();
  };

  /** Refresh everything that only changes when the step does. */
  const describe = () => {
    shownStep = pos.step;
    const total = path.steps.length;
    const step = path.steps[pos.step];
    const flow = data.diagram.flows[flowIndex];
    if (step) {
      count.textContent = `${pos.step + 1} / ${total}`;
      const captions = stepCaptions(step, data.diagram);
      lines.replaceChildren(...captions.map((text) => el("div", {}, [text])));
      narration.textContent = step.narration ?? "";
      // The strip cuts long text short; the whole of it is here and in the list below.
      caption.title = [captions.join(" · "), step.narration ?? ""].filter(Boolean).join("\n");
    } else if (flow) {
      count.textContent = `0 / ${total}`;
      caption.title = "";
      lines.replaceChildren(el("div", {}, [flow.name]));
      narration.textContent = total ? "Press play, or step through with the arrow keys." : "This flow has no steps yet.";
    } else {
      count.textContent = "";
      caption.title = "";
      lines.replaceChildren();
      narration.textContent = "";
    }
    restartBtn.disabled = prevBtn.disabled = pos.step < 0;
    nextBtn.disabled = pos.step >= total - 1;
    playBtn.disabled = total === 0;

    let current: HTMLElement | null = null;
    outline.querySelectorAll<HTMLElement>(".fr-step").forEach((row) => {
      const i = Number(row.dataset.step);
      row.classList.toggle("fr-done", i < pos.step);
      if (i === pos.step) {
        row.setAttribute("aria-current", "step");
        current = row;
      } else row.removeAttribute("aria-current");
    });
    if (current) {
      // Scroll the list itself, never the page.
      const row = current as HTMLElement;
      const top = row.offsetTop;
      if (top < outline.scrollTop + 8) outline.scrollTop = Math.max(0, top - 30);
      else if (top + row.offsetHeight > outline.scrollTop + outline.clientHeight) {
        outline.scrollTop = top + row.offsetHeight - outline.clientHeight + 8;
      }
    } else outline.scrollTop = 0;

    options.onStep?.({ flow: flowIndex, step: pos.step, line: step?.line ?? null, path });
  };

  const afterStep = () => {
    if (!playing) return;
    if (pos.step >= path.steps.length - 1) {
      setPlaying(false);
      return;
    }
    timer = window.setTimeout(advance, rendered.timing[pos.step].hold / speed);
  };

  const advance = () => {
    stop();
    if (pos.step >= path.steps.length - 1) {
      setPlaying(false);
      return;
    }
    const step = pos.step + 1;
    const duration = reducedMotion() ? 0 : rendered.timing[step].travel / speed;
    if (duration <= 0) {
      pos = { step, p: 1 };
      paint();
      afterStep();
      return;
    }
    const started = performance.now();
    pos = { step, p: 0 };
    paint();
    const tick = (now: number) => {
      if (destroyed) return;
      const p = Math.min(1, (now - started) / duration);
      pos = { step, p };
      paint();
      if (p < 1) raf = requestAnimationFrame(tick);
      else {
        raf = 0;
        afterStep();
      }
    };
    raf = requestAnimationFrame(tick);
  };

  // ---- structure ------------------------------------------------------

  /** Recompute the path for the current flow and choices, and redraw. */
  const rebuild = () => {
    const flow = data.diagram.flows[flowIndex];
    path = flow ? linearize(flow, choices[flowIndex] ?? {}) : { steps: [], branches: [] };
    if (data.scene.nodes.length === 0) {
      rendered = { svg: "", width: 0, height: 0, tracks: [], timing: [] };
      stage.replaceChildren(el("div", { class: "fr-empty" }, ["Nothing to draw yet. Add a node, like `api: API Gateway`."]));
      trackEls = [];
    } else {
      rendered =
        view === "sequence" && flow
          ? renderSequence(data.diagram, path.steps, { uid, theme: "inherit", flow })
          : render(data.scene, data.diagram, path.steps, { uid, theme: "inherit" });
      stage.innerHTML = rendered.svg;
      trackEls = rendered.tracks.map((t) => stage.querySelector<SVGElement>(`#${t.id}`));
    }
    stage.classList.toggle("fr-tall", view === "sequence");
    pos = { step: Math.min(pos.step, path.steps.length - 1), p: 1 };
    scrub.max = String(path.steps.length * SCRUB_UNITS);

    flows.replaceChildren(
      ...data.diagram.flows.map((f, i) => {
        const tab = el("button", { class: "fr-flow", type: "button", role: "tab", "aria-selected": String(i === flowIndex) }, [f.name]);
        tab.addEventListener("click", () => selectFlow(i));
        return tab;
      }),
    );
    flows.hidden = data.diagram.flows.length < 2;
    views.replaceChildren(
      ...(["diagram", "sequence"] as const).map((name) => {
        const option = el("button", { type: "button", "aria-pressed": String(name === view) }, [name === "diagram" ? "Diagram" : "Sequence"]);
        option.addEventListener("click", () => setView(name));
        return option;
      }),
    );
    views.hidden = data.diagram.flows.length === 0 || data.scene.nodes.length === 0;
    bar.hidden = flows.hidden && views.hidden;

    branches.replaceChildren(
      ...path.branches.map((b) => {
        const seg = el("span", { class: "fr-seg", role: "group", "data-branch": b.id });
        b.cases.forEach((name, k) => {
          const option = el("button", { type: "button", "aria-pressed": String(k === b.chosen) }, [name]);
          option.addEventListener("click", () => choose(b.id, k));
          seg.append(option);
        });
        return el("div", { class: "fr-branch" }, [
          el("span", { class: "fr-branch-title" }, [b.title ?? "Branch"]),
          seg,
        ]);
      }),
    );
    branches.hidden = path.branches.length === 0;

    const rows: HTMLElement[] = [];
    path.steps.forEach((step, i) => {
      for (const b of path.branches) {
        if (b.atStep === i) {
          rows.push(el("li", { class: "fr-case" }, [`${b.title ? b.title + ": " : ""}${b.cases[b.chosen]}`]));
        }
      }
      const row = el("button", { class: "fr-step", type: "button", "data-step": String(i) }, [
        el("span", {}, [String(i + 1)]),
        el("span", {}, [stepCaptions(step, data.diagram).join("  ·  ")]),
      ]);
      row.addEventListener("click", () => api.goTo(i));
      rows.push(el("li", {}, [row]));
    });
    outline.replaceChildren(...rows);

    shownStep = Number.NaN;
    applyZoom();
    paint();
    pinHeads();
  };

  /** Show the same flow, at the same step, the other way. */
  const setView = (next: PlayerView) => {
    if (next === view) return;
    stop();
    setPlaying(false);
    view = next;
    zoomChoice = null;
    stage.scrollTop = stage.scrollLeft = 0;
    rebuild();
    views.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  };

  /** Printing: a player prints as whatever frame it happens to be on, which says little.
   *  So just before the page prints, every flow is drawn as a still with nothing left out:
   *  numbered steps and their text, in the view and the cases the reader has chosen. On
   *  paper those replace the player. */
  const fillPrint = () => {
    if (destroyed || data.scene.nodes.length === 0) return;
    const stills = data.diagram.flows.map((flow, i) => {
      const route = i === flowIndex ? path : linearize(flow, choices[i] ?? {});
      const common = {
        uid: `${uid}p${i}`,
        theme: "light",
        title: data.diagram.title,
        subtitle: [flow.name, ...route.branches.map((b) => b.cases[b.chosen])].join(" · "),
      } as const;
      return view === "sequence"
        ? sequenceSvg(data.diagram, route, { ...common, flow })
        : staticSvg(data.scene, data.diagram, route, common);
    });
    if (stills.length === 0) {
      stills.push(render(data.scene, data.diagram, [], { uid: `${uid}p`, theme: "light", header: { title: data.diagram.title } }).svg);
    }
    printBox.innerHTML = stills.join("");
  };
  const clearPrint = () => printBox.replaceChildren();

  const selectFlow = (index: number) => {
    if (index === flowIndex) return;
    stop();
    setPlaying(false);
    flowIndex = index;
    pos = { step: -1, p: 1 };
    rebuild();
    flows.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  };

  /** Switch case at a branch point, then show where the new route leads. */
  const choose = (branchId: string, caseIndex: number) => {
    stop();
    const mine = (choices[flowIndex] ??= {});
    mine[branchId] = caseIndex;
    const before = linearize(data.diagram.flows[flowIndex], mine).branches.find((b) => b.id === branchId);
    pos = { step: (before?.atStep ?? 0) - 1, p: 1 };
    rebuild();
    // The pressed button was just re-created; keep keyboard focus on its successor.
    branches.querySelector<HTMLElement>(`[data-branch="${branchId}"] [aria-pressed="true"]`)?.focus();
    advance();
  };

  // ---- input ----------------------------------------------------------

  zoomBtn.addEventListener("click", () => {
    zoomChoice = !zoomed;
    applyZoom();
  });
  stage.addEventListener("scroll", pinHeads);
  window.addEventListener("beforeprint", fillPrint);
  window.addEventListener("afterprint", clearPrint);
  const onResize = () => applyZoom(false);
  const resizeWatch = typeof ResizeObserver === "function" ? new ResizeObserver(onResize) : null;
  resizeWatch?.observe(stage);
  window.addEventListener("resize", onResize);

  scrub.addEventListener("input", () => {
    stop();
    setPlaying(false);
    const value = Number(scrub.value) / SCRUB_UNITS;
    const step = Math.ceil(value) - 1;
    pos = { step, p: value - step };
    paint();
  });
  speedSel.addEventListener("change", () => {
    speed = Number(speedSel.value) || 1;
  });
  root.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    if (target.tagName === "SELECT" || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowRight") api.next();
    else if (event.key === "ArrowLeft") api.prev();
    else if (event.key === "Home") api.goTo(-1);
    else if (event.key === " " && target.tagName !== "BUTTON") playing ? api.pause() : api.play();
    else return;
    event.preventDefault();
  });

  // ---- public API -----------------------------------------------------

  const api: Player = {
    setData(next, reset = false) {
      stop();
      setPlaying(false);
      data = next;
      if (reset) {
        flowIndex = 0;
        choices = [];
        pos = { step: -1, p: 1 };
        zoomChoice = null;
      }
      flowIndex = Math.min(flowIndex, Math.max(0, data.diagram.flows.length - 1));
      rebuild();
    },
    getState: () => ({ flow: flowIndex, choices: choices.map((c) => ({ ...c })), step: pos.step, view }),
    getPath: () => path,
    play() {
      if (path.steps.length === 0) return;
      if (pos.step >= path.steps.length - 1 && !raf) pos = { step: -1, p: 1 };
      setPlaying(true);
      if (!raf) advance();
    },
    pause() {
      setPlaying(false);
      if (timer) clearTimeout(timer);
      timer = 0;
    },
    next() {
      if (raf) {
        // Mid-step: finish it first, so one press never skips a step unseen.
        stop();
        pos = { step: pos.step, p: 1 };
        paint();
        afterStep();
        return;
      }
      advance();
    },
    prev() {
      stop();
      setPlaying(false);
      pos = { step: Math.max(-1, pos.step - 1), p: 1 };
      paint();
    },
    goTo(step) {
      stop();
      setPlaying(false);
      pos = { step: Math.min(Math.max(-1, step), path.steps.length - 1), p: 1 };
      paint();
    },
    destroy() {
      destroyed = true;
      resizeWatch?.disconnect();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("beforeprint", fillPrint);
      window.removeEventListener("afterprint", clearPrint);
      stop();
      root.remove();
    },
  };

  const start = options.state ?? {};
  flowIndex = Math.min(Math.max(0, start.flow ?? 0), Math.max(0, data.diagram.flows.length - 1));
  choices = (start.choices ?? []).map((c) => ({ ...c }));
  pos = { step: start.step ?? -1, p: 1 };
  view = start.view === "sequence" ? "sequence" : "diagram";
  rebuild();
  if (options.autoplay) api.play();
  return api;
}
