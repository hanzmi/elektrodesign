import type { Equipment, EquipmentType, Point, Project, VisualModel } from '@ed/core';

/** Obvyklá výška symbolu pro obraz ve 3D, dokud ji nezadá uživatel. Do kontrol nevstupuje. */
export const equipmentHeights: Record<EquipmentType, number> = {
  ...{ bath: 580, shower: 2000, basin: 850, kitchen: 900, cabinet: 2000, bed: 550 },
  ...{ sofa: 800, table: 750, chair: 850, desk: 750, wallCabinet: 700, fridge: 1850 },
  ...{ cooker: 900, dishwasher: 850, washer: 850, toilet: 780 },
};
/** Rozsah nad podlahou; kus bez zadané výšky sahá pro kontrolu až ke stropu. */
export const heightRange = (e: Pick<Equipment, 'baseMm' | 'elevationMm'>): [number, number] => [
  e.baseMm ?? 0,
  e.elevationMm ?? Infinity,
];
export const equipmentModel = (p: Pick<Project, 'visual'>, e: Pick<Equipment, 'modelId'>) =>
  e.modelId ? p.visual?.models?.find((m) => m.id === e.modelId) : undefined;

export const rectOutline = (e: Pick<Equipment, 'x' | 'y' | 'widthMm' | 'heightMm'>): Point[] => [
  { x: e.x, y: e.y },
  { x: e.x + e.widthMm, y: e.y },
  { x: e.x + e.widthMm, y: e.y + e.heightMm },
  { x: e.x, y: e.y + e.heightMm },
];
/** Bod modelu (podíl 0 až 1 jeho obálky) na půdorysu. */
export function modelToPlan(
  e: Pick<Equipment, 'x' | 'y' | 'widthMm' | 'heightMm' | 'turns' | 'mirrored'>,
  u: number,
  v: number,
): Point {
  const a = e.mirrored ? 1 - u : u;
  const [x, y] = (
    [
      [a, v],
      [1 - v, a],
      [1 - a, 1 - v],
      [v, 1 - a],
    ] as const
  )[(e.turns ?? 0) % 4]!;
  return { x: e.x + x * e.widthMm, y: e.y + y * e.heightMm };
}
/** Konvexní obrys v půdorysu: podle modelu, jinak obdélník. */
export function equipmentOutline(p: Pick<Project, 'visual'>, e: Equipment): Point[] {
  const m = equipmentModel(p, e);
  return m
    ? m.outline.map((q) => modelToPlan(e, q.x / m.widthMm, q.y / m.depthMm))
    : rectOutline(e);
}
/** Překryv dvou konvexních obrysů; dotyk se nepočítá. */
export function convexOverlap(a: readonly Point[], b: readonly Point[]): boolean {
  for (const ring of [a, b])
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!;
      const q = ring[(i + 1) % ring.length]!;
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      if (len < 1e-9) continue;
      const n = { x: (q.y - p.y) / len, y: (p.x - q.x) / len };
      const range = (r: readonly Point[]) => {
        const d = r.map((v) => v.x * n.x + v.y * n.y);
        return [Math.min(...d), Math.max(...d)] as const;
      };
      const [a0, a1] = range(a);
      const [b0, b1] = range(b);
      if (a1 <= b0 + 1e-6 || b1 <= a0 + 1e-6) return false;
    }
  return true;
}
/** Konvexní obal (Andrew); pořadí proti směru hodin v kladné ose y nahoru. */
export function convexHull(points: readonly Point[]): Point[] {
  const list = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (rows: readonly Point[]) => {
    const out: Point[] = [];
    for (const q of rows) {
      while (out.length > 1) {
        const [a, b] = [out.at(-2)!, out.at(-1)!];
        if ((b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x) > 1e-9) break;
        out.pop();
      }
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return [...half(list), ...half([...list].reverse())];
}

export interface ModelFix {
  mmPerUnit: number;
  up: 'y' | 'z';
  turns: number;
}
type V3 = readonly [number, number, number];
/** Bod souboru v mm stavby: x doprava, y dopředu (dolů ve výkresu), z nahoru. */
export function modelPoint([x, y, z]: V3, { mmPerUnit, up, turns }: ModelFix) {
  let [px, py] = up === 'y' ? [x, z] : [x, -y];
  const pz = up === 'y' ? y : z;
  for (let i = 0; i < turns % 4; i++) [px, py] = [-py, px];
  return { x: px * mmPerUnit, y: py * mmPerUnit, z: pz * mmPerUnit };
}
/** Rozměry, poloha rohu a obrys modelu po opravě jednotek a natočení. */
export function describeModel(parts: readonly { positions: Float32Array }[], fix: ModelFix) {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  // krajní body v 64 směrech stačí pro obrys a drží ho malý
  const dirs = Array.from({ length: 64 }, (_, i) => (i * Math.PI) / 32).map((a) => ({
    ...{ x: Math.cos(a), y: Math.sin(a), best: -Infinity },
    at: { x: 0, y: 0 },
  }));
  for (const { positions: q } of parts)
    for (let i = 0; i < q.length; i += 3) {
      const v = modelPoint([q[i]!, q[i + 1]!, q[i + 2]!], fix);
      for (const k of ['x', 'y', 'z'] as const) {
        if (v[k] < min[k]) min[k] = v[k];
        if (v[k] > max[k]) max[k] = v[k];
      }
      for (const d of dirs) {
        const s = v.x * d.x + v.y * d.y;
        if (s > d.best + 1e-6) [d.best, d.at] = [s, { x: v.x, y: v.y }];
      }
    }
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const size = { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z };
  const outline = convexHull(
    dirs.map((d) => ({ x: round(d.at.x - min.x), y: round(d.at.y - min.y) })),
  );
  return {
    // plochý díl dostane aspoň milimetr, jinak by nešel umístit
    widthMm: Math.max(1, round(size.x)),
    depthMm: Math.max(1, round(size.y)),
    heightMm: Math.max(1, round(size.z)),
    cornerMm: { x: round(min.x), y: round(min.y), z: round(min.z) },
    outline:
      outline.length > 2
        ? outline
        : rectOutline({ x: 0, y: 0, widthMm: Math.max(1, size.x), heightMm: Math.max(1, size.y) }),
  };
}
export const MODEL_ANCHORS = ['centre', 'back', 'origin'] as const;
export function modelAnchor(
  kind: (typeof MODEL_ANCHORS)[number],
  m: Pick<VisualModel, 'widthMm' | 'depthMm' | 'cornerMm'>,
) {
  if (kind === 'origin')
    return { x: -m.cornerMm.x || 0, y: -m.cornerMm.y || 0, z: -m.cornerMm.z || 0 };
  return { x: m.widthMm / 2, y: kind === 'back' ? 0 : m.depthMm / 2, z: 0 };
}
/**
 * Matice 4 × 4 po sloupcích, která bod souboru převede do os obrazu (x doprava, y nahoru,
 * z podle osy y výkresu) v mm. `zMm` je výška podlahy, `to` umístí podlaží do projektu.
 */
export function instanceMatrix(
  m: VisualModel,
  e: Equipment,
  zMm: number,
  to: (q: Point) => Point = (q) => q,
): number[] {
  const kz = e.elevationMm === undefined ? 1 : (e.elevationMm - (e.baseMm ?? 0)) / m.heightMm;
  const place = (v: V3) => {
    const q = modelPoint(v, m);
    const at = to(
      modelToPlan(e, (q.x - m.cornerMm.x) / m.widthMm, (q.y - m.cornerMm.y) / m.depthMm),
    );
    return [at.x, zMm + (e.baseMm ?? 0) + (q.z - m.cornerMm.z) * kz, at.y] as const;
  };
  const o = place([0, 0, 0]);
  const axis = (v: V3) => {
    const q = place(v);
    return [q[0] - o[0], q[1] - o[1], q[2] - o[2], 0];
  };
  return [...axis([1, 0, 0]), ...axis([0, 1, 0]), ...axis([0, 0, 1]), ...o, 1];
}
