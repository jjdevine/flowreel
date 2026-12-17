// Source text -> syntax tree.
//
// The language is line-oriented: one statement per line, blocks opened by a
// trailing `{` and closed by a `}` on its own line. Parsing never throws; every
// problem becomes a diagnostic with a line number, and parsing carries on so the
// editor can show all of them at once.

export interface Diagnostic {
  message: string;
  line: number;
}

export type Direction = "right" | "down" | "left" | "up";
export type ArrowKind = "sync" | "async" | "fail";

export interface NodeDecl {
  id: string;
  label: string;
  kind?: string;
  group?: string;
  line: number;
}

export interface GroupDecl {
  id: string;
  label: string;
  parent?: string;
  line: number;
}

export interface EdgeDecl {
  from: string;
  to: string;
  label?: string;
  both: boolean;
  line: number;
}

export interface MessageStmt {
  type: "message";
  from: string;
  to: string;
  label?: string;
  arrow: ArrowKind;
  narration?: string;
  line: number;
}

export interface StateStmt {
  type: "state";
  node: string;
  text: string;
  narration?: string;
  line: number;
}

export interface NoteStmt {
  type: "note";
  text: string;
  narration?: string;
  line: number;
}

export interface ParStmt {
  type: "par";
  items: (MessageStmt | StateStmt)[];
  narration?: string;
  line: number;
}

export interface CaseDecl {
  name: string;
  body: FlowStmt[];
  line: number;
}

export interface BranchStmt {
  type: "branch";
  title?: string;
  cases: CaseDecl[];
  line: number;
}

export type FlowStmt = MessageStmt | StateStmt | NoteStmt | ParStmt | BranchStmt;

export interface FlowDecl {
  name: string;
  body: FlowStmt[];
  line: number;
}

export interface Ast {
  title?: string;
  direction?: Direction;
  nodes: NodeDecl[];
  groups: GroupDecl[];
  edges: EdgeDecl[];
  flows: FlowDecl[];
}

const ID = String.raw`[A-Za-z_][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*`;
const ARROW = String.raw`<->|-->|->|-x(?=\s)`;
const RE_ID = new RegExp(ID, "y");
const RE_ARROW = new RegExp(ARROW, "y");
const RE_CHAIN_START = new RegExp(String.raw`^${ID}\s*(?:${ARROW})`);
const RE_STATE = new RegExp(String.raw`^(${ID})\s*=\s*(.*)$`);
const RE_NODE = new RegExp(String.raw`^(${ID})\s*(?::\s*(.*))?$`);
const RE_ATTRS = /\s*\[([^\]]*)\]\s*$/;
const KEYWORD_GUARD = String.raw`(?!\s*(?::|=|<->|-->|->|-x\s))`;

function keyword(word: string): RegExp {
  return new RegExp(String.raw`^${word}\b${KEYWORD_GUARD}\s*(.*)$`);
}

const RE_TITLE = keyword("title");
const RE_DIRECTION = keyword("direction");
const RE_GROUP = keyword("group");
const RE_FLOW = keyword("flow");
const RE_NOTE = keyword("note");
const RE_PAR = keyword("par");
const RE_BRANCH = keyword("branch");
const RE_CASE = keyword("case");

/** Remove a trailing `# comment`, ignoring `#` inside quotes or glued to a word. */
function stripComment(line: string): string {
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\" && inQuote) {
      i++;
    } else if (ch === '"') {
      inQuote = !inQuote;
    } else if (ch === "#" && !inQuote && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function unquote(text: string): string {
  const t = text.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  return t;
}

interface Chain {
  ids: string[];
  arrows: string[];
  label?: string;
}

function parseChain(text: string): Chain | string {
  const ids: string[] = [];
  const arrows: string[] = [];
  let pos = 0;
  const skip = () => {
    while (pos < text.length && /\s/.test(text[pos])) pos++;
  };
  const readId = (): boolean => {
    RE_ID.lastIndex = pos;
    const m = RE_ID.exec(text);
    if (!m) return false;
    ids.push(m[0]);
    pos = RE_ID.lastIndex;
    return true;
  };
  if (!readId()) return "Expected a node name";
  for (;;) {
    skip();
    RE_ARROW.lastIndex = pos;
    const m = RE_ARROW.exec(text);
    if (!m) break;
    arrows.push(m[0]);
    pos = RE_ARROW.lastIndex;
    skip();
    if (!readId()) return `Expected a node name after \`${m[0]}\``;
  }
  skip();
  if (pos >= text.length) return { ids, arrows };
  if (text[pos] === ":") {
    const label = unquote(text.slice(pos + 1));
    return { ids, arrows, label: label || undefined };
  }
  return `Unexpected \`${text.slice(pos).trim()}\`. Put a \`:\` before the label`;
}

type Context =
  | { type: "root" }
  | { type: "group"; id: string }
  | { type: "flow"; body: FlowStmt[] }
  | { type: "case"; body: FlowStmt[] }
  | { type: "par"; stmt: ParStmt }
  | { type: "branch"; stmt: BranchStmt };

export function parse(source: string): { ast: Ast; diagnostics: Diagnostic[] } {
  const ast: Ast = { nodes: [], groups: [], edges: [], flows: [] };
  const diagnostics: Diagnostic[] = [];
  const stack: (Context & { line: number })[] = [{ type: "root", line: 0 }];
  const lines = source.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const text = stripComment(lines[i]).trim();
    if (!text) continue;
    const ctx = stack[stack.length - 1];
    const error = (message: string) => diagnostics.push({ message, line: lineNo });

    if (text === "}") {
      if (stack.length === 1) error("Unexpected `}`: there is no open block to close");
      else {
        const closed = stack.pop()!;
        if (closed.type === "branch" && closed.stmt.cases.length === 0) {
          diagnostics.push({ message: "A branch needs at least one `case`", line: closed.line });
        }
      }
      continue;
    }

    /** Text between a block keyword and its `{`, or null (with an error) if `{` is missing. */
    const blockHead = (rest: string, what: string): string | null => {
      if (!rest.endsWith("{")) {
        error(`Expected \`{\` at the end of the ${what} line`);
        return null;
      }
      return rest.slice(0, -1).trim();
    };

    if (ctx.type === "root" || ctx.type === "group") {
      const groupId = ctx.type === "group" ? ctx.id : undefined;
      let m: RegExpExecArray | null;

      if ((m = RE_TITLE.exec(text))) {
        if (groupId) error("`title` belongs at the top level, outside any group");
        else if (!m[1]) error("Expected a title, e.g. `title Checkout`");
        else ast.title = unquote(m[1]);
      } else if ((m = RE_DIRECTION.exec(text))) {
        const dir = m[1].toLowerCase();
        if (groupId) error("`direction` belongs at the top level, outside any group");
        else if (dir === "right" || dir === "down" || dir === "left" || dir === "up") {
          ast.direction = dir;
        } else error("Expected `direction right`, `down`, `left` or `up`");
      } else if ((m = RE_GROUP.exec(text))) {
        const head = blockHead(m[1], "group");
        if (head === null) continue;
        const g = RE_NODE.exec(head);
        if (!g) {
          error("Expected `group name {` or `group name: Label {`");
          // Still open a block so the closing brace matches up.
          stack.push({ type: "group", id: `__invalid_${lineNo}`, line: lineNo });
          continue;
        }
        ast.groups.push({
          id: g[1],
          label: g[2] ? unquote(g[2]) : g[1],
          parent: groupId,
          line: lineNo,
        });
        stack.push({ type: "group", id: g[1], line: lineNo });
      } else if ((m = RE_FLOW.exec(text))) {
        const head = blockHead(m[1], "flow");
        if (groupId) error("A flow belongs at the top level, outside any group");
        const flow: FlowDecl = {
          name: unquote(head ?? m[1]) || `Flow ${ast.flows.length + 1}`,
          body: [],
          line: lineNo,
        };
        ast.flows.push(flow);
        if (head !== null) stack.push({ type: "flow", body: flow.body, line: lineNo });
      } else if (RE_CHAIN_START.test(text)) {
        const chain = parseChain(text);
        if (typeof chain === "string") {
          error(chain);
          continue;
        }
        for (let k = 0; k < chain.arrows.length; k++) {
          const arrow = chain.arrows[k];
          if (arrow !== "->" && arrow !== "<->") {
            error(
              `\`${arrow.trim()}\` is a message arrow and only works inside a flow. Use \`->\` or \`<->\` for a connection`,
            );
            continue;
          }
          ast.edges.push({
            from: chain.ids[k],
            to: chain.ids[k + 1],
            label: chain.label,
            both: arrow === "<->",
            line: lineNo,
          });
        }
      } else {
        let body = text;
        let kind: string | undefined;
        const attrs = RE_ATTRS.exec(body);
        if (attrs) {
          kind = attrs[1].trim().toLowerCase();
          body = body.slice(0, attrs.index);
        }
        const n = RE_NODE.exec(body);
        if (!n) {
          error(
            "Not a statement. Expected a node (`api: API Gateway`), a connection (`a -> b`), a `group` or a `flow`",
          );
          continue;
        }
        ast.nodes.push({
          id: n[1],
          label: n[2] ? unquote(n[2]) : n[1],
          kind,
          group: groupId,
          line: lineNo,
        });
      }
      continue;
    }

    if (ctx.type === "branch") {
      const m = RE_CASE.exec(text);
      if (!m) {
        error('Inside a branch, expected `case "name" {`');
        if (text.endsWith("{")) stack.push({ type: "case", body: [], line: lineNo });
        continue;
      }
      const head = blockHead(m[1], "case");
      const body: FlowStmt[] = [];
      ctx.stmt.cases.push({
        name: unquote(head ?? m[1]) || `Case ${ctx.stmt.cases.length + 1}`,
        body,
        line: lineNo,
      });
      if (head !== null) stack.push({ type: "case", body, line: lineNo });
      continue;
    }

    // Inside a flow, a case or a par block.
    const inPar = ctx.type === "par";
    const body: FlowStmt[] = inPar ? [] : (ctx as { body: FlowStmt[] }).body;
    let m: RegExpExecArray | null;

    if (text.startsWith('"')) {
      if (!text.endsWith('"') || text.length < 2) {
        error('Narration needs a closing `"`');
        continue;
      }
      const narration = unquote(text);
      const target = inPar ? ctx.stmt : body[body.length - 1];
      if (target && target.type !== "branch") {
        target.narration = target.narration ? target.narration + " " + narration : narration;
      } else {
        body.push({ type: "note", text: narration, line: lineNo });
      }
    } else if ((m = RE_NOTE.exec(text))) {
      if (inPar) error("`note` cannot go inside `par`. Put it before or after the block");
      else if (!m[1]) error('Expected text, e.g. `note "Retries up to 3 times"`');
      else body.push({ type: "note", text: unquote(m[1]), line: lineNo });
    } else if ((m = RE_PAR.exec(text))) {
      const head = blockHead(m[1], "par");
      if (inPar) {
        error("`par` blocks cannot be nested");
        if (head !== null) stack.push({ type: "par", stmt: { type: "par", items: [], line: lineNo }, line: lineNo });
        continue;
      }
      const stmt: ParStmt = { type: "par", items: [], line: lineNo };
      body.push(stmt);
      if (head !== null) stack.push({ type: "par", stmt, line: lineNo });
    } else if ((m = RE_BRANCH.exec(text))) {
      const head = blockHead(m[1], "branch");
      const stmt: BranchStmt = {
        type: "branch",
        title: head ? unquote(head) : undefined,
        cases: [],
        line: lineNo,
      };
      if (inPar) error("`branch` cannot go inside `par`");
      else body.push(stmt);
      if (head !== null) stack.push({ type: "branch", stmt, line: lineNo });
    } else if (RE_CASE.test(text) && text.endsWith("{")) {
      error("`case` only works directly inside a `branch { }` block");
      stack.push({ type: "case", body: [], line: lineNo });
    } else if ((m = RE_STATE.exec(text))) {
      const stmt: StateStmt = { type: "state", node: m[1], text: unquote(m[2]), line: lineNo };
      if (inPar) ctx.stmt.items.push(stmt);
      else body.push(stmt);
    } else if (RE_CHAIN_START.test(text)) {
      const chain = parseChain(text);
      if (typeof chain === "string") {
        error(chain);
        continue;
      }
      for (let k = 0; k < chain.arrows.length; k++) {
        const arrow = chain.arrows[k];
        if (arrow === "<->") {
          error("A message goes one way. Use `->`, `-->` (async) or `-x` (fails)");
          continue;
        }
        const stmt: MessageStmt = {
          type: "message",
          from: chain.ids[k],
          to: chain.ids[k + 1],
          label: chain.label,
          arrow: arrow === "-->" ? "async" : arrow === "-x" ? "fail" : "sync",
          line: lineNo,
        };
        if (inPar) ctx.stmt.items.push(stmt);
        else body.push(stmt);
      }
    } else {
      error(
        "Not a flow step. Expected a message (`a -> b: label`), a state (`db = saved`), `note`, `par` or `branch`",
      );
      if (text.endsWith("{")) stack.push({ type: "case", body: [], line: lineNo });
    }
  }

  for (let k = stack.length - 1; k >= 1; k--) {
    diagnostics.push({
      message: `This ${stack[k].type} block is never closed. Add a \`}\` on its own line`,
      line: stack[k].line,
    });
  }
  diagnostics.sort((a, b) => a.line - b.line);
  return { ast, diagnostics };
}
