// Builds everything in dist/:
//   flowreel.js            library (ESM, for Node and bundlers)
//   cli.js                 the `flowreel` command
//   player.global.js       the player alone (what exported pages embed)
//   flowreel.browser.js    compiler + player for a <script> tag
//   playground.html        the live editor, fully self-contained
//   playground.cdn.html    the live editor, loading the layout engine from a CDN
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => join(root, "src", p);
const dist = (p) => join(root, "dist", p);
mkdirSync(dist(""), { recursive: true });

const shared = { bundle: true, logLevel: "warning", target: "es2020", legalComments: "none" };

await build({ ...shared, entryPoints: [src("index.ts")], outfile: dist("flowreel.js"), format: "esm", platform: "neutral", external: ["elkjs"] });
await build({ ...shared, entryPoints: [src("cli.ts")], outfile: dist("cli.js"), format: "esm", platform: "node", external: ["elkjs"] });
await build({ ...shared, entryPoints: [src("player.ts")], outfile: dist("player.global.js"), format: "iife", globalName: "FlowreelPlayer", minify: true });
await build({ ...shared, entryPoints: [src("browser.ts")], outfile: dist("flowreel.browser.js"), format: "iife", globalName: "Flowreel", minify: true });

const playerJs = readFileSync(dist("player.global.js"), "utf8");
const playground = async (elkFromCdn) => {
  const result = await build({
    ...shared,
    entryPoints: [src("playground/main.ts")],
    write: false,
    format: "iife",
    minify: true,
    loader: { ".reel": "text" },
    define: { __PLAYER_JS__: JSON.stringify(playerJs) },
    alias: elkFromCdn ? { "elkjs/lib/elk.bundled.js": src("playground/elk-global.ts") } : {},
  });
  const inline = (code) => `<script>${code.replace(/<\/script/gi, "<\\/script")}</script>`;
  const elkVersion = createRequire(import.meta.url)("elkjs/package.json").version;
  const scripts =
    (elkFromCdn ? `<script src="https://cdn.jsdelivr.net/npm/elkjs@${elkVersion}/lib/elk.bundled.js"></script>\n` : "") +
    inline(result.outputFiles[0].text);
  // Function replacements, so `$` sequences in the bundled code are left alone.
  return readFileSync(src("playground/index.html"), "utf8")
    .replace("/*CSS*/", () => readFileSync(src("playground/style.css"), "utf8"))
    .replace("<!--SCRIPTS-->", () => scripts);
};
writeFileSync(dist("playground.html"), await playground(false));
writeFileSync(dist("playground.cdn.html"), await playground(true));
console.log("Built dist/");
