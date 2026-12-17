// End-to-end check of the built playground and an exported page in a real browser.
// Usage: node scripts/smoke.mjs [screenshot-dir]
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shots = process.argv[2] ?? join(tmpdir(), "flowreel-smoke");
mkdirSync(shots, { recursive: true });

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `  (${detail})`}`);
  if (!ok) failures++;
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|net::/.test(m.text()) && errors.push(m.text()));

await page.goto(pathToFileURL(join(root, "dist/playground.html")).href);
await page.waitForSelector(".fr-stage svg");
const count = () => page.textContent(".fr-count");

// Autoplay starts on first load.
await page.waitForFunction(() => !document.querySelector(".fr-count").textContent.startsWith("0 /"), null, { timeout: 5000 });
check("autoplays on first load", true);
await page.click('button[aria-label="Pause"]');
await page.click('button[aria-label="Back to start"]');
check("back to start", (await count()) === "0 / 11", await count());

// Choosing a case rebuilds the path and plays from the branch point.
await page.click('.fr-seg button:has-text("Card declined")');
await page.waitForFunction(() => document.querySelector(".fr-count").textContent === "6 / 10");
check("choosing a case switches path", (await page.textContent(".fr-outline")).includes("402 Payment Required"));
await page.waitForTimeout(1600);

// A token is hidden at rest and the step's label is visible.
const visible = await page.evaluate(() =>
  [...document.querySelectorAll(".fr-stage .fr-t")].filter((n) => n.style.opacity === "1").map((n) => n.getAttribute("class")),
);
check("no token visible at rest", !visible.some((c) => c.includes("fr-token")), visible.join("|"));
check("highlighted edge visible at rest", visible.some((c) => c.includes("fr-hot")));

for (let i = 0; i < 12; i++) {
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(60);
}
await page.waitForTimeout(300);
check("arrow keys reach the last step", (await count()) === "10 / 10", await count());
check("next disabled at the end", await page.isDisabled('button[aria-label="Next step"]'));
await page.click('button[aria-label="Previous step"]');
check("previous step", (await count()) === "9 / 10", await count());
await page.click('.fr-step[data-step="2"]');
check("outline click jumps", (await count()) === "3 / 10", await count());
check("source line follows the step", (await page.textContent(".line.is-current")).includes("orders -> db: insert order"));

// Scrubbing half-way into a step shows the token mid-route.
await page.evaluate(() => {
  const scrub = document.querySelector(".fr-scrub");
  scrub.value = "450";
  scrub.dispatchEvent(new Event("input", { bubbles: true }));
});
const mid = await page.evaluate(() => [...document.querySelectorAll(".fr-stage .fr-token")].some((n) => n.style.opacity === "1"));
check("scrubbing shows a token mid-step", mid && (await count()) === "5 / 10", await count());

// Errors keep the last good diagram and point at the line.
await page.click("#source");
await page.keyboard.press("Control+Home");
await page.keyboard.type("api => orders\n");
await page.waitForSelector("#problems:not([hidden])");
check("problem reported with line", (await page.textContent("#problems")).includes("Line 1"));
check("diagram survives an error", (await page.$$(".fr-stage svg")).length === 1);
await page.screenshot({ path: join(shots, "error.png") });
for (let i = 0; i < 20; i++) await page.keyboard.press("Control+z");
await page.waitForSelector("#problems", { state: "hidden" });
check("problem clears after undo", true);

// Examples.
await page.selectOption("#example", "2");
await page.waitForFunction(() => document.querySelector(".fr-outline").textContent.includes("Creator"));
check("example loads", true);
await page.waitForTimeout(2500);
await page.screenshot({ path: join(shots, "pipeline.png") });
await page.selectOption("#example", "1");
await page.waitForFunction(() => document.querySelector(".fr-outline").textContent.includes("Storefront"));
await page.click('.fr-seg button:has-text("Redis is down")');
await page.waitForTimeout(1500);
await page.screenshot({ path: join(shots, "cache-fail.png") });

// Export.
await page.click("details.menu summary");
await page.click('[data-export="copy:animated"]');
await page.waitForFunction(() => document.querySelector("#status").textContent.includes("Copied"));
const copied = await page.evaluate(() => navigator.clipboard.readText());
check("copies an animated SVG", copied.startsWith("<svg") && copied.includes("@keyframes") && copied.includes("Redis is down"));

// Dark theme and a phone-sized window.
await page.emulateMedia({ colorScheme: "dark" });
await page.screenshot({ path: join(shots, "dark.png") });
await page.emulateMedia({ colorScheme: "light" });
await page.setViewportSize({ width: 390, height: 800 });
await page.waitForTimeout(200);
const sideways = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
check("no sideways page scroll on a phone", !sideways);
await page.screenshot({ path: join(shots, "phone.png") });

// The exported standalone page plays without the compiler.
const out = join(shots, "checkout.html");
execFileSync("node", [join(root, "dist/cli.js"), "html", join(root, "examples/checkout.reel"), "-o", out]);
const exported = await context.newPage();
exported.on("pageerror", (e) => errors.push("exported: " + e.message));
await exported.setViewportSize({ width: 1700, height: 900 });
await exported.goto(pathToFileURL(out).href);
await exported.waitForSelector(".fr-stage svg");
await exported.click('button[aria-label="Play"]');
await exported.waitForFunction(() => document.querySelector(".fr-count").textContent.startsWith("2 /"), null, { timeout: 8000 });
check("exported page plays", true);
await exported.screenshot({ path: join(shots, "exported.png") });

check("no script errors", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
