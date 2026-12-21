#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { standaloneHtml } from "./html.ts";
import { allPaths, animatedSvg, compile, decodePath, linearize, sequenceSvg, staticSvg, type Compiled, type FlowDef, type Path } from "./index.ts";
import type { ThemeChoice } from "./theme.ts";

const HELP = `flowreel: animated architecture diagrams from text

Usage
  flowreel html  <file> [-o out.html]     Interactive page with the player
  flowreel svg   <file> [-o out.svg]      Self-playing animated SVG of one path
  flowreel check <file>                   Report problems and list flows

Options for svg
  --flow <name|number>   Which flow (default: the first)
  --path <n.n.n>         Case to take at each branch point, e.g. 1.0 (default: first cases)
  --all                  Write every path of every flow into a directory (-o names it)
  --static               Numbered still image with a legend instead of animation
  --sequence             Draw the path as a sequence diagram: playing, or a still with --static
  --theme <auto|light|dark>   Colours (default: auto, follows the viewer)
  --speed <number>       Playback speed multiplier (default: 1)
`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "flow"
  );
}

async function load(file: string): Promise<Compiled> {
  let source: string;
  try {
    source = readFileSync(file, "utf8");
  } catch {
    fail(`Cannot read ${file}`);
  }
  const result = await compile(source);
  if (!result.ok) {
    for (const d of result.diagnostics) console.error(`${file}:${d.line}: ${d.message}`);
    fail(`\n${result.diagnostics.length} problem${result.diagnostics.length === 1 ? "" : "s"} found.`);
  }
  return { diagram: result.diagram, scene: result.scene };
}

async function main() {
  const args = process.argv.slice(2);
  const flags: Record<string, string | true> = {};
  const positional: string[] = [];
  const takesValue = new Set(["o", "out", "flow", "path", "theme", "speed"]);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith("-") && arg.length > 1) {
      const name = arg.replace(/^-+/, "");
      if (takesValue.has(name)) {
        if (i + 1 >= args.length) fail(`Option ${arg} needs a value.`);
        flags[name] = args[++i];
      } else flags[name] = true;
    } else positional.push(arg);
  }
  const [command, file] = positional;
  if (!command || flags.help || flags.h || command === "help") {
    console.log(HELP);
    return;
  }
  if (!["html", "svg", "check"].includes(command)) fail(`Unknown command "${command}".\n\n${HELP}`);
  if (!file) fail(`Give a diagram file, e.g. flowreel ${command} system.reel`);

  const compiled = await load(file);
  const { diagram, scene } = compiled;
  const stem = join(dirname(file), basename(file, extname(file)));
  const out = (flags.o ?? flags.out) as string | undefined;

  if (command === "check") {
    console.log(`${file}: ok. ${diagram.nodes.length} nodes, ${diagram.edges.length} connections.`);
    diagram.flows.forEach((flow, i) => {
      const paths = allPaths(flow);
      console.log(`  flow ${i + 1}: "${flow.name}", ${paths.length} path${paths.length === 1 ? "" : "s"}`);
      for (const p of paths) {
        const path = linearize(flow, p.choices);
        const code = path.branches.map((b) => b.chosen).join(".");
        console.log(`    ${code ? `--path ${code}  ` : ""}${p.names.join(" / ") || "(no branches)"}: ${path.steps.length} steps`);
      }
    });
    return;
  }

  if (command === "html") {
    const here = dirname(fileURLToPath(import.meta.url));
    let player: string;
    try {
      player = readFileSync(join(here, "player.global.js"), "utf8");
    } catch {
      fail("The player bundle is missing. Run `npm run build` first.");
    }
    const target = out ?? `${stem}.html`;
    writeFileSync(target, standaloneHtml(compiled, player));
    console.log(`Wrote ${target}`);
    return;
  }

  if (diagram.flows.length === 0) fail(`${file} has no flows to animate. Add a \`flow "Name" { ... }\` block.`);
  const theme = (flags.theme ?? "auto") as ThemeChoice;
  if (!["auto", "light", "dark"].includes(theme)) fail("--theme must be auto, light or dark.");
  const speed = flags.speed ? Number(flags.speed) : 1;
  if (!(speed > 0)) fail("--speed must be a positive number.");
  const draw = (flow: FlowDef, path: Path, subtitle: string): string => {
    const options = { theme, speed, subtitle };
    if (flags.sequence) return sequenceSvg(diagram, path, { ...options, flow, animated: !flags.static });
    return (flags.static ? staticSvg : animatedSvg)(scene, diagram, path, options);
  };

  if (flags.all) {
    const dir = out ?? `${stem}-flows`;
    mkdirSync(dir, { recursive: true });
    for (const flow of diagram.flows) {
      for (const p of allPaths(flow)) {
        const name = [flow.name, ...p.names].map(slug).join("--") + ".svg";
        const subtitle = [flow.name, ...p.names].join(" · ");
        writeFileSync(join(dir, name), draw(flow, linearize(flow, p.choices), subtitle));
        console.log(`Wrote ${join(dir, name)}`);
      }
    }
    return;
  }

  let flow = diagram.flows[0];
  if (typeof flags.flow === "string") {
    const wanted = flags.flow;
    const byName = diagram.flows.find((f) => f.name.toLowerCase() === wanted.toLowerCase());
    const byNumber = /^\d+$/.test(wanted) ? diagram.flows[Number(wanted) - 1] : undefined;
    flow = byName ?? byNumber ?? fail(`No flow "${wanted}". Flows: ${diagram.flows.map((f) => `"${f.name}"`).join(", ")}`);
  }
  const choices = typeof flags.path === "string" ? decodePath(flow, flags.path) : {};
  const path = linearize(flow, choices);
  const subtitle = [flow.name, ...path.branches.map((b) => b.cases[b.chosen])].join(" · ");
  const target = out ?? `${stem}.svg`;
  writeFileSync(resolve(target), draw(flow, path, subtitle));
  console.log(`Wrote ${target} (${path.steps.length} steps: ${subtitle})`);
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
