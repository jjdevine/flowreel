// Minimal per-line syntax colouring for the editor backdrop.

const KEYWORDS = /^(\s*)(title|direction|group|flow|branch|case|par|note)\b(?!\s*(?::|=|<->|-->|->|-x\s))/;
const TOKENS = /("(?:\\.|[^"\\])*"?)|(<->|-->|->|-x(?=\s))|(\[[^\]]*\]\s*$)|([{}])/g;

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function commentStart(line: string): number {
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\" && inQuote) i++;
    else if (ch === '"') inQuote = !inQuote;
    else if (ch === "#" && !inQuote && (i === 0 || /\s/.test(line[i - 1]))) return i;
  }
  return -1;
}

export function highlightLine(line: string): string {
  const cut = commentStart(line);
  let code = cut >= 0 ? line.slice(0, cut) : line;
  const comment = cut >= 0 ? `<span class="t-comment">${esc(line.slice(cut))}</span>` : "";
  let out = "";
  const kw = KEYWORDS.exec(code);
  if (kw) {
    out += esc(kw[1]) + `<span class="t-keyword">${kw[2]}</span>`;
    code = code.slice(kw[0].length);
  }
  let last = 0;
  TOKENS.lastIndex = 0;
  for (let m = TOKENS.exec(code); m; m = TOKENS.exec(code)) {
    out += esc(code.slice(last, m.index));
    const cls = m[1] ? "t-string" : m[2] ? "t-arrow" : m[3] ? "t-kind" : "t-brace";
    out += `<span class="${cls}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
    if (m[0].length === 0) TOKENS.lastIndex++;
  }
  return out + esc(code.slice(last)) + comment;
}
