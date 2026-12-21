// Browser bundle: the compiler and the player together, so a page can turn
// diagram source into a playable diagram with one script tag.
//
//   <pre class="flowreel">browser -> api ...</pre>
//   <script src="flowreel.browser.js"></script>

import { compile } from "./index.ts";
import { createPlayer, type Player, type PlayerOptions } from "./player.ts";

export { compile, createPlayer };
export { animatedSvg, staticSvg, sequenceSvg, linearize, allPaths } from "./index.ts";

/** Compile `source` and put a player (or the list of problems) into `target`. */
export async function mount(target: HTMLElement, source: string, options?: PlayerOptions): Promise<Player | null> {
  const result = await compile(source);
  if (result.ok) return createPlayer(target, result, options);
  const list = document.createElement("pre");
  list.style.cssText = "white-space:pre-wrap;color:#cf2b38;font:13px/1.5 ui-monospace,monospace";
  list.textContent = result.diagnostics.map((d) => `Line ${d.line}: ${d.message}`).join("\n");
  target.replaceChildren(list);
  return null;
}

/** Replace every matching element with a player for the source it contains. */
export async function init(selector = "pre.flowreel, code.language-flowreel"): Promise<void> {
  const blocks = Array.from(document.querySelectorAll<HTMLElement>(selector));
  for (const block of blocks) {
    const host = block.matches("code") && block.parentElement?.tagName === "PRE" ? block.parentElement : block;
    const target = document.createElement("div");
    const source = block.textContent ?? "";
    host.replaceWith(target);
    await mount(target, source);
  }
}

if (typeof document !== "undefined") {
  const auto = (globalThis as { FlowreelConfig?: { startOnLoad?: boolean } }).FlowreelConfig?.startOnLoad !== false;
  if (auto) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => void init());
    else void init();
  }
}
