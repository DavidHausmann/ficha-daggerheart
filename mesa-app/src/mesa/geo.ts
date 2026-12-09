// Geometria da mesa (coordenadas em px do mapa). O cálculo de bloqueio espelha public.move_token no banco,
// para o jogador ver o resultado na hora; o servidor decide de verdade.
import { gridOf, type MapRow } from './tipos';

export type P = [number, number];

export interface Wall {
  id: string;
  room_id: string;
  map_id: string;
  kind: 'segmento' | 'retangulo' | 'livre';
  points: P[];
  closed: boolean;
  filled: boolean;
  blocks_move: boolean;
  blocks_light: boolean;
  /** o mestre mostra a linha desta parede aos jogadores */
  visible: boolean;
}

export interface Door {
  id: string;
  room_id: string;
  map_id: string;
  points: [P, P];
  open: boolean;
}

export const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function segments(w: Pick<Wall, 'points' | 'closed'>): [P, P][] {
  const s: [P, P][] = [];
  for (let i = 1; i < w.points.length; i++) s.push([w.points[i - 1], w.points[i]]);
  if (w.closed && w.points.length > 2) s.push([w.points[w.points.length - 1], w.points[0]]);
  return s;
}

export function distPointSeg(p: P, a: P, b: P): number {
  return dist(p, projectSeg(p, a, b));
}

export function projectSeg(p: P, a: P, b: P): P {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  if (!l2) return a;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return [a[0] + t * dx, a[1] + t * dy];
}

/** fração t (0..1) em p→q onde cruza a→b; colineares sobrepostos contam pela primeira ponta tocada */
export function segHit(p: P, q: P, a: P, b: P): number | null {
  const r = [q[0] - p[0], q[1] - p[1]], s = [b[0] - a[0], b[1] - a[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  const qp = [a[0] - p[0], a[1] - p[1]];
  if (Math.abs(den) < 1e-9) {
    if (Math.abs(qp[0] * r[1] - qp[1] * r[0]) > 1e-6) return null; // paralelas
    const rr = r[0] * r[0] + r[1] * r[1];
    if (!rr) return null;
    const t0 = (qp[0] * r[0] + qp[1] * r[1]) / rr, t1 = t0 + (s[0] * r[0] + s[1] * r[1]) / rr;
    const lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(1, Math.max(t0, t1));
    return lo <= hi ? lo : null;
  }
  const t = (qp[0] * s[1] - qp[1] * s[0]) / den, u = (qp[0] * r[1] - qp[1] * r[0]) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

export function pointInPolygon(p: P, poly: P[]): boolean {
  let dentro = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

/** Até onde o token vai de `start` a `target` (mesma regra do servidor: para antes, com folga do raio). */
export function stopPoint(start: P, target: P, walls: Wall[], doors: Door[], raio: number): { p: P; blocked: boolean } {
  const len = dist(start, target);
  if (!len) return { p: target, blocked: false };
  const abertas = doors.filter((d) => d.open);
  let hit: number | null = null;
  const considerar = (t: number | null) => {
    if (t === null) return;
    const pt: P = [start[0] + (target[0] - start[0]) * t, start[1] + (target[1] - start[1]) * t];
    if (dist(pt, start) <= 0.5) return;
    if (hit === null || t < hit) hit = t;
  };
  for (const w of walls) {
    if (!w.blocks_move) continue;
    for (const [a, b] of segments(w)) {
      const t = segHit(start, target, a, b);
      if (t === null) continue;
      const pt: P = [start[0] + (target[0] - start[0]) * t, start[1] + (target[1] - start[1]) * t];
      // porta aberta “recorta” a parede embaixo dela
      if (abertas.some((d) => distPointSeg(pt, d.points[0], d.points[1]) <= 0.75)) continue;
      considerar(t);
    }
  }
  for (const d of doors) if (!d.open) considerar(segHit(start, target, d.points[0], d.points[1]));
  if (hit === null) {
    for (const w of walls) {
      if (w.filled && w.blocks_move && pointInPolygon(target, w.points) && !pointInPolygon(start, w.points)) { hit = 1; break; }
    }
  }
  if (hit === null) return { p: target, blocked: false };
  const pare = Math.max(0, hit * len - raio);
  return { p: [start[0] + (target[0] - start[0]) * pare / len, start[1] + (target[1] - start[1]) * pare / len], blocked: true };
}

// ───────────── encaixe ─────────────

export function gridVertex(map: MapRow, p: P): P {
  const g = gridOf(map);
  return [Math.round((p[0] - g.offsetX) / g.size) * g.size + g.offsetX, Math.round((p[1] - g.offsetY) / g.size) * g.size + g.offsetY];
}

/** aresta de célula mais próxima do ponto */
export function nearestEdge(map: MapRow, p: P): [P, P] {
  const g = gridOf(map);
  const cx = Math.floor((p[0] - g.offsetX) / g.size), cy = Math.floor((p[1] - g.offsetY) / g.size);
  const x0 = cx * g.size + g.offsetX, y0 = cy * g.size + g.offsetY, x1 = x0 + g.size, y1 = y0 + g.size;
  const opcoes: [P, P][] = [[[x0, y0], [x1, y0]], [[x0, y1], [x1, y1]], [[x0, y0], [x0, y1]], [[x1, y0], [x1, y1]]];
  return opcoes.reduce((best, s) => (distPointSeg(p, s[0], s[1]) < distPointSeg(p, best[0], best[1]) ? s : best));
}

/** pontas e vértices existentes (para o ímã sem grade) */
export function anchors(walls: Wall[], doors: Door[]): P[] {
  return [...walls.flatMap((w) => w.points), ...doors.flatMap((d) => d.points)];
}

export function magnet(p: P, pts: P[], raio: number): P {
  let best: P | null = null, bd = raio;
  for (const q of pts) { const d = dist(p, q); if (d <= bd) { bd = d; best = q; } }
  return best ? [best[0], best[1]] : p;
}

/** projeta o ponto no trecho de parede mais próximo (até `raio`) */
export function nearestWallSeg(p: P, walls: Wall[], raio: number): { p: P; a: P; b: P } | null {
  let best: { p: P; a: P; b: P } | null = null, bd = raio;
  for (const w of walls) for (const [a, b] of segments(w)) {
    const q = projectSeg(p, a, b), d = dist(p, q);
    if (d <= bd) { bd = d; best = { p: q, a, b }; }
  }
  return best;
}

/** Ramer–Douglas–Peucker: simplifica o traço livre */
export function simplify(pts: P[], eps: number): P[] {
  if (pts.length < 3) return pts;
  let idx = 0, dmax = 0;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  for (let i = 1; i < pts.length - 1; i++) { const d = distPointSeg(pts[i], a, b); if (d > dmax) { dmax = d; idx = i; } }
  if (dmax <= eps) return [a, b];
  return [...simplify(pts.slice(0, idx + 1), eps).slice(0, -1), ...simplify(pts.slice(idx), eps)];
}

export const round2 = (p: P): P => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100];
