import { layout, type Scene } from "./layout.ts";
import { buildDiagram, type Diagram } from "./model.ts";
import { parse, type Diagnostic } from "./parser.ts";

export interface Compiled {
  diagram: Diagram;
  scene: Scene;
}

export type CompileResult =
  | ({ ok: true; diagnostics: [] } & Compiled)
  | { ok: false; diagnostics: Diagnostic[] };

/** Parse, check and lay out a diagram. Never throws for bad input. */
export async function compile(source: string): Promise<CompileResult> {
  const parsed = parse(source);
  const built = buildDiagram(parsed.ast);
  const diagnostics = [...parsed.diagnostics, ...built.diagnostics].sort((a, b) => a.line - b.line);
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  try {
    const scene = await layout(built.diagram);
    return { ok: true, diagnostics: [], diagram: built.diagram, scene };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, diagnostics: [{ message: `Could not lay out the diagram: ${message}`, line: 1 }] };
  }
}

export { parse, type Diagnostic } from "./parser.ts";
export { buildDiagram, type Diagram, type FlowDef, type Action, type NodeKind } from "./model.ts";
export { layout, type Scene } from "./layout.ts";
export { linearize, allPaths, encodePath, decodePath, stepCaptions, type Path, type Step, type Choices } from "./paths.ts";
export { render, isVisible, type Rendered, type Track, type Pos } from "./render.ts";
export { renderSequence, type SequenceOptions } from "./sequence.ts";
export { animatedSvg, staticSvg, sequenceSvg, type ExportOptions, type SequenceExportOptions } from "./export.ts";
