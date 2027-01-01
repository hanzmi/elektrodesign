import type { Id, MeshLayer, MeshPiece, MeshSheet, Project } from '@ed/core';
import { foundationTakeoff } from './foundation';
import { offsetSides } from './foundation-slab';
import { type Box, type Trap, regionAreaM2, regionParts, regionTraps } from './region';
import { pointInPolygon } from './polygon';
import { projectOnSegment, segmentIntersection } from './segment';
import { type Vec2, distance, lerp, rotate } from './vec2';

/** Přesnost porovnání délek, mm. */
const EPS = 0.01;
export type MeshPlace = Omit<MeshPiece, 'id'>;
type Side = 'l' | 'w';

/** Vzdálenost prvního a posledního drátu od hran výřezu; null = polohy drátů neznáme. */
export function wireEnds(
  sheet: MeshSheet,
  side: Side,
  from: number,
  length: number,
): { start: number; end: number } | null {
  const pitch = side === 'l' ? sheet.pitchLMm : sheet.pitchWMm;
  const { ends } = sheet;
  if (!pitch || !ends) return null;
  const [e0, e1] = side === 'l' ? [ends.l0, ends.l1] : [ends.w0, ends.w1];
  const total = side === 'l' ? sheet.lengthMm : sheet.widthMm;
  const count = Math.floor((total - e0 - e1) / pitch + 1e-6);
  const first = Math.max(0, Math.ceil((from - e0 - EPS) / pitch));
  const last = Math.min(count, Math.floor((from + length - e0 + EPS) / pitch));
  if (first > last) return { start: Infinity, end: Infinity };
  return { start: e0 + first * pitch - from, end: from + length - e0 - last * pitch };
}

export interface MeshLap {
  /** Požadavek podle zadání. */
  requiredMm: number;
  /** Překrytí hran tabulí. */
  edgeMm: number;
  /** Překrytí mezi krajními dráty; null = konce drátů neznáme. */
  wireMm: number | null;
}
export type MeshGap = 'sheet' | 'overlap' | 'pitch' | 'ends' | 'edgeCover' | 'outline';
export interface MeshSetup {
  layer: MeshLayer;
  sheet: MeshSheet | null;
  /** Co chybí, aby šla navrhnout pokládka. */
  missing: MeshGap[];
  /** Přesah po délce a po šířce tabule. */
  laps: Record<Side, MeshLap> | null;
  /** Přesah, který je větší než tabule a návrh zastaví. */
  tooBig: { side: Side; lapMm: number; sizeMm: number }[];
  /** Rozteče a konce, které nedají rozměr tabule. */
  mismatch: { side: Side; restMm: number }[];
  /** Plocha desky a plocha výztuže po krytí, otvorech a výlukách. */
  slabM2: number;
  areaM2: number;
  /** Plocha výztuže v osách vrstvy, otočená proti půdorysu o −angleDeg. */
  shapes: Vec2[][];
  keep: (inside: readonly boolean[]) => boolean;
}

export const meshToLayer = (v: Vec2, layer: Pick<MeshLayer, 'angleDeg'>) =>
  layer.angleDeg ? rotate(v, (-layer.angleDeg * Math.PI) / 180) : v;
export const meshToPlan = (v: Vec2, layer: Pick<MeshLayer, 'angleDeg'>) =>
  layer.angleDeg ? rotate(v, (layer.angleDeg * Math.PI) / 180) : v;

export function meshLaps(layer: MeshLayer, sheet: MeshSheet): Pick<MeshSetup, 'laps' | 'missing'> {
  const { overlap } = layer;
  if (!overlap) return { laps: null, missing: ['overlap'] };
  const missing: MeshGap[] = [];
  if (overlap.unit === 'mesh' && !(sheet.pitchLMm && sheet.pitchWMm)) missing.push('pitch');
  if (overlap.rule === 'wires') {
    if (!sheet.ends) missing.push('ends');
    if (!missing.includes('pitch') && !(sheet.pitchLMm && sheet.pitchWMm)) missing.push('pitch');
  }
  if (missing.length) return { laps: null, missing };
  const lap = (side: Side): MeshLap => {
    const requiredMm =
      overlap[side] *
      (overlap.unit === 'mm' ? 1 : (side === 'l' ? sheet.pitchLMm : sheet.pitchWMm)!);
    const { ends } = sheet;
    const tails = ends && (side === 'l' ? ends.l0 + ends.l1 : ends.w0 + ends.w1);
    const edgeMm = requiredMm + (overlap.rule === 'wires' ? tails! : 0);
    return { requiredMm, edgeMm, wireMm: tails === null ? null : Math.max(0, edgeMm - tails) };
  };
  return { laps: { l: lap('l'), w: lap('w') }, missing };
}

/** Zadání vrstvy: přesahy v mm, plocha pokládky a co ještě chybí. */
export function meshSetup(p: Project, layer: MeshLayer): MeshSetup {
  const f = p.foundation!;
  const t = foundationTakeoff(p);
  const sheet = f.sheets.find((x) => x.id === layer.sheetId) ?? null;
  const cover = layer.edgeCoverMm ?? 0;
  const local = (poly: readonly Vec2[]) => poly.map((v) => meshToLayer(v, layer));
  const inset = t.polygons.map((x) => offsetSides(x, () => -cover));
  const outline = inset.flatMap((x) => (x ? [local(x)] : []));
  const kinds = new Map(f.features.map((x) => [x.id, x]));
  const holes = [
    ...t.features
      .filter((x) => kinds.get(x.id)?.kind === 'opening' && kinds.get(x.id)!.cutsMesh)
      .map((x) => offsetSides(x.polygon, () => cover) ?? x.polygon),
    ...layer.exclusions,
  ].map(local);
  const extent = layer.extent && local(layer.extent);
  const shapes = [...outline, ...holes, ...(extent ? [extent] : [])];
  const [n, m] = [outline.length, outline.length + holes.length];
  const keep = (inside: readonly boolean[]) => {
    const first = inside.indexOf(true);
    if (first < 0 || first >= n || (extent && !inside[m])) return false;
    const hole = inside.indexOf(true, n);
    return hole < 0 || hole >= m;
  };
  const lap = sheet && meshLaps(layer, sheet);
  const laps = lap?.laps ?? null;
  const sizes = (side: Side) => (side === 'l' ? sheet!.lengthMm : sheet!.widthMm);
  const sides: Side[] = ['l', 'w'];
  return {
    layer,
    sheet,
    missing: [
      ...(sheet ? lap!.missing : (['sheet'] as const)),
      ...(layer.edgeCoverMm === null ? (['edgeCover'] as const) : []),
      ...(!outline.length || inset.includes(null) ? (['outline'] as const) : []),
    ],
    laps,
    tooBig: laps
      ? sides.flatMap((side) =>
          laps[side].edgeMm >= sizes(side) - EPS
            ? [{ side, lapMm: laps[side].edgeMm, sizeMm: sizes(side) }]
            : [],
        )
      : [],
    mismatch: sheet ? sides.flatMap((side) => sheetRest(sheet, side)) : [],
    slabM2: t.slab?.areaM2 ?? regionAreaM2(t.polygons, (x) => x.includes(true)),
    areaM2: regionAreaM2(shapes, keep),
    shapes,
    keep,
  };
}

/** Kolik mm zbude, když se od rozměru odečtou konce a celé rozteče; do 1 mm se nehlásí. */
function sheetRest(s: MeshSheet, side: Side): MeshSetup['mismatch'] {
  const pitch = side === 'l' ? s.pitchLMm : s.pitchWMm;
  if (!pitch || !s.ends) return [];
  const span =
    side === 'l' ? s.lengthMm - s.ends.l0 - s.ends.l1 : s.widthMm - s.ends.w0 - s.ends.w1;
  const restMm = span - Math.round(span / pitch) * pitch;
  return span <= 0 || Math.abs(restMm) > 1 ? [{ side, restMm }] : [];
}

export const pieceBox = (x: MeshPlace): Box => ({
  u0: x.u,
  u1: x.u + (x.rotated ? x.w : x.l),
  v0: x.v,
  v1: x.v + (x.rotated ? x.l : x.w),
});
/**
 * Místo taženého dílu: přichytí se k přesahu podle zadání, k hraně souseda nebo k okraji plochy,
 * jinak na celých 10 mm.
 */
export function snapMeshPiece(
  s: MeshSetup,
  pieces: readonly MeshPlace[],
  index: number,
  to: { u: number; v: number },
  tolMm: number,
): { u: number; v: number } {
  const x = pieces[index]!;
  const box = pieceBox({ ...x, ...to });
  const area = s.shapes.flat();
  const axis = (k: 'u' | 'v') => {
    const [lo, hi] = k === 'u' ? (['u0', 'u1'] as const) : (['v0', 'v1'] as const);
    const size = box[hi] - box[lo];
    const lap = s.laps?.[(k === 'u') === x.rotated ? 'w' : 'l'].edgeMm ?? 0;
    const edges = area.map((v) => (k === 'u' ? v.x : v.y));
    const at = [
      Math.min(...edges),
      Math.max(...edges) - size,
      ...pieces.flatMap((y, i) => {
        if (i === index) return [];
        const b = pieceBox(y);
        return [b[hi] - lap, b[lo] + lap - size, b[lo], b[hi] - size];
      }),
    ];
    const near = at.reduce((a, b) => (Math.abs(b - to[k]) < Math.abs(a - to[k]) ? b : a));
    return Math.abs(near - to[k]) <= tolMm ? near : Math.round(to[k] / 10) * 10;
  };
  return { u: axis('u'), v: axis('v') };
}
export const boxPolygon = (b: Box): Vec2[] => [
  { x: b.u0, y: b.v0 },
  { x: b.u1, y: b.v0 },
  { x: b.u1, y: b.v1 },
  { x: b.u0, y: b.v1 },
];
/** Vzdálenosti krajních drátů dílu v ose u nebo v; otočení o 90° obrací směr šířky. */
function tails(sheet: MeshSheet, x: MeshPlace, axis: 'u' | 'v') {
  if (x.stock !== null) return null;
  const side: Side = (axis === 'u') === x.rotated ? 'w' : 'l';
  const t = side === 'l' ? wireEnds(sheet, 'l', x.sx, x.l) : wireEnds(sheet, 'w', x.sy, x.w);
  return t && x.rotated && side === 'w' ? { start: t.end, end: t.start } : t;
}

/** Styk dvou dílů: přímka uprostřed přesahu, v půdorysu. */
export interface MeshJoint {
  a: Vec2;
  b: Vec2;
}
export type MeshIssue =
  | { code: 'missing'; areaM2: number; sizeMm: number; at: Vec2; pieces: number[] }
  | { code: 'lap'; piece: number; haveMm: number; needMm: number; at: Vec2 }
  | { code: 'small'; piece: number; sizeMm: number }
  | { code: 'outside'; piece: number }
  /** Díl přečnívá přes okraj plochy, jeho rozměr už neplatí. */
  | { code: 'over'; piece: number; sizeMm: number }
  | { code: 'stack'; count: number; at: Vec2 }
  | { code: 'shift'; haveMm: number; at: Vec2 }
  /** Styk vede mimo povolené oblasti, mm = délka mimo. */
  | { code: 'area'; mm: number; at: Vec2 }
  | { code: 'source'; piece: number }
  | { code: 'stock'; piece: number }
  | { code: 'cut'; piece: number }
  | { code: 'turn'; piece: number };
export interface MeshCheck {
  /** Prázdné = plocha je pokrytá a všechny styky vyhoví. */
  issues: MeshIssue[];
  /** Nové tabule k nákupu a použité zbytky. */
  sheets: number;
  stock: number;
  /** Plocha tabulí, dílů, překrytí a odpadu. */
  sheetM2: number;
  pieceM2: number;
  lapM2: number;
  wasteM2: number;
  /** Výřezy v dílech u otvorů a šikmin; číslo dílu a plocha. */
  notches: { piece: number; areaM2: number }[];
  joints: MeshJoint[];
}

const swapPoint = (v: Vec2): Vec2 => ({ x: v.y, y: v.x });
const mirrorBox = (b: Box): Box => ({ ...b, u0: -b.u1, u1: -b.u0 });
const swapBox = (b: Box): Box => ({ u0: b.v0, u1: b.v1, v0: b.u0, v1: b.u1 });
const mirrorTrap = (t: Trap): Trap => ({
  ...t,
  l0: -t.r0,
  l1: -t.r1,
  r0: -t.l0,
  r1: -t.l1,
});

/**
 * Nezávislá kontrola pokládky: pokrytí plochy, každý styk po celé délce, velikost dílů, počet sítí
 * nad sebou, posun styků proti ostatním vrstvám a výřezy ze zdrojových tabulí.
 */
export function checkMesh(
  s: MeshSetup,
  pieces: readonly MeshPlace[],
  others: readonly MeshJoint[] = [],
  /** Kolik zbytků z každé položky skladu už použily jiné vrstvy. */
  taken: readonly number[] = [],
): MeshCheck {
  const { layer, laps } = s;
  const sheet = s.sheet!;
  const issues: MeshIssue[] = [];
  const boxes = pieces.map(pieceBox);
  const out = (u: number, v: number) => meshToPlan({ x: u, y: v }, layer);
  const rects = boxes.map(boxPolygon);
  const n = s.shapes.length;

  // ---- plocha
  const bare = regionTraps([...s.shapes, ...rects], (all) => {
    return s.keep(all.slice(0, n)) && all.indexOf(true, n) < 0;
  });
  for (const x of regionParts(bare)) {
    const sizeMm = Math.min(x.u1 - x.u0, x.v1 - x.v0);
    if (sizeMm < EPS) continue;
    const near = boxes.flatMap((b, i) =>
      b.u0 <= x.u1 + EPS && b.u1 >= x.u0 - EPS && b.v0 <= x.v1 + EPS && b.v1 >= x.v0 - EPS
        ? [i]
        : [],
    );
    issues.push({
      code: 'missing',
      areaM2: x.areaMm2 / 1e6,
      sizeMm,
      at: out((x.u0 + x.u1) / 2, (x.v0 + x.v1) / 2),
      pieces: near.slice(0, 4),
    });
  }

  // ---- díly
  const notches: MeshCheck['notches'] = [];
  let usedM2 = 0;
  const region = regionTraps(s.shapes, s.keep);
  boxes.forEach((b, i) => {
    const x = pieces[i]!;
    const inside = regionParts(region, b);
    const own = inside.reduce((sum, t) => sum + t.areaMm2, 0) / 1e6;
    const full = (x.l * x.w) / 1e6;
    usedM2 += own;
    if (own < 1e-6) issues.push({ code: 'outside', piece: i });
    else if (full - own > 1e-5) {
      notches.push({ piece: i, areaM2: full - own });
      const over = Math.max(
        Math.min(...inside.map((t) => t.u0)) - b.u0,
        b.u1 - Math.max(...inside.map((t) => t.u1)),
        Math.min(...inside.map((t) => t.v0)) - b.v0,
        b.v1 - Math.max(...inside.map((t) => t.v1)),
      );
      if (over > 0.5 && layer.allowCuts) issues.push({ code: 'over', piece: i, sizeMm: over });
    }
    const small = Math.min(x.l, x.w);
    if (layer.minCutMm && small < layer.minCutMm - EPS)
      issues.push({ code: 'small', piece: i, sizeMm: small });
    const size = x.stock === null ? sheet : sheet.stock[x.stock];
    if (x.rotated && !layer.allowRotate) issues.push({ code: 'turn', piece: i });
    if (!size || x.sx + x.l > size.lengthMm + EPS || x.sy + x.w > size.widthMm + EPS) {
      issues.push({ code: 'source', piece: i });
      return;
    }
    const cut = x.l < size.lengthMm - EPS || x.w < size.widthMm - EPS || full - own > 1e-5;
    if (cut && !layer.allowCuts) issues.push({ code: 'cut', piece: i });
    const loss = sheet.cutLossMm - EPS;
    const clash = pieces.some(
      (y, k) =>
        k < i &&
        y.sheet === x.sheet &&
        (y.stock !== x.stock ||
          (x.sx < y.sx + y.l + loss &&
            y.sx < x.sx + x.l + loss &&
            x.sy < y.sy + y.w + loss &&
            y.sy < x.sy + x.w + loss)),
    );
    if (clash) issues.push({ code: 'source', piece: i });
  });
  const used = new Map(pieces.map((x) => [x.sheet, x.stock]));
  sheet.stock.forEach((st, k) => {
    const over = [...used]
      .filter(([, stock]) => stock === k)
      .slice(Math.max(0, st.count - (taken[k] ?? 0)));
    for (const [number] of over)
      issues.push({ code: 'stock', piece: pieces.findIndex((x) => x.sheet === number) });
  });

  // ---- styky: každý konec dílu uvnitř plochy musí po celé délce krýt další díl
  const joints: MeshJoint[] = [];
  const swapped = laps
    ? regionTraps(
        s.shapes.map((x) => x.map(swapPoint)),
        s.keep,
      )
    : [];
  for (const axis of ['u', 'v'] as const)
    for (const sign of [1, -1]) {
      if (!laps) break;
      const base = axis === 'u' ? region : swapped;
      const traps = sign > 0 ? base : base.map(mirrorTrap);
      const list = boxes.map((b, i) => {
        const x = axis === 'u' ? b : swapBox(b);
        const t = tails(sheet, pieces[i]!, axis);
        return {
          ...(sign > 0 ? x : mirrorBox(x)),
          ends: t && sign < 0 ? { start: t.end, end: t.start } : t,
        };
      });
      const back = (u: number, v: number) => (axis === 'u' ? out(u * sign, v) : out(v, u * sign));
      list.forEach((a, i) => {
        const side: Side = (axis === 'u') === pieces[i]!.rotated ? 'w' : 'l';
        const lap = laps[side];
        const wires = layer.overlap?.rule === 'wires';
        const needMm = wires ? lap.requiredMm : lap.edgeMm;
        const row = list.filter((b, k) => k !== i && b.v0 < a.v1 && b.v1 > a.v0);
        const at = (t: Trap, k: 'l' | 'r', v: number) => {
          const [p, q] = k === 'l' ? [t.l0, t.l1] : [t.r0, t.r1];
          return p + ((q - p) * (v - t.v0)) / (t.v1 - t.v0);
        };
        const near = traps.filter(
          (t) =>
            t.v0 < a.v1 &&
            t.v1 > a.v0 &&
            Math.min(t.l0, t.l1) < a.u1 &&
            Math.max(t.r0, t.r1) > a.u1,
        );
        const lines = [a.u1, a.u1 - lap.edgeMm, ...row.map((b) => b.u0)];
        const cuts = [
          ...row.flatMap((b) => [b.v0, b.v1]),
          ...near.flatMap((t) => [
            t.v0,
            t.v1,
            ...[
              [t.l0, t.l1],
              [t.r0, t.r1],
            ].flatMap(([p, q]) =>
              lines.flatMap((u) =>
                (p! - u) * (q! - u) < 0 ? [t.v0 + ((t.v1 - t.v0) * (u - p!)) / (q! - p!)] : [],
              ),
            ),
          ]),
        ];
        const vs = [...new Set([a.v0, a.v1, ...cuts.filter((v) => v > a.v0 && v < a.v1)])].sort(
          (p, q) => p - q,
        );
        let worst: { haveMm: number; v: number } | null = null;
        const seams = new Map<number, [number, number]>();
        for (let k = 1; k < vs.length; k++) {
          if (vs[k]! - vs[k - 1]! < EPS) continue;
          const v = (vs[k]! + vs[k - 1]!) / 2;
          const t = near.find(
            (x) => x.v0 < v && x.v1 > v && at(x, 'l', v) < a.u1 - EPS && at(x, 'r', v) > a.u1 + EPS,
          );
          if (!t) continue;
          const left = at(t, 'l', v);
          let have = -Infinity;
          for (const b of row) {
            if (b.v0 > v || b.v1 < v || b.u1 <= a.u1 + EPS || b.u0 > a.u1 + EPS) continue;
            // díl, který kryje celé pole před stykem, přesah nepotřebuje
            if (b.u0 <= left + EPS) have = Infinity;
            else if (!wires) have = Math.max(have, a.u1 - b.u0);
            else if (a.ends && b.ends)
              have = Math.max(have, a.u1 - a.ends.end - b.u0 - b.ends.start);
            else have = Math.max(have, 0);
            if (have < Infinity) {
              const mid = (a.u1 + Math.max(b.u0, left)) / 2;
              const old = seams.get(mid);
              seams.set(mid, [
                Math.min(old?.[0] ?? v, vs[k - 1]!),
                Math.max(old?.[1] ?? v, vs[k]!),
              ]);
            }
          }
          // bez dalšího dílu už chybí plocha
          if (have === -Infinity || have >= needMm - EPS) continue;
          if (!worst || have < worst.haveMm) worst = { haveMm: have, v };
        }
        if (worst)
          issues.push({
            code: 'lap',
            piece: i,
            haveMm: Math.max(0, worst.haveMm),
            needMm,
            at: back(a.u1, worst.v),
          });
        // styk je společný, stačí ho zapsat z jedné strany
        if (sign > 0)
          for (const [u, [v0, v1]] of seams) joints.push({ a: back(u, v0), b: back(u, v1) });
      });
    }

  if (layer.maxStack) {
    let most = 0;
    const deep = regionTraps(rects, (inside) => {
      const count = inside.filter(Boolean).length;
      most = Math.max(most, count);
      return count > layer.maxStack!;
    });
    const [part] = regionParts(deep);
    if (part)
      issues.push({
        code: 'stack',
        count: most,
        at: out((part.u0 + part.u1) / 2, (part.v0 + part.v1) / 2),
      });
  }
  if (layer.jointShiftMm) {
    const shift = layer.jointShiftMm;
    let worst: { haveMm: number; at: Vec2 } | null = null;
    for (const x of joints)
      for (const y of others) {
        const haveMm = seamDistance(x, y);
        if (haveMm !== null && haveMm < shift - EPS && !(worst && worst.haveMm <= haveMm))
          worst = { haveMm, at: { x: (x.a.x + x.b.x) / 2, y: (x.a.y + x.b.y) / 2 } };
      }
    if (worst) issues.push({ code: 'shift', ...worst });
  }

  const { jointAreas } = layer;
  if (jointAreas)
    for (const x of joints) {
      const mm = outsideMm(x, jointAreas);
      if (mm > 1)
        issues.push({
          code: 'area',
          mm,
          at: { x: (x.a.x + x.b.x) / 2, y: (x.a.y + x.b.y) / 2 },
        });
    }

  const sheetM2 = [...used].reduce((sum, [, k]) => {
    const size = k === null ? sheet : sheet.stock[k];
    return sum + (size ? (size.lengthMm * size.widthMm) / 1e6 : 0);
  }, 0);
  const pieceM2 = pieces.reduce((sum, x) => sum + (x.l * x.w) / 1e6, 0);
  const coveredM2 = s.areaM2 - bare.reduce((sum, t) => sum + regionTrapM2(t), 0);
  return {
    issues,
    sheets: [...used.values()].filter((k) => k === null).length,
    stock: [...used.values()].filter((k) => k !== null).length,
    sheetM2,
    pieceM2,
    lapM2: Math.max(0, usedM2 - coveredM2),
    wasteM2: Math.max(0, sheetM2 - usedM2),
    notches,
    joints,
  };
}
const regionTrapM2 = (t: Trap) => (((t.r0 - t.l0 + t.r1 - t.l1) / 2) * (t.v1 - t.v0)) / 1e6;

/** Vzdálenost rovnoběžných styků, které leží vedle sebe; jinak null. */
function seamDistance(x: MeshJoint, y: MeshJoint): number | null {
  const [dx, dy] = [x.b.x - x.a.x, x.b.y - x.a.y];
  const len = Math.hypot(dx, dy);
  if (len < EPS) return null;
  const at = (v: Vec2) => {
    const [px, py] = [v.x - x.a.x, v.y - x.a.y];
    return { along: (px * dx + py * dy) / len, off: (px * dy - py * dx) / len };
  };
  const [p, q] = [at(y.a), at(y.b)];
  if (Math.abs(p.off - q.off) > 1) return null;
  const shared =
    Math.min(len, Math.max(p.along, q.along)) - Math.max(0, Math.min(p.along, q.along));
  return shared > 1 ? Math.abs(p.off) : null;
}

/** Délka styku, která neleží v žádné z oblastí; hranice oblasti ještě vyhoví. */
function outsideMm(x: MeshJoint, areas: readonly (readonly Vec2[])[]): number {
  const length = distance(x.a, x.b);
  const cuts = areas.flatMap((area) =>
    area.flatMap((p, i) => {
      const q = area[(i + 1) % area.length]!;
      const at = segmentIntersection(x.a, x.b, p, q);
      return at ? [at.t] : [];
    }),
  );
  const ts = [0, ...cuts, 1].sort((a, b) => a - b);
  return ts.slice(1).reduce((sum, t, i) => {
    const from = ts[i]!;
    const mid = lerp(x.a, x.b, (from + t) / 2);
    const inside = areas.some(
      (area) =>
        pointInPolygon(mid, area) ||
        area.some((p, k) => projectOnSegment(mid, p, area[(k + 1) % area.length]!).distance < 0.5),
    );
    return inside ? sum : sum + (t - from) * length;
  }, 0);
}

/** Sousední vrstva ve stejné poloze; napojení musí potvrdit uživatel. */
export interface MeshNeighbour {
  layerId: Id;
  /** Jiný typ tabule. */
  differs: boolean;
  /** Společná plocha vrstev a mezera mezi nimi, když se nepřekrývají. */
  overlapM2: number;
  gapMm: number;
  /** Zapsaný detail; null = čeká na potvrzení. */
  note: string | null;
}
/** Prostup, kterým síť prochází: dráty se neodstraňují, detail zapíše uživatel. */
export interface MeshOpening {
  id: Id;
  name: string;
  /** Dráty položených dílů, které prostup protíná; null = polohy drátů neznáme. */
  wires: number | null;
  note: string | null;
}

/** Plocha vrstvy v půdorysu po dílech bez zlomů. */
function planParts(s: MeshSetup): Vec2[][] {
  const shapes = s.shapes.map((x) => x.map((v) => meshToPlan(v, s.layer)));
  return regionTraps(shapes, s.keep).map((t) => [
    { x: t.l0, y: t.v0 },
    { x: t.r0, y: t.v0 },
    { x: t.r1, y: t.v1 },
    { x: t.l1, y: t.v1 },
  ]);
}
const gapOf = (a: readonly Vec2[], b: readonly Vec2[]) =>
  Math.min(
    ...a.flatMap((p) => b.map((q, i) => projectOnSegment(p, q, b[(i + 1) % b.length]!).distance)),
  );
/** Vrstvy ve stejné poloze, které se překrývají nebo jsou od sebe nejvýš jedno oko. */
function neighbours(s: MeshSetup, all: readonly MeshSetup[]): MeshNeighbour[] {
  const { position } = s.layer;
  const split = (x: MeshSetup) => !!x.layer.extent || x.layer.exclusions.length > 0;
  // dvě vrstvy přes celou desku leží na sobě, napojení mezi nimi není
  const near = all.filter(
    (o) =>
      o !== s && position !== 'other' && o.layer.position === position && (split(s) || split(o)),
  );
  if (!near.length) return [];
  const own = planParts(s);
  return near.flatMap((o): MeshNeighbour[] => {
    const other = planParts(o);
    if (!own.length || !other.length) return [];
    const overlapM2 = regionAreaM2(
      [...own, ...other],
      (inside) => inside.indexOf(true) < own.length && inside.lastIndexOf(true) >= own.length,
    );
    const gapMm =
      overlapM2 > 1e-6
        ? 0
        : Math.min(...own.flatMap((a) => other.map((b) => Math.min(gapOf(a, b), gapOf(b, a)))));
    const mesh = Math.max(
      ...[s, o].flatMap(({ sheet, layer }) => [
        sheet?.pitchLMm ?? 0,
        sheet?.pitchWMm ?? 0,
        2 * (layer.edgeCoverMm ?? 0),
      ]),
      1,
    );
    if (gapMm > mesh + EPS) return [];
    return [
      {
        layerId: o.layer.id,
        differs: o.layer.sheetId !== s.layer.sheetId,
        overlapM2,
        gapMm,
        // detail stačí zapsat u jedné z obou vrstev
        note:
          s.layer.joins?.find((x) => x.layerId === o.layer.id)?.note ??
          o.layer.joins?.find((x) => x.layerId === s.layer.id)?.note ??
          null,
      },
    ];
  });
}
/** Kolik drátů položených dílů prochází tvarem v osách vrstvy. */
function wiresIn(s: MeshSetup, hole: readonly Vec2[]): number | null {
  const sheet = s.sheet;
  if (!sheet?.ends || !sheet.pitchLMm || !sheet.pitchWMm || !s.layer.pieces.length) return null;
  const { ends } = sheet;
  let count = 0;
  for (const x of s.layer.pieces) {
    if (x.stock !== null) return null;
    const box = pieceBox(x);
    // podélné dráty stojí po šířce tabule, příčné po délce
    for (const side of ['l', 'w'] as const) {
      const [pitch, e0, e1, total, from, size] =
        side === 'l'
          ? [sheet.pitchLMm, ends.l0, ends.l1, sheet.lengthMm, x.sx, x.l]
          : [sheet.pitchWMm, ends.w0, ends.w1, sheet.widthMm, x.sy, x.w];
      const n = Math.floor((total - e0 - e1) / pitch + 1e-6);
      for (let i = 0; i <= n; i++) {
        const at = e0 + i * pitch - from;
        if (at < -EPS || at > size + EPS) continue;
        // otočením o 90° se obrátí směr šířky
        const alongU = (side === 'l') !== x.rotated;
        const pos = !alongU ? box.v0 + at : x.rotated ? box.u1 - at : box.u0 + at;
        const [a, b] = alongU
          ? [
              { x: pos, y: box.v0 },
              { x: pos, y: box.v1 },
            ]
          : [
              { x: box.u0, y: pos },
              { x: box.u1, y: pos },
            ];
        const hit =
          pointInPolygon(a, hole) ||
          pointInPolygon(b, hole) ||
          hole.some((p, k) => segmentIntersection(a, b, p, hole[(k + 1) % hole.length]!));
        if (hit) count++;
      }
    }
  }
  return count;
}

export interface MeshLayerResult extends MeshSetup {
  /** Napojení na sousední vrstvy a prostupy, kterými síť prochází. */
  joins: MeshNeighbour[];
  openings: MeshOpening[];
  /** null = vrstva nemá položené díly nebo chybí zadání. */
  check: MeshCheck | null;
  /** Položeno, zkontrolováno a bez nálezu. */
  done: boolean;
}
const INPUTS = ['foundation', 'floors', 'floorOrder', 'walls', 'wallNodes', 'rooms'] as const;
let last: { project: Project; result: MeshLayerResult[] } | undefined;
/** Všechny vrstvy sítě i s kontrolou uložené pokládky. */
export function foundationMeshes(p: Project): MeshLayerResult[] {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.result;
  const setups = (p.foundation?.meshes ?? []).map((layer) => meshSetup(p, layer));
  const checks = setups.map((s) =>
    s.sheet && s.laps && s.layer.pieces.length
      ? checkMesh(s, s.layer.pieces, [], stockTaken(p, s.layer, true))
      : null,
  );
  const t = setups.length ? foundationTakeoff(p) : null;
  const result = setups.map((s, i): MeshLayerResult => {
    const joins = neighbours(s, setups);
    const openings = (t?.features ?? []).flatMap((x): MeshOpening[] => {
      const f = p.foundation!.features.find((y) => y.id === x.id);
      if (f?.kind !== 'opening' || f.cutsMesh !== false) return [];
      const hole = x.polygon.map((v) => meshToLayer(v, s.layer));
      const touches = regionTraps([...s.shapes, hole], (all) => all.at(-1)! && s.keep(all));
      if (!touches.length) return [];
      return [{ id: x.id, name: f.name, wires: wiresIn(s, hole), note: f.meshDetail || null }];
    });
    const others = checks.flatMap((c, k) => (k === i || !c ? [] : c.joints));
    const check =
      checks[i] && s.layer.jointShiftMm
        ? checkMesh(s, s.layer.pieces, others, stockTaken(p, s.layer, true))
        : checks[i]!;
    return {
      ...s,
      joins,
      openings,
      check,
      done:
        !!check &&
        !check.issues.length &&
        !s.missing.length &&
        !s.tooBig.length &&
        // dvě různé sítě vedle sebe potřebují potvrzený detail
        !joins.some((x) => x.differs && x.note === null),
    };
  });
  last = { project: p, result };
  return result;
}
/** Zbytky ze skladu, které používají ostatní (nebo jen dřívější) vrstvy ze stejných tabulí. */
export function stockTaken(p: Project, layer: MeshLayer, earlier = false): number[] {
  const { meshes, sheets } = p.foundation!;
  const at = meshes.findIndex((x) => x.id === layer.id);
  const others = meshes.filter(
    (x, i) => x.sheetId === layer.sheetId && i !== at && (!earlier || i < at),
  );
  const stock = sheets.find((x) => x.id === layer.sheetId)?.stock ?? [];
  return stock.map((_, k) =>
    others.reduce(
      (n, x) => n + new Set(x.pieces.filter((v) => v.stock === k).map((v) => v.sheet)).size,
      0,
    ),
  );
}
/** Styky ostatních vrstev, proti kterým se hlídá posun. */
export const otherJoints = (p: Project, layerId: Id): MeshJoint[] =>
  foundationMeshes(p).flatMap((x) => (x.layer.id === layerId ? [] : (x.check?.joints ?? [])));
