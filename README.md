# Flowreel

Animated architecture diagrams from text. You describe the system once, then
describe flows that play across it: a message travels along a connection, a
node changes state, a request fails half-way. Where a sequence diagram would
stack `alt` blocks, Flowreel gives the viewer a choice of case and plays just
that route.

![Checkout: a declined card](examples/out/checkout/place-order--card-declined.svg)

That image is an SVG animated with CSS. There is no JavaScript in it, so it
plays in a README or anywhere else an image can go.

## The language

```
title Checkout

browser: Browser [actor]
api: API Gateway
orders: Order Service
db: Orders DB [store]
pay: Payment Provider [external]

browser -> api
api -> orders
orders -> db
orders -> pay

flow "Place order" {
  browser -> api: POST /orders
  api -> orders: createOrder
  orders -> db: insert order
  db = pending
  orders -> pay: charge card
    "The order is saved before any money moves."

  branch "Payment result" {
    case "Approved" {
      pay -> orders: approved
      db = paid
    }
    case "Provider times out" {
      pay -x orders: no response in 3s
      orders -> orders: schedule retry
    }
  }
}
```

One statement per line. Blocks open with `{` at the end of a line and close
with `}` on a line of its own.

### The system

| Write | Meaning |
| --- | --- |
| `api: API Gateway` | A node with a label. A bare `api` uses the name as the label. |
| `db: Orders DB [store]` | A node kind: `service` (default), `store`, `queue`, `actor`, `external`. Aliases: `db`, `database`, `cache`, `topic`, `stream`, `user`, `person`, `client`. |
| `api -> orders` | A connection. `a -> b -> c` chains; `a <-> b` has arrows both ways. |
| `api -> orders: HTTPS` | A connection with a permanent label. |
| `group backend: Backend {` | A box around the nodes declared inside. Groups nest. |
| `title Checkout` | Title, used by exports. |
| `direction down` | Layout direction: `right` (default), `down`, `left`, `up`. |
| `# comment` | Ignored to the end of the line. |

Nodes do not have to be declared. Mentioning a name in a connection or a flow
creates it, and a message between two unconnected nodes creates the connection.

### Flows

| Write | Meaning |
| --- | --- |
| `flow "Place order" {` | A named sequence of steps. A diagram can have several. |
| `a -> b: label` | A message. A reply `b -> a` travels back along the same connection. |
| `a --> b: label` | An asynchronous message (dashed). |
| `a -x b: label` | A message that fails before it arrives. |
| `a -> a: label` | Work a node does on its own. |
| `db = pending` | Marks a node with a state. It stays until the node's state changes again; `db =` clears it. |
| `note Waits 30 seconds` | A step that only shows text. |
| `"Why this matters."` | A quoted line on its own adds an explanation to the step above it. |
| `par {` | The steps inside happen at the same time, as one step. |
| `branch "Result" {` | A point where the flow can go different ways. |
| `case "Approved" {` | One of those ways. Cases can contain further branches. |

Names and labels can be as long as they need to be. A node's name wraps onto
up to three lines and its box grows taller; a label wraps the same way.

## Two views, and paper

The player draws a flow two ways, and the viewer switches between them with
the Diagram and Sequence buttons.

- **Diagram** is the system as you drew it, with the flow playing across it.
  It shows where things are.
- **Sequence** is the same steps as a sequence diagram: a column for each node
  the flow uses, in the order they first appear, and the steps down the page.
  It shows what happens in what order, and every label is on the page at once.
  The columns allow for every case of the flow, so they hold still when the
  viewer picks another case.

![Checkout as a sequence](examples/out/checkout/sequence.svg)

Printing a page with a player on it prints stills in place of the player: one
for each flow, in the view and with the cases the reader has chosen. The
diagram view prints as the system with numbered steps and a legend, the
sequence view as the sequence diagram. Both write every step and its
explanation out in full.

## Use it

```bash
npm install
```

```bash
npm run build
```

### Playground

Open `dist/playground.html` in a browser. It is one self-contained file: an
editor on the left, the playing diagram on the right. The line being played is
marked in the source, problems are listed with their line as you type, and the
Export menu copies or saves the current route as SVG or the whole diagram as a
standalone page.

### Command line

```bash
node dist/cli.js check examples/checkout.reel
```

Lists the flows and every route through them, with the `--path` code for each.

```bash
node dist/cli.js html examples/checkout.reel -o checkout.html
```

Writes an interactive page (about 45 KB plus the diagram) with flow tabs, both
views, a case chooser at each branch point, play, step, scrub and a step list.

```bash
node dist/cli.js svg examples/checkout.reel --flow "Place order" --path 1 -o declined.svg
```

Writes one route as a looping animated SVG. `--path` gives the case to take at
each branch point in order (`1.0` is the second case, then the first case of the
next branch). Add `--static` for a numbered still with a legend, `--sequence`
to draw the route as a sequence diagram (playing, or a still with `--static`),
`--all` to write every route of every flow into a directory,
`--theme light|dark|auto` and `--speed 1.5`.

### In a web page

```html
<pre class="flowreel">
browser -> api
flow "Hello" {
  browser -> api: GET /
  api -> browser: 200 OK
}
</pre>
<script src="dist/flowreel.browser.js"></script>
```

Every `pre.flowreel` (and `code.language-flowreel`) becomes a player. For
manual control: `Flowreel.mount(element, source)`. To open in the sequence
view: `Flowreel.mount(element, source, { state: { view: "sequence" } })`.

### As a library

```js
import { compile, linearize, animatedSvg } from "flowreel";

const result = await compile(source);
if (result.ok) {
  const path = linearize(result.diagram.flows[0], { b0: 1 }); // second case of the first branch
  const svg = animatedSvg(result.scene, result.diagram, path);
}
```

`sequenceSvg(result.diagram, path, { flow })` gives the same route as a sequence
diagram: a still, or self-playing with `animated: true`. `staticSvg` gives the
numbered still.

`compile` never throws on bad input; it returns `{ ok: false, diagnostics }`
with a message and line number for each problem.

## How it works

```
source ──parse──▶ syntax tree ──build──▶ diagram ──layout──▶ scene
                                                               │
                         flow + chosen cases ──linearize──▶ path
                                                               │
                                              render(scene, path)
                                                               │
                                         SVG + timeline of tracks
                                          │                    │
                                 player (JavaScript)   export (CSS keyframes)
```

- **Layout happens once, for everything.** Every node and every connection any
  flow uses are placed before anything plays ([ELK](https://github.com/kieler/elkjs) does the placement).
  Steps only reveal and highlight, so nothing ever moves under the viewer.
- **A flow is a tree; a path is a line.** Choosing a case at each branch point
  turns the tree into a plain list of steps. The player, both views, the
  animated export and the still exports all work from that list.
- **Position is `(step, progress)`.** Each animated element is a *track* that
  knows the position where it appears and disappears. The player maps a position
  to styles on every frame, which is why scrubbing and stepping backwards work.
  The exporter maps the same positions to keyframe percentages, so both agree.
- **Text is measured without a browser**, from a character-width table, so the
  command line and the browser produce the same layout.

| File | Role |
| --- | --- |
| `src/parser.ts` | Source to syntax tree, with diagnostics |
| `src/model.ts` | Name resolution, edges, flow trees |
| `src/paths.ts` | Branch choices to a list of steps |
| `src/layout.ts` | Diagram to positioned scene |
| `src/render.ts` | Scene and steps to SVG and tracks |
| `src/sequence.ts` | Steps to a sequence diagram, as SVG and tracks. Needs no layout engine |
| `src/player.ts` | Interactive player |
| `src/export.ts` | Animated and still SVG, of either view |
| `src/html.ts`, `src/cli.ts`, `src/browser.ts` | Standalone page, command line, script-tag bundle |
| `src/playground/` | The live editor |

## Develop

```bash
npm test
```

Unit tests for the parser, the model, paths and rendering.

```bash
npm run smoke
```

Drives the built playground and an exported page in headless Chromium (needs
Playwright available to Node).

```bash
npm run examples
```

Re-renders `examples/out/`.

## Not there yet

- GIF and MP4 export. The animated SVG covers READMEs and docs; video would
  need a headless browser to record frames.
- Wrapping for the last few things that are still cut short when they are too
  long: a state badge, a group's name, and one word wider than its box.
- Groups in the sequence view. The columns are the nodes alone.
- Manual positioning, icons and custom colours per node.
- Messages to or from a group, and a camera that zooms into one.
- Editor integrations (VS Code preview, Markdown plugins for docs sites).
