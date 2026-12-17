import cacheExample from "../../examples/cache.reel";
import checkoutExample from "../../examples/checkout.reel";
import pipelineExample from "../../examples/pipeline.reel";
import { standaloneHtml } from "../html.ts";
import { animatedSvg, compile, staticSvg, type Compiled, type Diagnostic } from "../index.ts";
import { createPlayer, type Player, type PlayerState } from "../player.ts";
import { highlightLine } from "./highlight.ts";

const EXAMPLES = [
  { name: "Checkout with payment outcomes", source: checkoutExample },
  { name: "Cache-aside read path", source: cacheExample },
  { name: "Video upload pipeline", source: pipelineExample },
];
const STORAGE_KEY = "flowreel:source";

interface Saved {
  source?: string;
  state?: Partial<PlayerState>;
}

interface Downloads {
  save(request: { filename: string; data: string }): Promise<unknown>;
}
interface Host {
  use?: (name: string) => Promise<unknown>;
  hot?: {
    data?: Saved;
    ready?: (start: (data: Saved) => void) => void;
    snapshot?: (get: () => Saved) => void;
  };
}
const host = (window as { claude?: Host }).claude;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const editor = $<HTMLTextAreaElement>("source");
const backdrop = $<HTMLElement>("backdrop");
const problems = $<HTMLElement>("problems");
const playerHost = $<HTMLElement>("player");
const exampleSelect = $<HTMLSelectElement>("example");
const status = $<HTMLElement>("status");

let player: Player | null = null;
let good: { source: string; compiled: Compiled } | null = null;
let diagnostics: Diagnostic[] = [];
let currentLine: number | null = null;
let compileRun = 0;
let compileTimer = 0;

// ---- editor backdrop: colours, line numbers, error and playhead marks ----

function drawBackdrop(): void {
  const errorLines = new Set(diagnostics.map((d) => d.line));
  const inSync = good?.source === editor.value;
  backdrop.innerHTML = editor.value
    .split("\n")
    .map((line, i) => {
      const n = i + 1;
      const cls = errorLines.has(n) ? " is-error" : inSync && n === currentLine ? " is-current" : "";
      return `<div class="line${cls}">${highlightLine(line) || " "}</div>`;
    })
    .join("");
  syncScroll();
}

function syncScroll(): void {
  backdrop.scrollTop = editor.scrollTop;
  backdrop.scrollLeft = editor.scrollLeft;
}

function showProblems(): void {
  problems.replaceChildren();
  problems.hidden = diagnostics.length === 0;
  if (diagnostics.length === 0) return;
  const head = document.createElement("p");
  head.textContent =
    `${diagnostics.length} problem${diagnostics.length === 1 ? "" : "s"}. ` +
    (good ? "The diagram shows the last version that worked." : "");
  problems.append(head);
  for (const d of diagnostics) {
    const item = document.createElement("button");
    item.type = "button";
    const where = document.createElement("b");
    where.textContent = `Line ${d.line}`;
    item.append(where, ` ${d.message.replace(/`/g, "")}`);
    item.addEventListener("click", () => selectLine(d.line));
    problems.append(item);
  }
}

function selectLine(line: number): void {
  const lines = editor.value.split("\n");
  let start = 0;
  for (let i = 0; i < line - 1 && i < lines.length; i++) start += lines[i].length + 1;
  editor.focus();
  editor.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
  const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 20;
  editor.scrollTop = Math.max(0, (line - 4) * lineHeight);
}

// ---- compile and show ----------------------------------------------------

async function update(firstState?: Partial<PlayerState>, autoplay = false, reset = false): Promise<void> {
  const run = ++compileRun;
  const source = editor.value;
  const result = await compile(source);
  if (run !== compileRun) return;
  if (result.ok) {
    diagnostics = [];
    good = { source, compiled: { diagram: result.diagram, scene: result.scene } };
    if (player) player.setData(good.compiled, reset);
    else {
      player = createPlayer(playerHost, good.compiled, {
        state: firstState,
        autoplay,
        onStep: (event) => {
          currentLine = event.line;
          drawBackdrop();
        },
      });
    }
  } else {
    diagnostics = result.diagnostics;
  }
  showProblems();
  drawBackdrop();
}

function scheduleUpdate(): void {
  clearTimeout(compileTimer);
  compileTimer = window.setTimeout(() => {
    // Nothing to do if this exact text is already what the diagram shows.
    if (good?.source === editor.value && diagnostics.length === 0) return;
    void update();
  }, 180);
}

/** Replace text through the browser's editing path so undo still works. */
function insertText(text: string): void {
  editor.focus();
  if (!document.execCommand?.("insertText", false, text)) {
    editor.setRangeText(text, editor.selectionStart, editor.selectionEnd, "end");
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

editor.addEventListener("input", () => {
  drawBackdrop();
  scheduleUpdate();
  try {
    localStorage.setItem(STORAGE_KEY, editor.value);
  } catch {
    // Storage can be unavailable; the draft just isn't remembered.
  }
});
editor.addEventListener("scroll", syncScroll);
editor.addEventListener("keydown", (event) => {
  if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    insertText("  ");
  } else if (event.key === "Enter" && !event.isComposing) {
    const before = editor.value.slice(0, editor.selectionStart);
    const line = before.slice(before.lastIndexOf("\n") + 1);
    const indent = /^\s*/.exec(line)![0] + (line.trimEnd().endsWith("{") ? "  " : "");
    event.preventDefault();
    insertText("\n" + indent);
  }
});

EXAMPLES.forEach((example, i) => exampleSelect.add(new Option(example.name, String(i))));
exampleSelect.addEventListener("change", () => {
  const example = EXAMPLES[Number(exampleSelect.value)];
  if (!example) return;
  editor.focus();
  editor.select();
  insertText(example.source);
  editor.setSelectionRange(0, 0);
  editor.scrollTop = 0;
  clearTimeout(compileTimer);
  void update(undefined, false, true).then(() => player?.play());
});

// ---- export --------------------------------------------------------------

let statusTimer = 0;
function say(message: string): void {
  status.textContent = message;
  clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => (status.textContent = ""), 5000);
}

function currentExport(kind: string): { filename: string; text: string } | null {
  if (!good || !player) {
    say("Fix the problems in the source first.");
    return null;
  }
  const { diagram, scene } = good.compiled;
  const stem = (diagram.title ?? "diagram").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "diagram";
  if (kind === "html") {
    return { filename: `${stem}.html`, text: standaloneHtml(good.compiled, __PLAYER_JS__) };
  }
  const flow = diagram.flows[player.getState().flow];
  if (!flow) {
    say("Add a flow to export an animation.");
    return null;
  }
  const path = player.getPath();
  const subtitle = [flow.name, ...path.branches.map((b) => b.cases[b.chosen])].join(" · ");
  const text = (kind === "static" ? staticSvg : animatedSvg)(scene, diagram, path, { subtitle });
  return { filename: `${stem}${kind === "static" ? "-steps" : ""}.svg`, text };
}

const size = (text: string) => `${Math.max(1, Math.round(text.length / 1024))} KB`;

let downloads: Downloads | null = null;
const canAnchorDownload = !host;
if (host?.use) {
  void host.use("downloads").then((ns) => {
    downloads = (ns as Downloads | null) ?? null;
    if (downloads) document.body.classList.add("can-save");
  });
} else document.body.classList.add("can-save");

document.querySelectorAll<HTMLButtonElement>("[data-export]").forEach((button) => {
  button.addEventListener("click", async () => {
    const [action, kind] = button.dataset.export!.split(":");
    const file = currentExport(kind);
    if (!file) return;
    try {
      if (action === "copy") {
        await navigator.clipboard.writeText(file.text);
        say(`Copied ${file.filename} (${size(file.text)}).`);
      } else if (downloads) {
        await downloads.save({ filename: file.filename, data: file.text });
        say(`Saved ${file.filename}.`);
      } else if (canAnchorDownload) {
        const url = URL.createObjectURL(new Blob([file.text], { type: kind === "html" ? "text/html" : "image/svg+xml" }));
        const link = Object.assign(document.createElement("a"), { href: url, download: file.filename });
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        say(`Saved ${file.filename}.`);
      }
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === "declined") say("Save cancelled.");
      else say(action === "copy" ? "Could not copy here. Select the source and copy it instead." : "Could not save the file here.");
    }
    button.closest("details")?.removeAttribute("open");
  });
});

document.addEventListener("click", (event) => {
  document.querySelectorAll<HTMLDetailsElement>("details.menu[open]").forEach((menu) => {
    if (!menu.contains(event.target as Node)) menu.open = false;
  });
});

// ---- start ---------------------------------------------------------------

function start(saved: Saved): void {
  let source = saved.source;
  let restored = source !== undefined;
  if (source === undefined) {
    try {
      const draft = localStorage.getItem(STORAGE_KEY);
      if (draft && draft.trim()) {
        source = draft;
        restored = true;
      }
    } catch {
      // No stored draft available.
    }
  }
  editor.value = source ?? EXAMPLES[0].source;
  const match = EXAMPLES.findIndex((e) => e.source === editor.value);
  exampleSelect.value = match >= 0 ? String(match) : "";
  drawBackdrop();
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  void update(saved.state, !restored && !calm);
  host?.hot?.snapshot?.(() => ({ source: editor.value, state: player?.getState() }));
}

if (host?.hot?.ready) host.hot.ready(start);
else start(host?.hot?.data ?? {});
