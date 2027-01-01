import type { Id, MeshPiece, MeshSheet, Project } from '@ed/core';
import {
  type MeshCheck,
  type MeshJoint,
  type MeshPlace,
  type MeshSetup,
  boxPolygon,
  checkMesh,
  foundationMeshes,
  otherJoints,
  stockTaken,
  pieceBox,
  wireEnds,
} from './foundation-mesh';
import { type Box, type RegionPart, type Trap, regionParts, regionTraps } from './region';

const EPS = 0.01;
/** Kolik variant se nejvýš ověří úplnou kontrolou. */
const CHECKS = 60;

export interface MeshVariant {
  /** Čeho je nejméně: nových tabulí, nebo dílů na stavbě. */
  goal: 'sheets' | 'pieces';
  pieces: MeshPlace[];
  check: MeshCheck;
  /** Rovné řezy tabulí; výřezy u otvorů jsou v check.notches. */
  cuts: number;
}
// Jeden běh, včetně neúspěšných pokusů a opakování pro různé cíle.
const emptySearch = () => ({ patterns: 0, layouts: 0, packings: 0, checks: 0 });
export interface MeshProposal {
  search: ReturnType<typeof emptySearch>;
  variants: MeshVariant[];
  /** Méně nových tabulí nestačí ani plochou. */
  lowerBound: number;
}

interface Cell extends Box {
  rotated: boolean;
  /** Na které straně dílu je styk; tam musí zůstat okraj tabule od výrobce. */
  joint: { u0: boolean; u1: boolean; v0: boolean; v1: boolean };
}
/** Díl v osách tabule s mezí vzdálenosti krajních drátů u styků. */
interface Item {
  cell: Cell;
  l: number;
  w: number;
  limits: Record<'l' | 'w', readonly [number, number]>;
}
interface Pattern {
  swap: boolean;
  mu: boolean;
  mv: boolean;
  rotated: boolean;
  /** Délky prvních dílů v řadách, střídají se. `rest` = zbytek z konce předchozí řady. */
  first: readonly (number | 'rest')[];
  row: number;
}

const mirrorU = (t: Trap): Trap => ({ ...t, l0: -t.r0, l1: -t.r1, r0: -t.l0, r1: -t.l1 });
const mirrorV = (t: Trap): Trap => ({
  v0: -t.v1,
  v1: -t.v0,
  l0: t.l1,
  l1: t.l0,
  r0: t.r1,
  r1: t.r0,
});

interface Span {
  from: number;
  to: number;
  joint: [boolean, boolean];
}
/** Rozdělí délku na díly s přesahem; null = bez řezu to nejde. */
function spans(
  from: number,
  to: number,
  size: number,
  lap: number,
  first: number,
  min: number,
  cuts: boolean,
): Span[] | null {
  // pole kratší než tabule stačí jeden díl
  if (to - from <= size + EPS)
    return cuts || Math.abs(to - from - size) <= EPS ? [{ from, to, joint: [false, false] }] : null;
  const list: Span[] = [];
  let end = from + first;
  list.push({ from, to: end, joint: [false, true] });
  while (end < to - EPS) {
    const start = end - lap;
    if (start + size >= to - EPS) {
      const at = cuts ? Math.max(from, Math.min(start, to - min)) : to - size;
      list.push({ from: at, to, joint: [true, false] });
      break;
    }
    end = start + size;
    list.push({ from: start, to: end, joint: [true, true] });
  }
  return list;
}
function layPart(s: MeshSetup, part: { base: Trap[]; swapped: Trap[] }, x: Pattern): Cell[] | null {
  const { layer } = s;
  const sheet = s.sheet!;
  const laps = s.laps!;
  // osa řady: u bez záměny, jinak v
  const lengthwise = x.swap === x.rotated;
  const [size, cross] = lengthwise
    ? [sheet.lengthMm, sheet.widthMm]
    : [sheet.widthMm, sheet.lengthMm];
  const [lap, crossLap] = lengthwise
    ? [laps.l.edgeMm, laps.w.edgeMm]
    : [laps.w.edgeMm, laps.l.edgeMm];
  const min = Math.min(layer.minCutMm ?? 0, size, cross);
  let traps = x.swap ? part.swapped : part.base;
  if (x.mu) traps = traps.map(mirrorU);
  if (x.mv) traps = traps.map(mirrorV);
  const bottom = Math.min(...traps.map((t) => t.v0));
  const top = Math.max(...traps.map((t) => t.v1));
  const rows = spans(bottom, top, cross, crossLap, x.row, min, layer.allowCuts);
  if (!rows) return null;
  const cells: Cell[] = [];
  let rest = size;
  for (const [i, row] of rows.entries()) {
    const band = regionParts(traps, { u0: -Infinity, u1: Infinity, v0: row.from, v1: row.to });
    // úseky řady, ve kterých něco leží
    const fields: { u0: number; u1: number }[] = [];
    for (const b of band.sort((a, c) => a.u0 - c.u0)) {
      const prev = fields.at(-1);
      if (prev && b.u0 <= prev.u1 + EPS) prev.u1 = Math.max(prev.u1, b.u1);
      else fields.push({ u0: b.u0, u1: b.u1 });
    }
    const pick = x.first[i % x.first.length]!;
    let first = pick === 'rest' ? rest : pick;
    if (first <= lap + EPS || first < min) first = size;
    for (const f of fields) {
      const list = spans(f.u0, f.u1, size, lap, first, min, layer.allowCuts);
      if (!list) return null;
      const end = list.at(-1)!;
      rest = size - (end.to - end.from);
      for (const c of list) {
        const cell = { u0: c.from, u1: c.to, v0: row.from, v1: row.to };
        const inside = regionParts(traps, cell);
        if (!layer.allowCuts) {
          const area = (cell.u1 - cell.u0) * (cell.v1 - cell.v0);
          if (inside.length !== 1 || Math.abs(inside[0]!.areaMm2 - area) > 1) return null;
        }
        for (const { u0, u1, v0, v1 } of inside)
          cells.push({
            u0,
            u1,
            v0,
            v1,
            rotated: x.rotated,
            joint: {
              u0: c.joint[0] && u0 - cell.u0 < EPS,
              u1: c.joint[1] && cell.u1 - u1 < EPS,
              v0: row.joint[0] && v0 - cell.v0 < EPS,
              v1: row.joint[1] && cell.v1 - v1 < EPS,
            },
          });
      }
    }
  }
  return cells.map((c) => {
    let { u0, u1, v0, v1, joint: j } = c;
    if (x.mu) {
      [u0, u1] = [-u1, -u0];
      j = { ...j, u0: j.u1, u1: j.u0 };
    }
    if (x.mv) {
      [v0, v1] = [-v1, -v0];
      j = { ...j, v0: j.v1, v1: j.v0 };
    }
    return x.swap
      ? {
          u0: v0,
          u1: v1,
          v0: u0,
          v1: u1,
          rotated: c.rotated,
          joint: { u0: j.v0, u1: j.v1, v0: j.u0, v1: j.u1 },
        }
      : { u0, u1, v0, v1, rotated: c.rotated, joint: j };
  });
}

function toItem(s: MeshSetup, cell: Cell): Item {
  const [du, dv] = [cell.u1 - cell.u0, cell.v1 - cell.v0];
  const { joint: j, rotated } = cell;
  const ends = s.layer.overlap?.rule === 'wires' ? s.sheet!.ends : null;
  const limit = (on: boolean, mm: number | undefined) => (on && mm !== undefined ? mm : Infinity);
  // otočením o 90° se začátek šířky dostane na konec osy u
  const [l0, l1] = rotated ? [j.v0, j.v1] : [j.u0, j.u1];
  const [w0, w1] = rotated ? [j.u1, j.u0] : [j.v0, j.v1];
  return {
    cell,
    l: rotated ? dv : du,
    w: rotated ? du : dv,
    limits: {
      l: [limit(l0, ends?.l0), limit(l1, ends?.l1)],
      w: [limit(w0, ends?.w0), limit(w1, ends?.w1)],
    },
  };
}

interface Free {
  x: number;
  y: number;
  l: number;
  w: number;
}
interface Bin {
  sheet: number;
  stock: number | null;
  size: { l: number; w: number };
  free: Free[];
  items: { item: Item; x: number; y: number }[];
  /** Na tabuli je zamčený díl. */
  fixed: boolean;
  cuts: number;
}

/** Vyřízne obdélník z volného místa a vrátí, co zbude. */
function split(f: Free, x: number, y: number, l: number, w: number, loss: number): Free[] {
  const keep = (list: Free[]) => list.filter((v) => v.l > EPS && v.w > EPS);
  const left = x - f.x - loss;
  const right = f.x + f.l - x - l - loss;
  const below = y - f.y - loss;
  const above = f.y + f.w - y - w - loss;
  const [x1, y1] = [x + l + loss, y + w + loss];
  const columns = keep([
    { x: f.x, y: f.y, l: left, w: f.w },
    { x: x1, y: f.y, l: right, w: f.w },
    { x, y: f.y, l, w: below },
    { x, y: y1, l, w: above },
  ]);
  const rows = keep([
    { x: f.x, y: f.y, l: f.l, w: below },
    { x: f.x, y: y1, l: f.l, w: above },
    { x: f.x, y, l: left, w },
    { x: x1, y, l: right, w },
  ]);
  const biggest = (list: Free[]) => Math.max(0, ...list.map((v) => v.l * v.w));
  return biggest(columns) >= biggest(rows) ? columns : rows;
}

/** Polohy výřezu v ose tabule, při kterých krajní dráty vyhoví stykům. */
function offsets(
  sheet: MeshSheet,
  side: 'l' | 'w',
  item: Item,
  from: number,
  room: number,
  stock: boolean,
) {
  const need = item[side];
  if (need > room + EPS) return [];
  const [start, end] = item.limits[side];
  if (start === Infinity && end === Infinity) return [from];
  if (stock) return [];
  const pitch = side === 'l' ? sheet.pitchLMm! : sheet.pitchWMm!;
  const list = [from, from + room - need];
  for (let k = Math.ceil((from - EPS) / pitch); k * pitch <= from + room - need + EPS; k++)
    list.push(k * pitch);
  return list
    .filter((at) => {
      const t = at >= from - EPS ? wireEnds(sheet, side, at, need) : null;
      return t && t.start <= start + EPS && t.end <= end + EPS;
    })
    .sort((a, b) => a - b);
}

interface Packing {
  places: MeshPlace[];
  sheets: number;
  cuts: number;
}
function pack(
  s: MeshSetup,
  items: readonly Item[],
  fixed: readonly MeshPlace[],
  order: (a: Item, b: Item) => number,
  taken: readonly number[],
): Packing | null {
  const sheet = s.sheet!;
  const loss = sheet.cutLossMm;
  const bins: Bin[] = [];
  const left = sheet.stock.map((x, k) => Math.max(0, x.count - (taken[k] ?? 0)));
  const open = (number: number, stock: number | null): Bin => {
    const size = stock === null ? sheet : sheet.stock[stock]!;
    if (stock !== null) left[stock]!--;
    const [l, w] = [size.lengthMm, size.widthMm];
    const bin: Bin = {
      sheet: number,
      stock,
      size: { l, w },
      free: [{ x: 0, y: 0, l, w }],
      items: [],
      fixed: false,
      cuts: 0,
    };
    bins.push(bin);
    return bin;
  };
  const put = (bin: Bin, k: number, x: number, y: number, l: number, w: number) => {
    const f = bin.free[k]!;
    bin.cuts += [x - f.x, f.x + f.l - x - l, y - f.y, f.y + f.w - y - w].filter(
      (v) => v > EPS,
    ).length;
    bin.free.splice(k, 1, ...split(f, x, y, l, w, loss));
  };
  for (const x of fixed) {
    const bin =
      bins.find((b) => b.sheet === x.sheet) ??
      (x.stock === null || sheet.stock[x.stock] ? open(x.sheet, x.stock) : null);
    if (!bin) continue;
    bin.fixed = true;
    const k = bin.free.findIndex(
      (f) =>
        x.sx >= f.x - EPS &&
        x.sy >= f.y - EPS &&
        x.sx + x.l <= f.x + f.l + EPS &&
        x.sy + x.w <= f.y + f.w + EPS,
    );
    if (k >= 0) put(bin, k, x.sx, x.sy, x.l, x.w);
    // výřez, který sem rovným řezem nejde: zbytek tabule se už nepoužije
    else bin.free = [];
  }
  let number = Math.max(0, ...bins.map((b) => b.sheet));
  const fit = (bin: Bin, item: Item) => {
    let best: { k: number; x: number; y: number; rest: number } | null = null;
    bin.free.forEach((f, k) => {
      const [x] = offsets(sheet, 'l', item, f.x, f.l, bin.stock !== null);
      const [y] = offsets(sheet, 'w', item, f.y, f.w, bin.stock !== null);
      const rest = f.l * f.w - item.l * item.w;
      if (x !== undefined && y !== undefined && (!best || rest < best.rest))
        best = { k, x, y, rest };
    });
    return best as { k: number; x: number; y: number; rest: number } | null;
  };
  for (const item of [...items].sort(order)) {
    let target: { bin: Bin; at: NonNullable<ReturnType<typeof fit>> } | null = null;
    const attempt = (bin: Bin) => {
      const at = fit(bin, item);
      if (at && (!target || at.rest < target.at.rest)) target = { bin, at };
    };
    bins.forEach(attempt);
    if (!target) {
      // nejmenší vhodný zbytek ze skladu, potom nová tabule
      const stock = sheet.stock
        .map((x, k) => ({ k, area: x.lengthMm * x.widthMm }))
        .filter((x) => left[x.k]! > 0)
        .sort((a, b) => a.area - b.area);
      for (const k of [...stock.map((x) => x.k), null]) {
        const bin = open(number + 1, k);
        attempt(bin);
        if (target) {
          number++;
          break;
        }
        bins.pop();
        if (k !== null) left[k]!++;
      }
    }
    if (!target) return null;
    const { bin, at } = target as { bin: Bin; at: { k: number; x: number; y: number } };
    put(bin, at.k, at.x, at.y, item.l, item.w);
    bin.items.push({ item, x: at.x, y: at.y });
  }
  return {
    places: bins.flatMap((b) =>
      b.items.map(({ item, x, y }) => ({
        sheet: b.sheet,
        stock: b.stock,
        sx: x,
        sy: y,
        l: item.l,
        w: item.w,
        u: item.cell.u0,
        v: item.cell.v0,
        rotated: item.cell.rotated,
        locked: false,
      })),
    ),
    sheets: bins.filter((b) => b.stock === null).length,
    cuts: bins.reduce((sum, b) => sum + b.cuts, 0),
  };
}

const ORDERS: ((a: Item, b: Item) => number)[] = [
  (a, b) => b.l * b.w - a.l * a.w,
  (a, b) => b.l - a.l || b.w - a.w,
  (a, b) => b.w - a.w || b.l - a.l,
];
/** Stabilní pořadí dílů podle polohy, ať stejné zadání dá stejný plán. */
const byPlace = (a: Item, b: Item) =>
  a.cell.v0 - b.cell.v0 || a.cell.u0 - b.cell.u0 || a.cell.v1 - b.cell.v1 || a.cell.u1 - b.cell.u1;

/** Díl, který je na své tabuli sám, se nechá celý, když se do plochy vejde: ušetří řez. */
function grow(s: MeshSetup, region: readonly Trap[], pack: Packing, items: readonly Item[]) {
  const alone = new Map<number, number>();
  for (const x of pack.places) alone.set(x.sheet, (alone.get(x.sheet) ?? 0) + 1);
  const area = (b: Box) => regionParts(region, b).reduce((sum, p) => sum + p.areaMm2, 0);
  return pack.places.map((x): MeshPlace => {
    if (alone.get(x.sheet)! > 1 || x.stock !== null) return x;
    const cell = items.find((i) => i.cell.u0 === x.u && i.cell.v0 === x.v && i.l === x.l)?.cell;
    if (!cell) return x;
    let next = x;
    for (const side of ['l', 'w'] as const) {
      const full = side === 'l' ? s.sheet!.lengthMm : s.sheet!.widthMm;
      const more = full - next[side];
      if (more <= EPS) continue;
      const alongU = (side === 'l') !== next.rotated;
      const [back, on] = alongU ? [cell.joint.u0, cell.joint.u1] : [cell.joint.v0, cell.joint.v1];
      for (const at of [...(back ? [-more] : []), ...(on ? [0] : [])]) {
        const bigger: MeshPlace = {
          ...next,
          [side]: full,
          [side === 'l' ? 'sx' : 'sy']: 0,
          [alongU ? 'u' : 'v']: next[alongU ? 'u' : 'v'] + at,
        };
        const gain = area(pieceBox(bigger)) - area(pieceBox(next));
        if (Math.abs(gain - more * (side === 'l' ? next.w : next.l)) > 1) continue;
        next = bigger;
        break;
      }
    }
    return next;
  });
}

/** Navrhne pokládku. Zamčené díly zůstanou na místě i se svou tabulí. */
export function proposeMesh(
  s: MeshSetup,
  others: readonly MeshJoint[] = [],
  locked: readonly MeshPiece[] = s.layer.pieces.filter((x) => x.locked),
  /** Zbytky ze skladu, které už používají jiné vrstvy. */
  taken: readonly number[] = [],
): MeshProposal {
  const search = emptySearch();
  const { layer, laps, sheet } = s;
  const stockM2 = sheet?.stock.reduce(
    (sum, x, k) => sum + (Math.max(0, x.count - (taken[k] ?? 0)) * x.lengthMm * x.widthMm) / 1e6,
    0,
  );
  const lowerBound = sheet
    ? Math.max(
        0,
        Math.ceil((s.areaM2 - stockM2!) / ((sheet.lengthMm * sheet.widthMm) / 1e6) - 1e-6),
      )
    : 0;
  if (!sheet || !laps || s.missing.length || s.tooBig.length || s.areaM2 <= 0)
    return { variants: [], lowerBound, search };

  // ---- plocha, kterou zamčené díly nekryjí; u styku se od nich odečte přesah
  const region = regionTraps(s.shapes, s.keep);
  const inner = locked.flatMap((x) => {
    const b = pieceBox(x);
    const [lu, lv] = x.rotated ? [laps.w.edgeMm, laps.l.edgeMm] : [laps.l.edgeMm, laps.w.edgeMm];
    const goesOn = (box: Box) => regionParts(region, box).length > 0;
    const box = {
      u0: b.u0 + (goesOn({ ...b, u0: b.u0 - 1, u1: b.u0 }) ? lu : 0),
      u1: b.u1 - (goesOn({ ...b, u0: b.u1, u1: b.u1 + 1 }) ? lu : 0),
      v0: b.v0 + (goesOn({ ...b, v0: b.v0 - 1, v1: b.v0 }) ? lv : 0),
      v1: b.v1 - (goesOn({ ...b, v0: b.v1, v1: b.v1 + 1 }) ? lv : 0),
    };
    return box.u1 - box.u0 > EPS && box.v1 - box.v0 > EPS ? [boxPolygon(box)] : [];
  });
  const n = s.shapes.length;
  const shapes = [...s.shapes, ...inner];
  const keep = (all: readonly boolean[]) => s.keep(all.slice(0, n)) && all.indexOf(true, n) < 0;
  const parts = regionParts(regionTraps(shapes, keep));
  const swappedParts = regionParts(
    regionTraps(
      shapes.map((x) => x.map((v) => ({ x: v.y, y: v.x }))),
      keep,
    ),
  );
  const pairs = parts.map((x) => ({ base: x.traps, swapped: twin(x, swappedParts)?.traps ?? [] }));

  // ---- vzory pro každou souvislou část
  const shift = layer.jointShiftMm ?? 0;
  const corners = layer.corner === null ? [0, 1, 2, 3] : [layer.corner];
  const patterns: Pattern[] = [];
  for (const rotated of layer.allowRotate ? [false, true] : [false])
    for (const swap of [false, true]) {
      const lengthwise = swap === rotated;
      const [size, cross] = lengthwise
        ? [sheet.lengthMm, sheet.widthMm]
        : [sheet.widthMm, sheet.lengthMm];
      const [lap, crossLap] = lengthwise
        ? [laps.l.edgeMm, laps.w.edgeMm]
        : [laps.w.edgeMm, laps.l.edgeMm];
      const min = layer.minCutMm ?? 0;
      const ok = (v: number, limit: number) => v > limit + EPS && v >= min;
      const firsts: Pattern['first'][] = [[size]];
      const rows = [cross];
      if (layer.allowCuts) {
        firsts.push([size, 'rest']);
        if (ok(size / 2, lap)) firsts.push([size, size / 2], [size / 2]);
        if (shift && ok(size - shift, lap)) firsts.push([size - shift]);
        if (ok(cross / 2, crossLap)) rows.push(cross / 2);
        if (shift && ok(cross - shift, crossLap)) rows.push(cross - shift);
      }
      for (const corner of corners) {
        const right = corner === 1 || corner === 2;
        const upper = corner >= 2;
        for (const first of firsts)
          for (const row of rows)
            patterns.push({
              swap,
              rotated,
              first,
              row,
              mu: swap ? upper : right,
              mv: swap ? right : upper,
            });
      }
    }

  interface Candidate {
    items: Item[];
    packing: Packing;
  }
  const build = (cells: readonly Cell[]): Candidate | null => {
    search.layouts++;
    const items = cells.map((c) => toItem(s, c)).sort(byPlace);
    let best: Packing | null = null;
    for (const order of ORDERS) {
      search.packings++;
      const x = pack(s, items, locked, order, taken);
      if (
        x &&
        (!best || x.sheets < best.sheets || (x.sheets === best.sheets && x.cuts < best.cuts))
      )
        best = x;
    }
    return best && { items, packing: best };
  };
  const rank = (x: Candidate) => [x.packing.sheets, x.items.length, x.packing.cuts];
  const rankPieces = (x: Candidate) => [x.items.length, x.packing.sheets, x.packing.cuts];
  const less = (a: number[], b: number[]) => {
    const k = a.findIndex((v, i) => Math.abs(v - b[i]!) > 1e-9);
    return k < 0 ? 0 : a[k]! - b[k]!;
  };

  const options = pairs.map((pair) => {
    const seen = new Set<string>();
    return patterns.flatMap((x, order) => {
      search.patterns++;
      const cells = layPart(s, pair, x);
      if (!cells) return [];
      const key = cells
        .map((c) => [c.u0, c.v0, c.u1, c.v1].map((v) => v.toFixed(1)).join() + c.rotated)
        .sort()
        .join(';');
      if (seen.has(key)) return [];
      seen.add(key);
      const one = build(cells);
      return one ? [{ cells, one, order }] : [];
    });
  });
  if (options.some((x) => !x.length)) return { variants: [], lowerBound, search };
  const pool: Candidate[] = [];
  if (options.length <= 1) pool.push(...(options[0]?.map((x) => x.one) ?? []));
  else
    for (const by of [rank, rankPieces]) {
      // části se drží nejlepších vzorů a zkouší se, jestli jiný nevyužije odřezek od souseda
      const lists = options.map((x) =>
        [...x].sort((a, b) => less(by(a.one), by(b.one)) || a.order - b.order).slice(0, 8),
      );
      const chosen = lists.map(() => 0);
      const make = (pick: readonly number[]) => build(pick.flatMap((k, i) => lists[i]![k]!.cells));
      let best = make(chosen);
      if (best) pool.push(best);
      for (let round = 0; round < 2; round++)
        for (let i = 0; i < Math.min(lists.length, 12); i++)
          for (let k = 0; k < lists[i]!.length; k++) {
            if (k === chosen[i]) continue;
            const x = make(chosen.map((v, j) => (j === i ? k : v)));
            if (!x) continue;
            pool.push(x);
            if (!best || less(by(x), by(best)) < 0) {
              best = x;
              chosen[i] = k;
            }
          }
    }
  // zamčené díly pokryly všechno
  if (!parts.length) pool.push({ items: [], packing: { places: [], sheets: 0, cuts: 0 } });

  const fixed = locked.map(({ id: _id, ...x }) => x);
  const verify = (goal: MeshVariant['goal']): MeshVariant | null => {
    const by = goal === 'sheets' ? rank : rankPieces;
    const list = pool.map((x, i) => ({ x, i })).sort((a, b) => less(by(a.x), by(b.x)) || a.i - b.i);
    let best: MeshVariant | null = null;
    const score = (v: MeshVariant) => [
      v.check.issues.length,
      ...(goal === 'sheets'
        ? [v.check.sheets, v.pieces.length]
        : [v.pieces.length, v.check.sheets]),
      v.cuts + v.check.notches.length,
      v.check.wasteM2,
    ];
    for (const { x } of list.slice(0, CHECKS)) {
      // hotová varianta už lepší pořadí nemá
      const top = goal === 'sheets' ? [x.packing.sheets, x.items.length] : [x.items.length];
      if (
        best &&
        !best.check.issues.length &&
        top[0]! + (goal === 'pieces' ? fixed.length : 0) > score(best)[1]!
      )
        break;
      const whole = grow(s, region, x.packing, x.items);
      for (const places of [whole, x.packing.places]) {
        const pieces = [...fixed, ...places];
        search.checks++;
        const v: MeshVariant = {
          goal,
          pieces,
          check: checkMesh(s, pieces, others, taken),
          cuts: cutsOf(s, pieces),
        };
        if (!best || less(score(v), score(best)) < 0) best = v;
        if (whole.every((p, i) => p === x.packing.places[i])) break;
      }
    }
    return best;
  };
  const [a, b] = [verify('sheets'), verify('pieces')];
  const same = a && b && a.pieces.length === b.pieces.length && a.check.sheets === b.check.sheets;
  return { variants: [...(a ? [a] : []), ...(b && !same ? [b] : [])], lowerBound, search };
}

/** Návrh pokládky uložené vrstvy s ohledem na styky ostatních vrstev. */
export function proposeLayer(p: Project, layerId: Id): MeshProposal {
  const setup = foundationMeshes(p).find((x) => x.layer.id === layerId);
  return setup
    ? proposeMesh(setup, otherJoints(p, layerId), undefined, stockTaken(p, setup.layer))
    : { variants: [], lowerBound: 0, search: emptySearch() };
}

/** Rovné řezy: strany dílu, které neleží na okraji tabule; společný řez se počítá jednou. */
export function cutsOf(s: MeshSetup, pieces: readonly MeshPlace[]): number {
  const lines = new Set<string>();
  for (const x of pieces) {
    const size = x.stock === null ? s.sheet! : s.sheet!.stock[x.stock];
    if (!size) continue;
    const loss = s.sheet!.cutLossMm;
    const add = (axis: string, at: number, total: number) =>
      at > EPS && at < total - EPS && lines.add([x.sheet, axis, at.toFixed(1)].join());
    add('l', x.sx - loss, size.lengthMm);
    add('l', x.sx + x.l, size.lengthMm);
    add('w', x.sy - loss, size.widthMm);
    add('w', x.sy + x.w, size.widthMm);
  }
  return lines.size;
}

/** Stejná část plochy po záměně os. */
const twin = (x: RegionPart, list: readonly RegionPart[]) =>
  list.find(
    (y) =>
      Math.abs(y.u0 - x.v0) < 0.1 &&
      Math.abs(y.u1 - x.v1) < 0.1 &&
      Math.abs(y.v0 - x.u0) < 0.1 &&
      Math.abs(y.v1 - x.u1) < 0.1,
  );
