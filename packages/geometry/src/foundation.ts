import type { FoundationFormwork, FoundationSegment, FoundationStrip, Id, Project } from '@ed/core';
import { exposedEdgeMm } from './exposed-edge';
import { wallHalves, wallJointsByNode, wallOutlines } from './outline';
import { type WallAxis, floorWalls } from './plan';
import { areaM2 } from './polygon';
import { ownedAreasM2, regionAreaM2, sharedAreasM2 } from './region';
import { detectRooms } from './rooms';
import {
  type SlabSide,
  crossesItself,
  featureRange,
  shapePolygon,
  slabOutline,
} from './foundation-slab';
import { roomFloors } from './resolve';
import { lineIntersection } from './segment';
import {
  type Vec2,
  add as add2,
  cross,
  distance,
  dot,
  normalize,
  perpLeft,
  scale,
  sub,
} from './vec2';

/** Díl základu se svislými stěnami. Výšky jsou nad ±0. */
export interface FootingPiece {
  stripId: Id;
  /** Úsek pasu; u stěny s celým pasem podle typu je to ID stěny. */
  runId: Id;
  /** Úsek, nebo uzel u výplně styku tří a víc pasů. */
  sourceId: Id;
  /** null = pas s vlastní osou. */
  wallId: Id | null;
  floorId: Id;
  polygon: Vec2[];
  /** Půdorys bez místa, které patří jinému pasu se stejnou horní hranou. */
  areaM2: number;
  z0: number;
  z1: number;
}
export interface FoundationIssue {
  /**
   * noOutline = nejnižší podlaží nemá uzavřený obrys, deska se nepočítá; noWalls = pas nemá žádný
   * úsek; lostWall = pas odkazuje na smazanou stěnu; zeroLength = úsek po změně stěny neleží v její
   * délce; duplicate = stěna má víc pasů se stejnou horní hranou, počítá se první; uncovered =
   * obvodová nebo nosná stěna nejnižšího podlaží bez pasu; blockHeight = výška pasu není násobkem
   * výšky tvarovky; sharpJoint = pasy se stýkají v tak ostrém úhlu, že roh zůstal otevřený; overlap
   * = pas zabírá stejné místo jako pas z jiného betonu, etapy, tvarovky nebo deska; noStripOutline =
   * pasy netvoří uzavřený obvod; outlineBroken = obrys desky se kříží nebo ho přesah zrušil;
   * featureOutside = část tvaru areaM2 leží mimo desku a nepočítá se; featureCross = tvar se kříží;
   * featureImpact = u otvoru není určeno, zda vynechá vrstvy a síť.
   */
  code:
    | 'noOutline'
    | 'noWalls'
    | 'lostWall'
    | 'zeroLength'
    | 'duplicate'
    | 'uncovered'
    | 'blockHeight'
    | 'sharpJoint'
    | 'overlap'
    | 'noStripOutline'
    | 'outlineBroken'
    | 'featureOutside'
    | 'featureCross'
    | 'featureImpact';
  featureId?: Id;
  areaM2?: number;
  stripId?: Id;
  runId?: Id;
  wallIds?: Id[];
  /** Komu společné místo při překryvu patří; null = desce. */
  otherId?: Id | null;
  volumeM3?: number;
}
/** Jeden úsek pasu s hodnotami, které pro něj platí. */
export interface FoundationRun {
  id: Id;
  stripId: Id;
  /** null = celá stěna podle typu. */
  segment: FoundationSegment | null;
  wallId: Id | null;
  floorId: Id;
  /** Konce osy v souřadnicích podlaží bez přesahů. */
  a: Vec2;
  b: Vec2;
  axisM: number;
  widthMm: number;
  heightMm: number;
  topMm: number;
  bottomMm: number;
  offsetMm: number;
  formwork: FoundationFormwork | null;
  stage: number | null;
  /** Plocha dělená šířkou; rohy se počítají jednou. */
  lengthM: number;
  volumeM3: number;
  /** null = bednění není zadané nebo je pas z tvarovek. */
  formworkM2: number | null;
}
export interface StripTakeoff {
  strip: FoundationStrip;
  /** Horní hrana podle typu; bez zadané kóty spodek desky. */
  topMm: number;
  runs: FoundationRun[];
  /** Součet délek os. */
  axisM: number;
  lengthM: number;
  areaM2: number;
  /** null = ztracené bednění bez zadaného betonu na kus. */
  concreteM3: number | null;
  formworkM2: number | null;
  blocks: number;
  rows: number;
  rebarKg: number | null;
  /** Podíl stěn na délce pasu, součet 1; null = úseky s vlastní osou. */
  walls: { wallId: Id | null; share: number }[];
}
export interface FoundationLayerTakeoff {
  polygons: Vec2[][];
  name: string;
  thicknessMm: number;
  /** Ekvivalentní plocha při plné tloušťce: čistý objem dělený tloušťkou. */
  areaM2: number;
  /** Čistý objem bez pasů a zesílení, které do vrstvy zasahují; bez rezervy a nakypření. */
  volumeM3: number;
  grossM3: number;
  displacedM3: number;
  /** Odečty podle zdroje, m³. */
  displaced: { openings: number; slab: number; strips: number };
  z0: number;
  z1: number;
}
export interface FoundationTakeoff {
  floorId: Id | null;
  pieces: FootingPiece[];
  strips: StripTakeoff[];
  /** Obrys desky a vrstev pod ní. */
  polygons: Vec2[][];
  /** Strany obrysu desky; přesah u stěny jde změnit. */
  sides: SlabSide[];
  features: { id: Id; polygon: Vec2[] }[];
  slab: {
    /** Plocha obrysu bez odečtů. */
    grossM2: number;
    /** Čistá plocha bez otvorů. */
    areaM2: number;
    /** Plocha sítě: vynechá jen otvory, u kterých to uživatel určil. */
    meshM2: number;
    concreteM3: number;
    z0: number;
    z1: number;
  } | null;
  layers: FoundationLayerTakeoff[];
  /** null = chybí úroveň výkopu nebo není co kopat. */
  excavationM3: number | null;
  issues: FoundationIssue[];
}

/** Díl s úsekem, ke kterému patří; `joint` = výplň styku. */
interface Piece extends FootingPiece {
  run: FoundationRun & { tier: number };
  joint: boolean;
}

const NO_SLAB = { thicknessMm: 1, concrete: '', mesh: '', meshLayers: 1 };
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
    sides: [],
    features: [],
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
  const tiers = new Map<number, Map<Id, { from: number; to: number }[]>>();
  const covered = new Set<Id>();
  interface Run extends FoundationRun {
    axis: WallAxis;
    tier: number;
  }
  const runs: Run[] = [];
  for (const strip of f.strips) {
    const base = strip.topMm ?? slabBottom;
    const taken = tiers.get(base) ?? new Map<Id, { from: number; to: number }[]>();
    tiers.set(base, taken);
    const lost = new Set<Id>();
    const twice = new Set<Id>();
    const zero: Id[] = [];
    let found = 0;
    const add = (segment: FoundationSegment | null, wall: WallAxis, part: [number, number]) => {
      const length = distance(wall.a, wall.b);
      const u = normalize(sub(wall.b, wall.a));
      const [from, to] = part;
      const start = from <= 0;
      const end = to >= length;
      const id = segment?.id ?? wall.id;
      const a = start ? wall.a : add2(wall.a, scale(u, from));
      const b = end ? wall.b : add2(wall.a, scale(u, to));
      const s0 = from === (segment?.fromMm ?? 0) ? (segment?.startExtMm ?? 0) : 0;
      const s1 = to === Math.min(segment?.toMm ?? length, length) ? (segment?.endExtMm ?? 0) : 0;
      if (to - from + s0 + s1 < 1) return zero.push(id);
      const widthMm = segment?.widthMm ?? strip.widthMm;
      const heightMm = segment?.heightMm ?? strip.heightMm;
      const topMm = segment?.topMm ?? base;
      const offsetMm = segment?.offsetMm ?? 0;
      const key = runs.some((r) => r.axis.id === id) ? (`${id}@${from}` as Id) : id;
      runs.push({
        id,
        stripId: strip.id,
        segment,
        wallId: segment?.axis ? null : wall.id,
        floorId: segment?.axis?.floorId ?? p.walls[wall.id]!.floorId,
        a,
        b,
        axisM: (to - from + s0 + s1) / 1000,
        widthMm,
        heightMm,
        topMm,
        bottomMm: topMm - heightMm,
        offsetMm,
        formwork: strip.blocks ? null : (segment?.formwork ?? strip.formwork),
        stage: segment?.stage ?? strip.stage,
        lengthM: 0,
        volumeM3: 0,
        formworkM2: null,
        tier: base,
        axis: {
          id: key,
          // konec s přesahem už neleží v uzlu stěny
          startNode: start && !s0 ? wall.startNode : (`${key}:a` as Id),
          endNode: end && !s1 ? wall.endNode : (`${key}:b` as Id),
          a: s0 ? sub(a, scale(u, s0)) : a,
          b: s1 ? add2(b, scale(u, s1)) : b,
          thicknessMm: widthMm,
          ...(offsetMm && { shiftMm: offsetMm }),
        },
      });
      return 0;
    };
    const place = (segment: FoundationSegment | null, wallId: Id) => {
      const wall = axes.get(wallId);
      if (!wall) return lost.add(wallId);
      found++;
      covered.add(wallId);
      const length = distance(wall.a, wall.b);
      const own = {
        from: segment?.fromMm ?? 0,
        to: Math.min(segment?.toMm ?? length, length),
      };
      if (own.to - own.from < 1) return zero.push(segment?.id ?? wallId);
      const others = taken.get(wallId) ?? [];
      const free = others.reduce(
        (parts, o) =>
          parts.flatMap(({ from, to }) =>
            o.to <= from || o.from >= to
              ? [{ from, to }]
              : [
                  { from, to: o.from },
                  { from: o.to, to },
                ].filter((x) => x.to - x.from >= 1),
          ),
        [own],
      );
      if (free.length !== 1 || free[0]!.from !== own.from || free[0]!.to !== own.to)
        twice.add(wallId);
      taken.set(wallId, [...others, own]);
      for (const x of free) add(segment, wall, [x.from, x.to]);
      return 0;
    };
    for (const id of strip.wallIds) place(null, id);
    for (const s of strip.segments) {
      if (s.wallId) place(s, s.wallId);
      else if (s.axis) {
        found++;
        const { a, b } = s.axis;
        const node = (x: string) => `${s.id}:${x}` as Id;
        add(s, { id: s.id, startNode: node('a'), endNode: node('b'), a, b, thicknessMm: 0 }, [
          0,
          distance(a, b),
        ]);
      }
    }
    const { id: stripId } = strip;
    if (!found && !lost.size) issues.push({ code: 'noWalls', stripId });
    if (lost.size) issues.push({ code: 'lostWall', stripId, wallIds: [...lost] });
    for (const runId of zero) issues.push({ code: 'zeroLength', stripId, runId });
    if (twice.size) issues.push({ code: 'duplicate', stripId, wallIds: [...twice] });
    const { blocks } = strip;
    if (
      blocks &&
      [strip, ...runs.filter((r) => r.stripId === stripId)].some(
        (r) => Math.abs(r.heightMm % blocks.heightMm) > 0.5,
      )
    )
      issues.push({ code: 'blockHeight', stripId });
  }
  const pieces: Piece[] = [];
  for (const base of tiers.keys()) {
    const tier = new Map(runs.filter((r) => r.tier === base).map((r) => [r.axis.id, r]));
    const joined = joinAxes([...tier.values()].map((r) => r.axis));
    const sharp = new Set<Id>();
    const outlines = wallOutlines(joined, (a) => sharp.add(tier.get(a)!.id));
    for (const runId of sharp)
      issues.push({
        code: 'sharpJoint',
        stripId: runs.find((r) => r.id === runId)!.stripId,
        runId,
      });
    const push = (run: Run, sourceId: Id, polygon: Vec2[], joint: boolean) => {
      if (areaM2(polygon) < 1e-6) return;
      pieces.push({
        stripId: run.stripId,
        runId: run.id,
        sourceId,
        wallId: run.wallId,
        floorId: run.floorId,
        polygon,
        areaM2: 0,
        z0: run.bottomMm,
        z1: run.topMm,
        run,
        joint,
      });
    };
    for (const a of joined) push(tier.get(a.id)!, a.id, outlines.get(a.id)!, false);
    for (const { nodeId, polygon } of wallJointsByNode(joined, outlines)) {
      // výplň styku patří nejširšímu pasu
      const widest = joined
        .filter((a) => a.startNode === nodeId || a.endNode === nodeId)
        .reduce((a, b) => (b.thicknessMm > a.thicknessMm ? b : a));
      push(tier.get(widest.id)!, nodeId, polygon, true);
    }
  }
  // společné místo patří širšímu pasu, při shodě dřívějšímu v seznamu
  const order = new Map(f.strips.map((s, i) => [s.id, i]));
  pieces.sort(
    (a, b) => b.run.widthMm - a.run.widthMm || order.get(a.stripId)! - order.get(b.stripId)!,
  );
  for (const base of tiers.keys()) {
    const tier = pieces.filter((x) => x.run.tier === base);
    sharedAreasM2(tier.map((x) => x.polygon)).forEach((m2, i) => (tier[i]!.areaM2 = m2));
  }

  // ---- obrys desky a objemy po pásmech výšky
  const needsOutline = !!f.slab || f.layers.length > 0;
  const stripAxes = runs
    .filter((r) => r.floorId === floorId)
    .map(({ axis }) => {
      if (!axis.shiftMm) return axis;
      const by = scale(perpLeft(normalize(sub(axis.b, axis.a))), axis.shiftMm);
      return { ...axis, a: add2(axis.a, by), b: add2(axis.b, by), shiftMm: 0 };
    });
  const source =
    f.outline?.kind === 'own'
      ? f.outline.polygons
      : f.outline?.kind === 'strips'
        ? detectRooms(stripAxes).outlines
        : floor.outlines;
  const crossed = source.some(crossesItself);
  const { polygons, sides, lost } =
    needsOutline && !crossed
      ? slabOutline(
          source,
          f.slab,
          f.outline?.kind === 'strips' ? stripAxes : f.outline ? [] : floorWalls(p, floorId),
          (id) => (f.outline ? (runs.find((r) => r.axis.id === id)?.wallId ?? null) : id),
        )
      : { polygons: [], sides: [], lost: false };
  if (needsOutline) {
    if (crossed || lost) issues.push({ code: 'outlineBroken' });
    else if (!source.length) issues.push({ code: f.outline ? 'noStripOutline' : 'noOutline' });
  }
  const slabZ = { z0: slabBottom, z1: slabTop };
  // bez desky má smysl jen otvor, který vynechá vrstvy
  const features = f.features
    .filter((x) => f.slab || x.kind === 'opening')
    .map((x) => ({ ...x, ...featureRange(x, slabZ), polygon: shapePolygon(x.shape) }));
  const [nOut, nFeat] = [polygons.length, features.length];
  /** Tvary obrysu a prvků desky; za ně se přidávají pasy. */
  const plateShapes = [...polygons, ...features.map((x) => x.polygon)];
  const bands = (z0: number, z1: number, own: readonly { z0: number; z1: number }[]) => {
    const cuts = [z0, z1, ...own.flatMap((x) => [x.z0, x.z1])]
      .filter((z) => z >= z0 && z <= z1)
      .sort((a, b) => a - b);
    return cuts.slice(1).flatMap((to, i) => (to > cuts[i]! ? [{ from: cuts[i]!, to }] : []));
  };
  const inBand = (b: { from: number; to: number }) => (x: { z0: number; z1: number }) =>
    x.z0 < b.to && x.z1 > b.from;
  /** Je v pásmu a místě beton desky? */
  const concreteIn = (b: { from: number; to: number }) => {
    const slabHere = !!f.slab && inBand(b)(slabZ);
    const here = features.map(inBand(b));
    const at = (inside: readonly boolean[], kinds: readonly string[]) =>
      features.some((x, i) => here[i] && inside[nOut + i] && kinds.includes(x.kind));
    return (inside: readonly boolean[]) =>
      inside.indexOf(true) >= 0 &&
      inside.indexOf(true) < nOut &&
      !at(inside, ['opening', 'pocket']) &&
      (slabHere || at(inside, ['thickening', 'raise']));
  };
  const shared = new Map<string, { stripId: Id; otherId: Id | null; volumeM3: number }>();
  const mix = new Map(
    f.strips.map((s) => [s.id, s.blocks ? `blocks:${s.id}` : `concrete:${s.concrete}`]),
  );
  /** Tentýž pas z jednoho betonu může mít víc etap. */
  const pour = (x: Piece) => `${mix.get(x.stripId)}/${x.run.stage ?? ''}`;
  for (const b of bands(
    Math.min(...pieces.map((x) => x.z0)),
    Math.max(...pieces.map((x) => x.z1)),
    [...pieces, ...features, ...(f.slab ? [slabZ] : [])],
  )) {
    const h = (b.to - b.from) / 1000;
    const own = pieces.filter(inBand(b));
    const inSlab = concreteIn(b);
    const plate = [
      ...(f.slab && inBand(b)(slabZ) ? polygons : []),
      ...features
        .filter((x) => inBand(b)(x) && (x.kind === 'thickening' || x.kind === 'raise'))
        .map((x) => x.polygon),
    ];
    // co leží v desce, patří desce; v otvoru a kapse zůstane beton pasu
    ownedAreasM2([...plateShapes, ...own.map((x) => x.polygon)], own.length, (inside) =>
      inSlab(inside) ? -1 : Math.max(-1, inside.indexOf(true, nOut + nFeat) - nOut - nFeat),
    ).forEach((m2, i) => {
      own[i]!.run.volumeM3 += m2 * h;
    });
    for (const x of own) {
      const { formwork } = x.run;
      if (!formwork) continue;
      // o co se beton opře: deska, nebo jiný díl betonovaný dřív či současně
      const contact = [
        ...plate,
        ...own
          .filter((y) => y !== x && (y.run.stage ?? 0) <= (x.run.stage ?? 99))
          .map((y) => y.polygon),
      ];
      const [right, end, left, start] = [0, 1, 2, 3];
      const sides = x.joint
        ? x.polygon.map(() => formwork.left || formwork.right)
        : {
            [right]: formwork.right,
            [end]: formwork.end,
            [left]: formwork.left,
            [start]: formwork.start,
          };
      x.run.formworkM2 ??= 0;
      x.polygon.forEach((a, i) => {
        if (!sides[i]) return;
        const edge = exposedEdgeMm(a, x.polygon[(i + 1) % x.polygon.length]!, x.polygon, contact);
        x.run.formworkM2! += (edge / 1000) * h;
      });
    }
    const clash = (
      stripId: Id,
      otherId: Id | null,
      a: Vec2[][],
      c: Vec2[][],
      inA = (inside: readonly boolean[]) => inside.indexOf(true) < a.length,
    ) => {
      const m2 = regionAreaM2(
        [...a, ...c],
        (inside) => inside.indexOf(true, a.length) >= 0 && inA(inside),
      );
      if (m2 * h < 1e-6) return;
      const key = `${stripId}/${otherId}`;
      const old = shared.get(key);
      shared.set(key, { stripId, otherId, volumeM3: (old?.volumeM3 ?? 0) + m2 * h });
    };
    // díly z jedné betonáže se navzájem nehlásí
    const groups = new Map<string, Piece[]>();
    for (const x of own) {
      const key = `${x.stripId}/${pour(x)}`;
      groups.set(key, [...(groups.get(key) ?? []), x]);
    }
    const list = [...groups.values()];
    const shapes = (g: Piece[]) => g.map((x) => x.polygon);
    list.forEach((g, i) => {
      const { stripId } = g[0]!;
      if (plate.length) clash(stripId, null, plateShapes, shapes(g), inSlab);
      for (const other of list.slice(0, i))
        if (pour(other[0]!) !== pour(g[0]!))
          clash(stripId, other[0]!.stripId, shapes(other), shapes(g));
    });
  }
  for (const x of shared.values()) issues.push({ code: 'overlap', ...x });

  for (const x of pieces) x.run.lengthM += x.areaM2 / (x.run.widthMm / 1000);
  const sum = <T>(list: T[], of: (v: T) => number) => list.reduce((s, v) => s + of(v), 0);
  const strips = f.strips.map((strip): StripTakeoff => {
    const own = runs.filter((r) => r.stripId === strip.id);
    const lengthM = sum(own, (r) => r.lengthM);
    const byWall = new Map<Id | null, number>();
    for (const r of own) byWall.set(r.wallId, (byWall.get(r.wallId) ?? 0) + r.lengthM);
    const b = strip.blocks;
    const rowsOf = (heightMm: number) => (b ? Math.ceil(heightMm / b.heightMm - 1e-6) : 0);
    // úseky stejné výšky mají společné řady
    const count = b
      ? sum([...new Set(own.map((r) => r.heightMm))], (h) => {
          const m = sum(
            own.filter((r) => r.heightMm === h),
            (r) => r.lengthM,
          );
          return Math.ceil((m * 1000) / b.lengthMm - 1e-6) * rowsOf(h);
        })
      : 0;
    const forms = own.filter((r) => r.formworkM2 !== null);
    return {
      strip,
      topMm: strip.topMm ?? slabBottom,
      runs: own.map(({ axis: _axis, tier: _tier, ...r }) => r),
      axisM: sum(own, (r) => r.axisM),
      lengthM,
      areaM2: sum(
        pieces.filter((x) => x.stripId === strip.id),
        (x) => x.areaM2,
      ),
      concreteM3: !b
        ? sum(own, (r) => r.volumeM3)
        : b.concreteM3 === null
          ? null
          : count * b.concreteM3,
      formworkM2: forms.length ? sum(forms, (r) => r.formworkM2!) : null,
      blocks: count,
      rows: rowsOf(strip.heightMm),
      rebarKg: strip.rebarKgPerM === null ? null : lengthM * strip.rebarKgPerM,
      walls: lengthM ? [...byWall].map(([wallId, m]) => ({ wallId, share: m / lengthM })) : [],
    };
  });
  if (f.strips.length) {
    const bare = floorWalls(p, floorId).filter(
      (a) =>
        ['exterior', 'loadBearing'].includes(p.walls[a.id]!.type) &&
        !covered.has(a.id) &&
        !f.skippedWallIds.includes(a.id),
    );
    if (bare.length) issues.push({ code: 'uncovered', wallIds: bare.map((a) => a.id) });
  }

  // ---- deska, vrstvy a výkop
  const inOutline = (inside: readonly boolean[]) => {
    const first = inside.indexOf(true);
    return first >= 0 && first < nOut;
  };
  const inOpening = (inside: readonly boolean[], cuts: 'cutsLayers' | 'cutsMesh' | null) =>
    features.some((x, i) => x.kind === 'opening' && inside[nOut + i] && (!cuts || x[cuts]));
  const slabArea = polygons.reduce((s, o) => s + areaM2(o), 0);
  for (const x of features) {
    const { id: featureId } = x;
    if (polygons.length) {
      const outsideM2 = regionAreaM2(
        [x.polygon, ...polygons],
        (inside) => inside[0]! && inside.indexOf(true, 1) < 0,
      );
      if (outsideM2 > 1e-4) issues.push({ code: 'featureOutside', featureId, areaM2: outsideM2 });
    }
    if (crossesItself(x.polygon)) issues.push({ code: 'featureCross', featureId });
    const unclear =
      x.kind === 'opening' &&
      ((f.layers.length && x.cutsLayers === null) ||
        ((f.slab?.mesh || f.meshes.length) && x.cutsMesh === null));
    if (unclear) issues.push({ code: 'featureImpact', featureId });
  }
  let z = slabBottom;
  const layers = polygons.length
    ? f.layers.map((l): FoundationLayerTakeoff => {
        const z1 = z;
        z -= l.thicknessMm;
        // vrstva s vlastním přesahem má vlastní obrys, jinak dědí obrys desky
        const own =
          l.overhangMm === undefined
            ? null
            : slabOutline(source, { ...NO_SLAB, overhangMm: l.overhangMm }, [], () => null);
        if (own?.lost) issues.push({ code: 'outlineBroken' });
        const outline = own?.polygons ?? polygons;
        const n = outline.length;
        const layerShapes = [...outline, ...plateShapes];
        const displaced = { openings: 0, slab: 0, strips: 0 };
        let volumeM3 = 0;
        for (const b of bands(z, z1, [...pieces, ...features])) {
          const inSlab = concreteIn(b);
          const shapes = [...layerShapes, ...pieces.filter(inBand(b)).map((x) => x.polygon)];
          const m3 = ownedAreasM2(shapes, 4, (all) => {
            const first = all.indexOf(true);
            if (first < 0 || first >= n) return -1;
            const inside = all.slice(n);
            if (inOpening(inside, 'cutsLayers')) return 1;
            if (inSlab(inside)) return 2;
            return inside.indexOf(true, nOut + nFeat) >= 0 ? 3 : 0;
          }).map((m2) => (m2 * (b.to - b.from)) / 1000);
          volumeM3 += m3[0]!;
          displaced.openings += m3[1]!;
          displaced.slab += m3[2]!;
          displaced.strips += m3[3]!;
        }
        const grossM3 = (sum(outline, areaM2) * l.thicknessMm) / 1000;
        return {
          ...l,
          polygons: outline,
          z0: z,
          z1,
          grossM3,
          displaced,
          displacedM3: Math.max(0, grossM3 - volumeM3),
          volumeM3,
          areaM2: (volumeM3 * 1000) / l.thicknessMm,
        };
      })
    : [];
  let slab: FoundationTakeoff['slab'] = null;
  if (f.slab && polygons.length) {
    const zs = features.flatMap((x) => (x.kind === 'opening' ? [] : [x.z0, x.z1]));
    slab = {
      grossM2: slabArea,
      areaM2: regionAreaM2(plateShapes, (inside) => inOutline(inside) && !inOpening(inside, null)),
      meshM2: regionAreaM2(
        plateShapes,
        (inside) => inOutline(inside) && !inOpening(inside, 'cutsMesh'),
      ),
      concreteM3: sum(
        bands(Math.min(slabBottom, ...zs), Math.max(slabTop, ...zs), [slabZ, ...features]),
        (b) => (regionAreaM2(plateShapes, concreteIn(b)) * (b.to - b.from)) / 1000,
      ),
      ...slabZ,
    };
  }
  let dug = 0;
  if (f.groundMm !== null) {
    // jáma sahá od dna až k povrchu
    const pits = [
      ...pieces.map(({ polygon, z0 }) => ({ polygon, z0, z1: f.groundMm! })),
      ...polygons.map((polygon) => ({ polygon, z0: slabBottom, z1: f.groundMm! })),
      ...layers.flatMap((l) =>
        l.polygons.map((polygon) => ({ polygon, z0: l.z0, z1: f.groundMm! })),
      ),
      ...(polygons.length ? features : [])
        .filter((x) => x.kind === 'thickening')
        .map(({ polygon, z0 }) => ({ polygon, z0, z1: f.groundMm! })),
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
    pieces: pieces.map(({ run: _run, joint: _joint, ...x }) => x),
    strips,
    polygons,
    sides,
    features: features.map(({ id, polygon }) => ({ id, polygon })),
    slab,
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
      const c = cross(u, v);
      const half = wallHalves(w);
      // posunutý pas se napojí i tehdy, když konec leží jen u jeho osy
      const near = Math.abs(c) <= w.thicknessMm / 2 || (c <= half.left && c >= -half.right);
      if (s < 0 || s > len || !near) continue;
      const side = Math.sign(cross(u, sub(far, w.a)));
      const dir = normalize(sub(far, at));
      if (!side || Math.abs(cross(u, dir)) < 0.2) continue;
      const face = add2(w.a, scale(perpLeft(u), side > 0 ? half.left : -half.right));
      const hit = lineIntersection(at, dir, face, u);
      const reach = w.shiftMm ? w.thicknessMm + Math.abs(w.shiftMm) : 0;
      if (hit && hit.s > -reach && hit.s < distance(at, far)) return hit.point;
    }
    return at;
  };
  return merged.map((a) => ({
    ...a,
    a: shorten(a, a.startNode, a.a, a.b),
    b: shorten(a, a.endNode, a.b, a.a),
  }));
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
    ...(slab && !slab.mesh && !f.meshes.length ? [{ part: 'slab', field: 'mesh' } as const] : []),
    ...(slab && !slab.concrete ? [{ part: 'slab', field: 'concrete' } as const] : []),
  ];
}
