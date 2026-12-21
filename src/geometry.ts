export type Point = [number, number];

export function round(n: number): number {
  return Math.round(n * 100) / 100;
}

export function polylineLength(points: Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  return total;
}

/** The longest straight run of a route: its middle, and whether it runs across or up and down. */
export function longestRun(points: Point[]): { middle: Point; horizontal: boolean } {
  let middle: Point = points[0] ?? [0, 0];
  let horizontal = true;
  let longest = -1;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const length = Math.hypot(bx - ax, by - ay);
    if (length > longest) {
      longest = length;
      middle = [(ax + bx) / 2, (ay + by) / 2];
      horizontal = Math.abs(bx - ax) >= Math.abs(by - ay);
    }
  }
  return { middle, horizontal };
}

/** Point at fraction `t` (0..1) of the polyline's length. */
export function pointAt(points: Point[], t: number): Point {
  if (points.length === 0) return [0, 0];
  if (points.length === 1 || t <= 0) return points[0];
  const total = polylineLength(points);
  if (t >= 1 || total === 0) return points[points.length - 1];
  let remaining = t * total;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const seg = Math.hypot(bx - ax, by - ay);
    if (remaining <= seg) {
      const f = seg === 0 ? 0 : remaining / seg;
      return [ax + (bx - ax) * f, ay + (by - ay) * f];
    }
    remaining -= seg;
  }
  return points[points.length - 1];
}

/** Each vertex's position along the polyline as a fraction of total length. */
export function vertexFractions(points: Point[]): number[] {
  const total = polylineLength(points);
  const out = [0];
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    acc += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    out.push(total === 0 ? 1 : acc / total);
  }
  return out;
}

/** SVG path data for a polyline with rounded corners. */
export function roundedPath(points: Point[], radius = 8): string {
  if (points.length === 0) return "";
  if (points.length < 3) {
    return points.map((p, i) => `${i ? "L" : "M"}${round(p[0])} ${round(p[1])}`).join(" ");
  }
  let d = `M${round(points[0][0])} ${round(points[0][1])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1];
    const [cx, cy] = points[i];
    const [nx, ny] = points[i + 1];
    const inLen = Math.hypot(cx - px, cy - py);
    const outLen = Math.hypot(nx - cx, ny - cy);
    const r = Math.min(radius, inLen / 2, outLen / 2);
    if (r < 0.5) {
      d += ` L${round(cx)} ${round(cy)}`;
      continue;
    }
    const ax = cx - ((cx - px) / inLen) * r;
    const ay = cy - ((cy - py) / inLen) * r;
    const bx = cx + ((nx - cx) / outLen) * r;
    const by = cy + ((ny - cy) / outLen) * r;
    d += ` L${round(ax)} ${round(ay)} Q${round(cx)} ${round(cy)} ${round(bx)} ${round(by)}`;
  }
  const last = points[points.length - 1];
  d += ` L${round(last[0])} ${round(last[1])}`;
  return d;
}

/** Unit vector of the polyline's final segment (the direction of arrival). */
export function endDirection(points: Point[]): Point {
  for (let i = points.length - 1; i > 0; i--) {
    const dx = points[i][0] - points[i - 1][0];
    const dy = points[i][1] - points[i - 1][1];
    const len = Math.hypot(dx, dy);
    if (len > 0.01) return [dx / len, dy / len];
  }
  return [1, 0];
}

export function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** Inverse of easeInOut: the time fraction at which eased progress equals `p`. */
export function easeInOutInverse(p: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (easeInOut(mid) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
