// Text measurement without a DOM.
//
// Layout has to give the same result in Node (CLI export) and in the browser
// (playground), so widths are estimated from a per-character table instead of
// being measured. The estimate leans slightly wide so text never overflows.

const NARROW = new Set("iIl.,:;|!'`".split(""));
const SEMI_NARROW = new Set('jtfr()[]{}/\\-" '.split(""));
const WIDE = new Set("mMW@%".split(""));
const SEMI_WIDE = new Set("wGOQDHNU&".split(""));

function charWidth(ch: string): number {
  if (NARROW.has(ch)) return 0.29;
  if (SEMI_NARROW.has(ch)) return 0.36;
  if (WIDE.has(ch)) return 0.88;
  if (SEMI_WIDE.has(ch)) return 0.74;
  if (ch >= "A" && ch <= "Z") return 0.67;
  if (ch >= "0" && ch <= "9") return 0.58;
  if (ch >= "a" && ch <= "z") return 0.55;
  if (ch.charCodeAt(0) > 0x2e80) return 1.0; // CJK and other full-width scripts
  return 0.6;
}

/** Estimated rendered width in px of `text` in a sans-serif face. */
export function textWidth(text: string, fontSize: number, weight = 400): number {
  let em = 0;
  for (const ch of text) em += charWidth(ch);
  const bold = weight >= 600 ? 1.05 : 1;
  return em * fontSize * bold * 1.04;
}

/** Shorten `text` with an ellipsis so it fits in `maxWidth`. */
export function truncate(text: string, maxWidth: number, fontSize: number, weight = 400): string {
  if (textWidth(text, fontSize, weight) <= maxWidth) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && textWidth(chars.join("") + "…", fontSize, weight) > maxWidth) {
    chars.pop();
  }
  return chars.join("").trimEnd() + "…";
}

/** Greedy word wrap. The last allowed line is truncated if text remains. */
export function wrap(text: string, maxWidth: number, fontSize: number, maxLines = 3): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (let i = 0; i < words.length; i++) {
    const next = line ? line + " " + words[i] : words[i];
    if (!line || textWidth(next, fontSize) <= maxWidth) {
      line = next;
      continue;
    }
    if (lines.length === maxLines - 1) {
      lines.push(truncate(line + " " + words.slice(i).join(" "), maxWidth, fontSize));
      return lines;
    }
    lines.push(line);
    line = words[i];
  }
  if (line) lines.push(truncate(line, maxWidth, fontSize));
  return lines;
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Word wrap with balanced lines: as few lines as `maxWidth` allows, then as narrow as that
 *  many lines can be, so a label that just overflows becomes two even lines and not a long
 *  one with a word left over. A word wider than `maxWidth` keeps a line to itself. Text
 *  that needs more than `maxLines` has its last line cut short. */
export function wrapBalanced(text: string, maxWidth: number, fontSize: number, weight = 400, maxLines = 3): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 2) return [words[0] ?? ""];
  const greedy = (limit: number): string[] => {
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (!line || textWidth(next, fontSize, weight) <= limit) line = next;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
    return lines;
  };
  const widest = (lines: string[]) => Math.max(...lines.map((l) => textWidth(l, fontSize, weight)));
  let best = greedy(maxWidth);
  if (best.length === 1) return best;
  if (best.length > maxLines) {
    const rest = best.slice(maxLines - 1).join(" ");
    return [...best.slice(0, maxLines - 1), truncate(rest, maxWidth, fontSize, weight)];
  }
  for (;;) {
    const tighter = greedy(widest(best) - 0.5);
    if (tighter.length !== best.length || widest(tighter) >= widest(best)) return best;
    best = tighter;
  }
}
