// A single self-contained HTML page: the compiled diagram plus the player.
// Layout already happened, so the page carries no compiler and no layout engine.

import type { Compiled } from "./index.ts";
import { escapeXml } from "./text.ts";
import { FONT_STACK, themeVars } from "./theme.ts";

export function standaloneHtml(compiled: Compiled, playerScript: string, options: { title?: string } = {}): string {
  const title = options.title ?? compiled.diagram.title ?? "Flowreel diagram";
  // JSON inside <script>: neutralise anything that could end the element.
  const data = JSON.stringify(compiled).replace(/</g, "\\u003c");
  const script = playerScript.replace(/<\/script/gi, "<\\/script");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeXml(title)}</title>
<style>
:root{${themeVars("light")};color-scheme:light}
@media (prefers-color-scheme:dark){:root{${themeVars("dark")};color-scheme:dark}}
html,body{margin:0}
body{background:var(--fr-surface);color:var(--fr-ink);font:15px/1.5 ${FONT_STACK}}
main{max-width:1180px;margin:0 auto;padding:28px 20px 40px}
h1{font-size:22px;line-height:1.2;margin:0 0 18px;text-wrap:balance}
</style>
</head>
<body>
<main>
<h1>${escapeXml(title)}</h1>
<div id="diagram"></div>
</main>
<script>${script}</script>
<script>FlowreelPlayer.createPlayer(document.getElementById("diagram"), ${data});</script>
</body>
</html>
`;
}
