// Renders every path of every example into examples/out/ (used by the README).
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(root, "dist/cli.js");
for (const file of readdirSync(join(root, "examples")).filter((f) => f.endsWith(".reel"))) {
  const stem = file.replace(/\.reel$/, "");
  const out = join(root, "examples/out", stem);
  execFileSync("node", [cli, "svg", join(root, "examples", file), "--all", "-o", out], { stdio: "inherit" });
  execFileSync("node", [cli, "svg", join(root, "examples", file), "--static", "-o", join(out, "steps.svg")], { stdio: "inherit" });
  execFileSync("node", [cli, "svg", join(root, "examples", file), "--sequence", "--static", "-o", join(out, "sequence.svg")], { stdio: "inherit" });
  execFileSync("node", [cli, "html", join(root, "examples", file), "-o", join(out, "index.html")], { stdio: "inherit" });
}
