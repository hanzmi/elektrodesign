import type { FoundationStrip, Id, Project } from '@ed/core';
import { wallJointsByNode, wallOutlines } from './outline';
import { type WallAxis, floorWalls } from './plan';
import { areaM2, signedArea } from './polygon';
import { regionAreaM2, sharedAreasM2 } from './region';
import { roomFloors } from './resolve';
import { lineIntersection } from './segment';
import { type Vec2, add, cross, distance, dot, normalize, perpLeft, scale, sub } from './vec2';

/** Díl základu se svislými stěnami. Výšky jsou nad ±0. */
export interface FootingPiece {
  stripId: Id;
  /** Stěna, nebo uzel u výplně styku tří a víc pasů. */
  sourceId: Id;
  wallId: Id;
  polygon: Vec2[];
  /** Půdorys bez místa, které patří jinému pasu se stejnou horní hranou. */
  areaM2: number;
  z0: number;
  z1: number;
}
export interface FoundationIssue {
  /**
   * noOutline = nejnižší podlaží nemá uzavřený obrys, deska se nepočítá; noWalls = pas nemá žádnou
   * stěnu; duplicate = stěna má víc pasů se stejnou horní hranou, počítá se první; uncovered =
   * obvodová nebo nosná stěna nejnižšího podlaží bez pasu; blockHeight = výška pasu není násobkem
   * výšky tvarovky; overlap = pas zabírá stejné místo jako pas z jiného betonu, tvarovky nebo deska.
   */
  code: 'noOutline' | 'noWalls' | 'duplicate' | 'uncovered' | 'blockHeight' | 'overlap';
  stripId?: Id;
  wallIds?: Id[];
  /** Komu společné místo při překryvu patří; null = desce. */
  otherId?: Id | null;
  volumeM3?: number;
}
export interface StripTakeoff {
  strip: FoundationStrip;
  lengthM: number;
  areaM2: number;
  /** null = ztracené bednění bez zadaného betonu na kus. */
  concreteM3: number | null;
  blocks: number;
  rows: number;
  rebarKg: number | null;
  /** Podíl stěn na délce pasu, součet 1. */
  walls: { wallId: Id; share: number }[];
}
export interface FoundationLayerTakeoff {
  name: string;
  thicknessMm: number;
  /** Ekvivalentní plocha při plné tloušťce: čistý objem dělený tloušťkou. */
  areaM2: number;
  /** Čistý objem bez pasů, které do vrstvy zasahují; bez nákupní rezervy a nakypření. */
  volumeM3: number;
  grossM3: number;
  displacedM3: number;
  z0: number;
  z1: number;
}
export interface FoundationTakeoff {
  floorId: Id | null;
  pieces: FootingPiece[];
  strips: StripTakeoff[];
  /** Obrys desky a vrstev pod ní. */
  polygons: Vec2[][];
  slab: { areaM2: number; concreteM3: number; z0: number; z1: number } | null;
  layers: FoundationLayerTakeoff[];
  /** null = chybí úroveň výkopu nebo není co kopat. */
  excavationM3: number | null;
  issues: FoundationIssue[];
}

const INPUTS = ['foundation', 'floors', 'floorOrder', 'walls', 'wallNodes', 'rooms'] as const;
let last: { project: Project; result: FoundationTakeoff } | undefined;
/** Tvar a výměry základů. */
export function foundationTakeoff(p: Project): FoundationTakeoff {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.result;
  const result = compute(p);
  last = { project: p, result };
  return result;
}

/** Nejnižší podlaží; na něm leží deska. */
export function lowestFloorId(p: Project): Id | null {
  const floors = p.floorOrder.flatMap((id) => p.floors[id] ?? []);
  return (
    floors.reduce<(typeof floors)[number] | null>(
      (low, f) => (!low || f.elevationMm < low.elevationMm ? f : low),
      null,
    )?.id ?? null
  );
}

function compute(p: Project): FoundationTakeoff {
  const floorId = lowestFloorId(p);
  const f = p.foundation;
  const none = {
    floorId,
    pieces: [],
    strips: [],
    polygons: [],
    slab: null,
    layers: [],
    excavationM3: null,
    issues: [],
  };
  if (!floorId || !f) return none;
  const issues: FoundationIssue[] = [];
  const floor = roomFloors(p, floorId);
  const slabTop = p.floors[floorId]!.elevationMm - floor.base;
  const slabBottom = slabTop - (f.slab?.thicknessMm ?? 0);

  // ---- pasy
  const axes = new Map(p.floorOrder.flatMap((id) => floorWalls(p, id)).map((a) => [a.id, a]));
  const tiers = new Map<number, Map<Id, FoundationStrip>>();
  const covered = new Set<Id>();
  for (const strip of f.strips) {
    const top = strip.topMm ?? slabBottom;
    const tier = tiers.get(top) ?? new Map<Id, FoundationStrip>();
    tiers.set(top, tier);
    const walls = strip.wallIds.filter((id) => axes.has(id));
    if (!walls.length) issues.push({ code: 'noWalls', stripId: strip.id });
    const twice = walls.filter((id) => tier.has(id));
    if (twice.length) issues.push({ code: 'duplicate', stripId: strip.id, wallIds: twice });
    for (const id of walls) {
      covered.add(id);
      if (!tier.has(id)) tier.set(id, strip);
    }
    if (strip.blocks && Math.abs(strip.heightMm % strip.blocks.heightMm) > 0.5)
      issues.push({ code: 'blockHeight', stripId: strip.id });
  }
  const pieces: FootingPiece[] = [];
  for (const [top, tier] of tiers) {
    const own = [...tier].map(([id, strip]) => ({
      ...axes.get(id)!,
      thicknessMm: strip.widthMm,
    }));
    const joined = joinAxes(own);
    const outlines = wallOutlines(joined);
    const push = (strip: FoundationStrip, wallId: Id, sourceId: Id, polygon: Vec2[]) => {
      if (areaM2(polygon) < 1e-6) return;
      pieces.push({
        stripId: strip.id,
        sourceId,
        wallId,
        polygon,
        areaM2: 0,
        z0: top - strip.heightMm,
        z1: top,
      });
    };
    for (const a of joined) push(tier.get(a.id)!, a.id, a.id, outlines.get(a.id)!);
    for (const { nodeId, polygon } of wallJointsByNode(joined, outlines)) {
      // výplň styku patří nejširšímu pasu
      const widest = joined
        .filter((a) => a.startNode === nodeId || a.endNode === nodeId)
        .reduce((a, b) => (b.thicknessMm > a.thicknessMm ? b : a));
      push(tier.get(widest.id)!, widest.id, nodeId, polygon);
    }
  }
  // společné místo patří širšímu pasu, při shodě dřívějšímu v seznamu
  const order = new Map(
    [...f.strips].sort((a, b) => b.widthMm - a.widthMm).map((s, i) => [s.id, i]),
  );
  pieces.sort((a, b) => order.get(a.stripId)! - order.get(b.stripId)!);
  for (const top of tiers.keys()) {
    const tier = pieces.filter((x) => x.z1 === top);
    sharedAreasM2(tier.map((x) => x.polygon)).forEach((m2, i) => (tier[i]!.areaM2 = m2));
  }

  // ---- obrys desky a objemy po pásmech výšky
  const needsOutline = !!f.slab || f.layers.length > 0;
  if (needsOutline && !floor.outlines.length) issues.push({ code: 'noOutline' });
  const polygons = needsOutline
    ? floor.outlines.map((o) => offsetPolygon(o, f.slab?.overhangMm ?? 0))
    : [];
  const bands = (z0: number, z1: number, own: readonly FootingPiece[]) => {
    const cuts = [z0, z1, ...own.flatMap((x) => [x.z0, x.z1])]
      .filter((z) => z >= z0 && z <= z1)
      .sort((a, b) => a - b);
    return cuts.slice(1).flatMap((to, i) => (to > cuts[i]! ? [{ from: cuts[i]!, to }] : []));
  };
  const inBand = (b: { from: number; to: number }) => (x: FootingPiece) =>
    x.z0 < b.to && x.z1 > b.from;
  const net = new Map<Id, number>();
  const shared = new Map<string, { stripId: Id; otherId: Id | null; volumeM3: number }>();
  const mix = new Map(
    f.strips.map((s) => [s.id, s.blocks ? `blocks:${s.id}` : `concrete:${s.concrete}`]),
  );
  for (const b of bands(
    Math.min(...pieces.map((x) => x.z0)),
    Math.max(...pieces.map((x) => x.z1)),
    [...pieces, ...(f.slab ? [{ z0: slabBottom, z1: slabTop } as FootingPiece] : [])],
  )) {
    const h = (b.to - b.from) / 1000;
    const own = pieces.filter(inBand(b));
    const plate = f.slab && slabBottom < b.to && slabTop > b.from ? polygons : [];
    sharedAreasM2([...plate, ...own.map((x) => x.polygon)])
      .slice(plate.length)
      .forEach((m2, i) => {
        const { stripId } = own[i]!;
        net.set(stripId, (net.get(stripId) ?? 0) + m2 * h);
      });
    const clash = (stripId: Id, otherId: Id | null, a: Vec2[][], c: Vec2[][]) => {
      const m2 = regionAreaM2([...a, ...c], (inside) => {
        const first = inside.indexOf(true);
        return first < a.length && inside.indexOf(true, a.length) >= 0;
      });
      if (m2 * h < 1e-6) return;
      const key = `${stripId}/${otherId}`;
      const old = shared.get(key);
      shared.set(key, { stripId, otherId, volumeM3: (old?.volumeM3 ?? 0) + m2 * h });
    };
    const ids = [...new Set(own.map((x) => x.stripId))];
    const shapes = (id: Id) => own.filter((x) => x.stripId === id).map((x) => x.polygon);
    ids.forEach((id, i) => {
      if (plate.length) clash(id, null, plate, shapes(id));
      for (const other of ids.slice(0, i))
        if (mix.get(other) !== mix.get(id)) clash(id, other, shapes(other), shapes(id));
    });
  }
  for (const x of shared.values()) issues.push({ code: 'overlap', ...x });

  const strips = f.strips.map((strip): StripTakeoff => {
    const own = pieces.filter((x) => x.stripId === strip.id);
    const m2 = own.reduce((s, x) => s + x.areaM2, 0);
    const lengthM = m2 / (strip.widthMm / 1000);
    const byWall = new Map<Id, number>();
    for (const x of own) byWall.set(x.wallId, (byWall.get(x.wallId) ?? 0) + x.areaM2);
    const b = strip.blocks;
    const rows = b ? Math.ceil(strip.heightMm / b.heightMm - 1e-6) : 0;
    const count = b ? Math.ceil((lengthM * 1000) / b.lengthMm - 1e-6) * rows : 0;
    return {
      strip,
      lengthM,
      areaM2: m2,
      concreteM3: !b
        ? (net.get(strip.id) ?? 0)
        : b.concreteM3 === null
          ? null
          : count * b.concreteM3,
      blocks: count,
      rows,
      rebarKg: strip.rebarKgPerM === null ? null : lengthM * strip.rebarKgPerM,
      walls: [...byWall].map(([wallId, a]) => ({ wallId, share: a / m2 })),
    };
  });
  if (f.strips.length) {
    const bare = floorWalls(p, floorId).filter(
      (a) => ['exterior', 'loadBearing'].includes(p.walls[a.id]!.type) && !covered.has(a.id),
    );
    if (bare.length) issues.push({ code: 'uncovered', wallIds: bare.map((a) => a.id) });
  }

  // ---- vrstvy a výkop
  const slabArea = polygons.reduce((s, o) => s + areaM2(o), 0);
  let z = slabBottom;
  const layers = polygons.length
    ? f.layers.map((l): FoundationLayerTakeoff => {
        const z1 = z;
        z -= l.thicknessMm;
        const volumeM3 = bands(z, z1, pieces).reduce((sum, b) => {
          const shapes = [...polygons, ...pieces.filter(inBand(b)).map((x) => x.polygon)];
          const free = regionAreaM2(shapes, (inside) => {
            const at = inside.lastIndexOf(true);
            return at >= 0 && at < polygons.length;
          });
          return sum + (free * (b.to - b.from)) / 1000;
        }, 0);
        const grossM3 = (slabArea * l.thicknessMm) / 1000;
        return {
          ...l,
          z0: z,
          z1,
          grossM3,
          displacedM3: Math.max(0, grossM3 - volumeM3),
          volumeM3,
          areaM2: (volumeM3 * 1000) / l.thicknessMm,
        };
      })
    : [];
  let dug = 0;
  if (f.groundMm !== null) {
    // jáma sahá od dna až k povrchu
    const pits = [
      ...pieces.map((x) => ({ ...x, z1: f.groundMm! })),
      ...polygons.map((polygon) => ({ polygon, z0: z, z1: f.groundMm! }) as FootingPiece),
    ].filter((x) => x.z0 < x.z1);
    for (const b of bands(Math.min(...pits.map((x) => x.z0)), f.groundMm, pits))
      dug +=
        (regionAreaM2(
          pits.filter(inBand(b)).map((x) => x.polygon),
          (inside) => inside.includes(true),
        ) *
          (b.to - b.from)) /
        1000;
  }
  return {
    floorId,
    pieces,
    strips,
    polygons,
    slab:
      f.slab && polygons.length
        ? {
            areaM2: slabArea,
            concreteM3: (slabArea * f.slab.thicknessMm) / 1000,
            z0: slabBottom,
            z1: slabTop,
          }
        : null,
    layers,
    excavationM3: dug > 0 ? dug : null,
    issues,
  };
}

/**
 * Sjednotí uzly na stejném místě a volný konec, který leží v jiném pasu, zkrátí k jeho líci. Stěny
 * se totiž mohou stýkat i bez společného uzlu.
 */
function joinAxes(axes: WallAxis[]): WallAxis[] {
  const nodes: { id: Id; at: Vec2 }[] = [];
  const nodeAt = (id: Id, at: Vec2) => {
    const same = nodes.find((n) => distance(n.at, at) <= 1);
    if (!same) nodes.push({ id, at });
    return same?.id ?? id;
  };
  const merged = axes.map((a) => ({
    ...a,
    startNode: nodeAt(a.startNode, a.a),
    endNode: nodeAt(a.endNode, a.b),
  }));
  const ends = new Map<Id, number>();
  for (const a of merged)
    for (const n of [a.startNode, a.endNode]) ends.set(n, (ends.get(n) ?? 0) + 1);
  const shorten = (self: WallAxis, node: Id, at: Vec2, far: Vec2): Vec2 => {
    if (ends.get(node) !== 1) return at;
    for (const w of merged) {
      if (w.id === self.id) continue;
      const len = distance(w.a, w.b);
      if (!len) continue;
      const u = normalize(sub(w.b, w.a));
      const v = sub(at, w.a);
      const s = dot(v, u);
      if (s < 0 || s > len || Math.abs(cross(u, v)) > w.thicknessMm / 2) continue;
      const side = Math.sign(cross(u, sub(far, w.a)));
      const dir = normalize(sub(far, at));
      if (!side || Math.abs(cross(u, dir)) < 0.2) continue;
      const face = add(w.a, scale(perpLeft(u), (side * w.thicknessMm) / 2));
      const hit = lineIntersection(at, dir, face, u);
      if (hit && hit.s > 0 && hit.s < distance(at, far)) return hit.point;
    }
    return at;
  };
  return merged.map((a) => ({
    ...a,
    a: shorten(a, a.startNode, a.a, a.b),
    b: shorten(a, a.endNode, a.b, a.a),
  }));
}

/** Posune strany mnohoúhelníku ven (záporně dovnitř) a znovu je protne. */
export function offsetPolygon(polygon: readonly Vec2[], mm: number): Vec2[] {
  if (!mm) return [...polygon];
  const out = signedArea(polygon) > 0 ? -1 : 1;
  const n = polygon.length;
  const sides = polygon.flatMap((a, i) => {
    const b = polygon[(i + 1) % n]!;
    if (distance(a, b) < 0.5) return [];
    const u = normalize(sub(b, a));
    return [{ at: add(a, scale(perpLeft(u), out * mm)), u }];
  });
  return sides.map((s, i) => {
    const prev = sides[(i + sides.length - 1) % sides.length]!;
    return lineIntersection(prev.at, prev.u, s.at, s.u)?.point ?? s.at;
  });
}

export interface FoundationGap {
  /** Pohled pracovní plochy, ve kterém se údaj zadává. */
  part: 'strips' | 'slab';
  field: 'concrete' | 'rebarKgPerM' | 'concreteM3' | 'groundMm' | 'mesh';
  stripId?: Id;
}
/** Nezadané údaje, bez kterých výkaz není úplný. */
export function foundationGaps(p: Project): FoundationGap[] {
  const f = p.foundation;
  if (!f) return [];
  const { slab } = f;
  return [
    ...f.strips.flatMap((s): FoundationGap[] => {
      const own = { part: 'strips', stripId: s.id } as const;
      return [
        ...(s.concrete ? [] : [{ ...own, field: 'concrete' } as const]),
        ...(s.blocks && s.blocks.concreteM3 === null
          ? [{ ...own, field: 'concreteM3' } as const]
          : []),
        ...(s.rebarKgPerM === null ? [{ ...own, field: 'rebarKgPerM' } as const] : []),
      ];
    }),
    ...(f.groundMm === null && (f.strips.length || f.layers.length)
      ? [{ part: 'strips', field: 'groundMm' } as const]
      : []),
    ...(slab && !slab.mesh ? [{ part: 'slab', field: 'mesh' } as const] : []),
    ...(slab && !slab.concrete ? [{ part: 'slab', field: 'concrete' } as const] : []),
  ];
}
