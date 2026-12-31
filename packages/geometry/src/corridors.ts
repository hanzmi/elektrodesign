import type { Id, Opening, Project, ProtectionZone } from '@ed/core';
import { type WallAxis, floorWalls } from './plan';
import { bbox, pointInPolygon } from './polygon';
import { applies, hitsZone } from './protection';
import { type Pose, dirOf } from './devices';
import { detectRooms } from './rooms';
import { projectOnSegment } from './segment';
import { type Vec2, add, cross, distance, dot, normalize, perpLeft, scale, sub } from './vec2';

/**
 * Síť možných podlahových koridorů podlaží: čáry rovnoběžné se stěnami v zadaném odstupu od líce,
 * osy dveřních průchodů a kolmé odbočky k prvkům. Tělesem stěny čára prochází jen dveřmi, zezadu
 * k prvku (`fromBehind`) a s `allowWalls` kolmým prostupem mezi místnostmi, nikdy ven ze stavby;
 * zakázanou oblastí neprochází. Čistá a deterministická funkce modelu.
 */

export interface CorridorOptions {
  /** Odstup osy koridoru od líce hrubé stěny, mm (preference uživatele, ne hodnota z normy). */
  wallOffsetMm: number;
  allowDoors: boolean;
  /** Smí kolmo projít stěnou mezi dvěma místnostmi. */
  allowWalls?: boolean;
  /** Výška roviny vedení nad podlahou (kvůli výškám zakázaných oblastí), mm. */
  zMm: number;
  /** Síť pro potrubí: platí jen zakázané oblasti pro všechno, ne ty jen pro kabely. */
  pipes?: boolean;
}

/** Místo, které má být v síti dostupné (prvek, rozvaděč, uzel nakreslené trasy). */
export interface CorridorTerminal {
  key: string;
  at: Vec2;
  /** Směr kolmo od stěny do místnosti; null = volný bod, připojí se čárami všemi směry. */
  facing: Vec2 | null;
  /** Stěna, na které prvek je. */
  wallId: Id | null;
  /** Kabel smí přijít i zezadu skrz stěnu, na které prvek je. */
  fromBehind?: boolean;
}

export interface CorridorLink {
  a: number;
  b: number;
  /** Směr čáry (jednotkový); pro ohyby a křížení. */
  dir: Vec2;
  lenMm: number;
  /** `offset` = v zadaném odstupu, `open` = dál od stěn, `close` = blíž ke stěně, `spur` = odbočka. */
  place: 'offset' | 'open' | 'close' | 'spur' | 'door';
  /** Odbočka skrz stěnu na zadní stranu prvku (`CorridorTerminal.fromBehind`). */
  behind?: true;
  /** Prostup stěnou: `cross` = koridor pokračuje do sousední místnosti, `direct` = průvrt mezi
   * prvky zády k sobě (u posunutých i s úsekem těsně podél stěny, `along`). */
  through?: 'cross' | 'direct' | 'along';
}

export interface CorridorNet {
  nodes: Vec2[];
  links: CorridorLink[];
  /** Uzel sítě pro každé žádané místo. */
  terminals: Map<string, number>;
}

/** Vůle kabelu u ostění dveří, mm (geometrická tolerance, ne hodnota z normy). */
const JAMB_MM = 50;
const TOL = 20;
/** Osa dveří o tolik dál od stěny než pás je pořád koridor (úzká chodba), ne volná místnost. */
const NARROW_MM = 500;
/** Delší úsek uvnitř zdi už není kolmý prostup, čára by vedla stěnou podélně. */
const MAX_WALL_MM = 800;
/** O kolik smí být prvky zády k sobě posunuté, aby je spojil jeden šikmý průvrt, mm. */
const BACK_TO_BACK_MM = 25;
/** Do tohoto posunu vede kabel kolmo skrz stěnu a těsně podél ní, dál už koridorem, mm. */
const ALONG_WALL_MM = 1000;

interface Span {
  from: number;
  to: number;
}
interface CLine {
  o: Vec2;
  u: Vec2;
  span: Span;
  kind: 'offset' | 'spur' | 'door' | 'cross';
  /** Odbočka začíná v místě prvku a dosud nedojela k první čáře. */
  spurTo: number;
  behind?: boolean;
}

const PASSAGES: ReadonlySet<Opening['kind']> = new Set([
  'door',
  'frenchDoor',
  'pocketDoor',
  'liftSlide',
  'tiltSlide',
  'gate',
  'passage',
]);

/** Dveřní průchody po stěnách: otvory od podlahy, za kterými je na obou stranách interiér. */
export function floorPassages(p: Project, floorId: Id): Map<Id, Opening[]> {
  const walls = floorWalls(p, floorId);
  const inside = interiorOf(walls);
  const byId = new Map(walls.map((w) => [w.id, w]));
  const out = new Map<Id, Opening[]>();
  for (const o of Object.values(p.openings)) {
    const w = byId.get(o.wallId);
    if (!w || !PASSAGES.has(o.kind) || o.sillMm > 0) continue;
    const u = normalize(sub(w.b, w.a));
    const mid = add(w.a, scale(u, o.offsetMm));
    const n = scale(perpLeft(u), w.thicknessMm / 2 + 10);
    if (!inside(add(mid, n)) || !inside(sub(mid, n))) continue;
    out.set(w.id, [...(out.get(w.id) ?? []), o]);
  }
  for (const list of out.values()) list.sort((a, b) => a.offsetMm - b.offsetMm);
  return out;
}

const interiors = new WeakMap<Project, Map<Id, (p: Vec2) => boolean>>();

/** Vnější vývod se připojí na protějším líci. Bez jednoznačné vnitřní strany polohu neměníme. */
export function interiorFeed(p: Project, pose: Pose): Pose {
  const wall = pose.wallId && p.walls[pose.wallId];
  if (!wall) return pose;
  let floors = interiors.get(p);
  if (!floors) interiors.set(p, (floors = new Map()));
  let inside = floors.get(wall.floorId);
  if (!inside) {
    inside = interiorOf(floorWalls(p, wall.floorId));
    floors.set(wall.floorId, inside);
  }
  if (inside(pose)) return pose;
  const other = sub(pose, scale(dirOf(pose.rotationDeg), wall.thicknessMm));
  return inside(other) ? { ...pose, ...other, rotationDeg: pose.rotationDeg + 180 } : pose;
}

/** Test, zda bod leží uvnitř stavby; bez uzavřené místnosti platí všude. */
function interiorOf(walls: readonly WallAxis[]): (p: Vec2) => boolean {
  const rooms = detectRooms(walls).rooms.map((r) => r.axisPolygon);
  return rooms.length ? (p) => rooms.some((r) => pointInPolygon(p, r)) : () => true;
}

/** Plné úseky stěny po její ose (bez průchodů); konce přesahují o půl tloušťky kvůli rohům. */
function solidSpans(w: WallAxis, passages: readonly Opening[]): Span[] {
  const len = distance(w.a, w.b);
  const r = w.thicknessMm / 2;
  const out: Span[] = [];
  let from = -r;
  for (const o of passages) {
    const half = o.widthMm / 2 - JAMB_MM;
    if (half <= 0) continue;
    out.push({ from, to: o.offsetMm - half });
    from = o.offsetMm + half;
  }
  out.push({ from, to: len + r });
  return out.filter((s) => s.to > s.from);
}

interface Solid {
  wallId: Id;
  a: Vec2;
  u: Vec2;
  r: number;
  spans: Span[];
}

/** Úseky přímky o + t·u uvnitř těles stěn. */
function blocked(o: Vec2, u: Vec2, solids: readonly Solid[], except: Id | null): Span[] {
  const out: Span[] = [];
  const e = 0.5;
  /** Úsek parametru t, kde lo < x0 + t·k < hi. */
  const within = (x0: number, k: number, lo: number, hi: number): Span | null => {
    if (Math.abs(k) < 1e-9) return x0 > lo && x0 < hi ? { from: -Infinity, to: Infinity } : null;
    const t1 = (lo - x0) / k;
    const t2 = (hi - x0) / k;
    return { from: Math.min(t1, t2), to: Math.max(t1, t2) };
  };
  for (const s of solids) {
    if (s.wallId === except) continue;
    const rel = sub(o, s.a);
    const across = within(cross(s.u, rel), cross(s.u, u), -s.r + e, s.r - e);
    if (!across) continue;
    for (const sp of s.spans) {
      const along = within(dot(rel, s.u), dot(u, s.u), sp.from + e, sp.to - e);
      if (!along) continue;
      const from = Math.max(across.from, along.from);
      const to = Math.min(across.to, along.to);
      if (to > from) out.push({ from, to });
    }
  }
  return out.sort((x, y) => x.from - y.from);
}

/** Volné úseky přímky v mezích ±reach mezi překážkami. */
function freeSpans(block: readonly Span[], reach: number): Span[] {
  const out: Span[] = [];
  let from = -reach;
  for (const b of block) {
    if (b.from > from) out.push({ from, to: Math.min(b.from, reach) });
    from = Math.max(from, b.to);
  }
  if (from < reach) out.push({ from, to: reach });
  return out;
}

/** Plná tělesa stěn podlaží bez průchozích otvorů. */
function solidsOf(walls: readonly WallAxis[], passages: Map<Id, Opening[]>): Solid[] {
  return walls
    .filter((w) => distance(w.a, w.b) >= 1)
    .map((w) => ({
      wallId: w.id,
      a: w.a,
      u: normalize(sub(w.b, w.a)),
      r: w.thicknessMm / 2,
      spans: solidSpans(w, passages.get(w.id) ?? []),
    }));
}

/**
 * Počítadlo prostupů podlaží: kolikrát úsek v rovině podlahy prochází stěnou mimo dveře (jde jen
 * o ručně nakreslené trasy a vstup zezadu do rozvaděče)
 */
export function floorWallCrossings(p: Project, floorId: Id): (a: Vec2, b: Vec2) => number {
  const solids = solidsOf(floorWalls(p, floorId), floorPassages(p, floorId));
  return (a, b) => {
    const len = distance(a, b);
    if (len < 1) return 0;
    const u = normalize(sub(b, a));
    return solids.filter((s) => {
      // jen průchod z jedné strany stěny na druhou
      const da = cross(s.u, sub(a, s.a));
      const db = cross(s.u, sub(b, s.a));
      if (Math.sign(da) === Math.sign(db) || Math.min(Math.abs(da), Math.abs(db)) < s.r - 1)
        return false;
      return blocked(a, u, [s], null).some((x) => x.to > 0 && x.from < len);
    }).length;
  };
}

export function corridorNet(
  p: Project,
  floorId: Id,
  terminals: readonly CorridorTerminal[],
  opts: CorridorOptions,
): CorridorNet {
  const walls = floorWalls(p, floorId).filter((w) => distance(w.a, w.b) >= 1);
  const inside = interiorOf(walls);
  const passages = opts.allowDoors ? floorPassages(p, floorId) : new Map<Id, Opening[]>();
  const solids = solidsOf(walls, passages);
  const zones: ProtectionZone[] = Object.values(p.protectionZones).filter(
    (z) => z.floorId === floorId && (opts.pipes ? !z.targets : applies(z, 'power')),
  );
  const box = bbox([
    ...walls.flatMap((w) => [w.a, w.b]),
    ...terminals.map((t) => t.at),
    { x: 0, y: 0 },
  ]);
  const reach = Math.hypot(box.maxX - box.minX, box.maxY - box.minY) + 4 * opts.wallOffsetMm + 1000;

  const lines: CLine[] = [];
  const addLine = (l: CLine) => {
    // rovnoběžné stěny v jedné přímce dají tutéž čáru
    const same = lines.some(
      (x) =>
        x.kind === 'offset' &&
        l.kind === 'offset' &&
        Math.abs(cross(x.u, l.u)) < 1e-6 &&
        Math.abs(cross(x.u, sub(l.o, x.o))) < 1 &&
        distance(add(x.o, scale(x.u, x.span.from)), add(l.o, scale(l.u, l.span.from))) < 2 &&
        distance(add(x.o, scale(x.u, x.span.to)), add(l.o, scale(l.u, l.span.to))) < 2,
    );
    if (!same) lines.push(l);
  };

  for (const w of walls) {
    const len = distance(w.a, w.b);
    const u0 = normalize(sub(w.b, w.a));
    // jednotná orientace, ať na směru kreslení stěny nezáleží
    const flip = u0.x < -1e-9 || (Math.abs(u0.x) <= 1e-9 && u0.y < 0);
    const u = flip ? scale(u0, -1) : u0;
    const start = flip ? w.b : w.a;
    for (const side of [1, -1]) {
      const o = add(start, scale(perpLeft(u), side * (w.thicknessMm / 2 + opts.wallOffsetMm)));
      const free = freeSpans(blocked(o, u, solids, null), reach);
      const along = (s: Span) => s.to > 0 && s.from < len;
      for (const span of free) if (along(span)) addLine({ o, u, span, kind: 'offset', spurTo: 0 });
      if (!opts.allowWalls) continue;
      // koridor podél stěny pokračuje kolmo skrz příčnou stěnu do sousední místnosti
      for (let i = 0; i + 1 < free.length; i++) {
        const [x, y] = [free[i]!, free[i + 1]!];
        const half = (y.from - x.to) / 2;
        if ((!along(x) && !along(y)) || half * 2 > MAX_WALL_MM) continue;
        const mid = add(o, scale(u, x.to + half));
        if (![-1, 1].every((k) => inside(add(mid, scale(u, k * (half + 10)))))) continue;
        const side = half + opts.wallOffsetMm + NARROW_MM;
        const c = x.to + half;
        lines.push({
          o: mid,
          u,
          span: { from: Math.max(x.from - c, -side), to: Math.min(y.to - c, side) },
          kind: 'cross',
          spurTo: 0,
        });
      }
    }
    for (const d of passages.get(w.id) ?? []) {
      const o = add(w.a, scale(u0, d.offsetMm));
      const n = perpLeft(u0);
      const span = freeSpans(blocked(o, n, solids, null), reach).find(
        (s) => s.from < 0 && s.to > 0,
      );
      if (span) addLine({ o, u: n, span, kind: 'door', spurTo: 0 });
    }
  }

  // odbočky k prvkům a volným bodům
  const own = new Map<string, number[]>();
  for (const t of terminals) {
    const ids: number[] = [];
    const ray = (u: Vec2, host: Id | null, both: boolean, behind = false) => {
      const span = freeSpans(blocked(t.at, u, solids, host), reach).find(
        (s) => s.from <= 1 && s.to > 1,
      );
      if (!span) return;
      ids.push(lines.length);
      lines.push({
        o: t.at,
        u,
        span: both ? span : { from: 0, to: span.to },
        kind: 'spur',
        spurTo: 0,
        behind,
      });
    };
    const host =
      t.wallId ??
      walls.find((w) => projectOnSegment(t.at, w.a, w.b).distance < w.thicknessMm / 2 - 1)?.id ??
      null;
    const wall = walls.find((w) => w.id === host);
    if (wall) {
      const n0 = perpLeft(normalize(sub(wall.b, wall.a)));
      const far = wall.thicknessMm + opts.wallOffsetMm / 2;
      const back = t.facing && t.fromBehind ? scale(t.facing, -1) : null;
      const dirs = t.facing ? [t.facing] : [n0, scale(n0, -1)];
      // zásuvka na vnější straně fasády: kabel přichází zevnitř
      const usable = dirs.filter((n) => inside(add(t.at, scale(n, wall.thicknessMm / 2 + 5))));
      for (const n of usable.length ? usable : dirs.map((d) => scale(d, -1)))
        if (usable.length || inside(add(t.at, scale(n, far)))) ray(n, host, false);
      // za stěnou musí být místnost, ne venek
      if (back && usable.length && inside(add(t.at, scale(back, far))))
        ray(back, host, false, true);
    } else {
      const near = walls
        .map((w) => ({ w, d: projectOnSegment(t.at, w.a, w.b).distance }))
        .sort((x, y) => x.d - y.d || x.w.id.localeCompare(y.w.id))[0];
      const u = near ? normalize(sub(near.w.b, near.w.a)) : { x: 1, y: 0 };
      ray(u, null, true);
      ray(perpLeft(u), null, true);
    }
    own.set(t.key, ids);
  }

  const nodes: Vec2[] = [];
  const byPoint = new Map<string, number>();
  const nodeAt = (v: Vec2): number => {
    const k = `${Math.round(v.x)},${Math.round(v.y)}`;
    const hit = byPoint.get(k);
    if (hit !== undefined) return hit;
    nodes.push({ x: v.x, y: v.y });
    byPoint.set(k, nodes.length - 1);
    return nodes.length - 1;
  };
  const on: { t: number; n: number }[][] = lines.map(() => []);
  const at = new Map<string, number>();
  for (const t of terminals) {
    const n = nodeAt(t.at);
    at.set(t.key, n);
    for (const l of own.get(t.key)!) on[l]!.push({ t: 0, n });
  }
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) {
      const x = lines[i]!;
      const y = lines[j]!;
      if (x.kind === 'cross' && y.kind === 'cross') continue;
      const den = cross(x.u, y.u);
      if (Math.abs(den) < 0.02) continue;
      const rel = sub(y.o, x.o);
      const s = cross(rel, y.u) / den;
      const t = cross(rel, x.u) / den;
      if (s < x.span.from - 0.5 || s > x.span.to + 0.5) continue;
      if (t < y.span.from - 0.5 || t > y.span.to + 0.5) continue;
      const pt = add(x.o, scale(x.u, s));
      const n = nodeAt({ x: Math.round(pt.x * 10) / 10, y: Math.round(pt.y * 10) / 10 });
      on[i]!.push({ t: s, n });
      on[j]!.push({ t, n });
      // první protnutá čára ukončuje kolmou odbočku
      for (const [l, v] of [
        [x, s],
        [y, t],
      ] as const)
        if (l.kind === 'spur' && Math.abs(v) > 1 && (l.spurTo === 0 || Math.abs(v) < l.spurTo))
          l.spurTo = Math.abs(v);
    }

  const gap = (v: Vec2) =>
    Math.min(
      Infinity,
      ...solids.flatMap((s) =>
        s.spans.map(
          (sp) =>
            projectOnSegment(v, add(s.a, scale(s.u, sp.from)), add(s.a, scale(s.u, sp.to)))
              .distance - s.r,
        ),
      ),
    );
  const links: CorridorLink[] = [];
  const seen = new Set<string>();
  const pass = (a: number, b: number, dir: Vec2, through: NonNullable<CorridorLink['through']>) => {
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (a === b || seen.has(key)) return;
    if (zones.some((z) => hitsZone(z, nodes[a]!, nodes[b]!, opts.zMm))) return;
    const lenMm = distance(nodes[a]!, nodes[b]!);
    links.push({ a, b, dir, lenMm, place: 'offset', through });
    seen.add(key);
  };
  const sameAxis = (a: Id, b: Id) => {
    if (a === b) return true;
    const x = walls.find((w) => w.id === a);
    const y = walls.find((w) => w.id === b);
    if (!x || !y || Math.abs(x.thicknessMm - y.thicknessMm) > 1) return false;
    const u = normalize(sub(x.b, x.a));
    return [y.a, y.b].every((v) => Math.abs(cross(u, sub(v, x.a))) < 1);
  };
  if (opts.allowWalls)
    terminals.forEach((x, i) => {
      for (const y of terminals.slice(i + 1)) {
        if (!x.facing || !y.facing || !x.wallId || !y.wallId) continue;
        const d = sub(y.at, x.at);
        // příčka v T-styku dělí stěnu na kusy, proto rozhoduje společná osa, ne tatáž stěna
        const thick = walls.find((w) => w.id === x.wallId)?.thicknessMm;
        if (!sameAxis(x.wallId, y.wallId) || Math.abs(-dot(d, x.facing) - thick!) > 1) continue;
        const side = perpLeft(x.facing);
        const shift = dot(side, d);
        if (dot(x.facing, y.facing) > -0.99 || Math.abs(shift) > ALONG_WALL_MM) continue;
        if (Math.abs(shift) <= BACK_TO_BACK_MM) {
          pass(at.get(x.key)!, at.get(y.key)!, normalize(d), 'direct');
          continue;
        }
        // průvrt za jedním z prvků a zbytek po té straně stěny, kde je druhý
        const along = scale(side, shift);
        for (const [from, to, v] of [
          [x, y, along],
          [y, x, scale(along, -1)],
        ] as const) {
          const corner = sub(to.at, v);
          const u = normalize(v);
          const len = Math.abs(shift);
          if (blocked(corner, u, solids, null).some((b) => b.to > 1 && b.from < len - 1)) continue;
          const n = nodeAt(corner);
          pass(at.get(from.key)!, n, normalize(sub(corner, from.at)), 'direct');
          pass(n, at.get(to.key)!, u, 'along');
        }
      }
    });
  lines.forEach((l, i) => {
    const pts = on[i]!.sort((x, y) => x.t - y.t || x.n - y.n);
    if (l.kind === 'cross') {
      // jen mezi nejbližšími čarami na obou stranách stěny
      const k = pts.findIndex((x) => x.t > 0);
      if (k > 0) pass(pts[k - 1]!.n, pts[k]!.n, l.u, 'cross');
      return;
    }
    for (let k = 0; k + 1 < pts.length; k++) {
      const [x, y] = [pts[k]!, pts[k + 1]!];
      if (x.n === y.n) continue;
      const key = x.n < y.n ? `${x.n}-${y.n}` : `${y.n}-${x.n}`;
      if (seen.has(key)) continue;
      const a = nodes[x.n]!;
      const b = nodes[y.n]!;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const spur = l.kind === 'spur' && Math.max(Math.abs(x.t), Math.abs(y.t)) <= l.spurTo + 1;
      if (!spur && !inside(mid)) continue;
      if (zones.some((z) => hitsZone(z, a, b, opts.zMm))) continue;
      const g = spur || l.kind === 'door' ? 0 : gap(mid);
      const doorway =
        l.kind === 'door' && Math.min(Math.abs(x.t), Math.abs(y.t)) < opts.wallOffsetMm + 400;
      links.push({
        a: x.n,
        b: y.n,
        dir: l.u,
        lenMm: distance(a, b),
        place: spur
          ? 'spur'
          : doorway || (x.t < 0 && y.t > 0 && l.kind === 'door')
            ? 'door'
            : g > opts.wallOffsetMm + (l.kind === 'door' ? NARROW_MM : TOL)
              ? 'open'
              : g < opts.wallOffsetMm - TOL
                ? 'close'
                : 'offset',
        ...(spur && l.behind ? { behind: true as const } : {}),
      });
      seen.add(key);
    }
  });
  // uzly bez úseku (mimo stavbu, v zakázané oblasti) v síti nejsou
  const used = new Set([...at.values(), ...links.flatMap((l) => [l.a, l.b])]);
  const index = new Map<number, number>();
  const kept = nodes.filter((_, i) => {
    if (used.has(i)) index.set(i, index.size);
    return used.has(i);
  });
  return {
    nodes: kept,
    links: links.map((l) => ({ ...l, a: index.get(l.a)!, b: index.get(l.b)! })),
    terminals: new Map([...at].map(([k, n]) => [k, index.get(n)!])),
  };
}
