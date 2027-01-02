import {
  type Construction,
  type Id,
  type LayerLook,
  type Project,
  type Wall,
  layerLooks,
  surfaceConstruction,
} from '@ed/core';
import { applyPlacement } from './calibration';
import { foundationTakeoff } from './foundation';
import { interiorPoint } from './interior';
import { lintelObstacles } from './lintel-routing';
import { masonryCorners, masonryPlan } from './masonry';
import { masonryView } from './masonry-view';
import { openingWallSpan } from './opening';
import { wallOutlines } from './outline';
import { floorWalls } from './plan';
import { pointInPolygon } from './polygon';
import { type RegionFace, regionFaces } from './region';
import { roomFloors } from './resolve';
import { projectOnSegment } from './segment';
import { stairTakeoff } from './stairs';
import { type Vec2, distance, lerp } from './vec2';

/**
 * Společný prostorový model stavby pro 3D, řez a kontrolu kolizí. Výšky jsou absolutní nad ±0:
 * podlaží přidá svou výšku k výškám nad čistou podlahou. Stěna stojí na hrubé desce a její výška
 * už zahrnuje skladbu podlahy, stejně jako v kladečském plánu.
 */
export const SOLID_KINDS = [
  'wall',
  'layer',
  'lintel',
  'ring',
  'floorLayer',
  'ceilingLayer',
  'slab',
  'footing',
  'formBlock',
  'baseSlab',
  'baseLayer',
  'stair',
] as const;
export type SolidKind = (typeof SOLID_KINDS)[number];

export interface Solid {
  id: string;
  kind: SolidKind;
  floorId: Id;
  /** Stěna, otvor nebo místnost, ze které těleso vzniklo; u společné skladby podlaží. */
  sourceId: Id;
  name: string;
  /** Druh materiálu vrstvy ze skladby; u ostatních těles chybí. */
  look?: LayerLook;
  polygon: Vec2[];
  holes: Vec2[][];
  z0: number;
  z1: number;
}
export interface SpaceIssue {
  /**
   * wallShort = stěna nedosahuje ke stropu, wallHigh = vyčnívá nad skladbu stropu do vyššího
   * podlaží, floorOverlap = podlaží se výškově překrývají.
   */
  code: 'wallShort' | 'wallHigh' | 'floorOverlap';
  floorId: Id;
  sourceId: Id;
  mm: number;
}
export interface BuildingModel {
  solids: Solid[];
  issues: SpaceIssue[];
}

/** Stejná tělesa v souřadnicích projektu pro řez přes zarovnaná podlaží. */
export function placedBuildingModel(p: Project): BuildingModel {
  const model = buildingModel(p);
  return {
    ...model,
    solids: model.solids.map((s) => {
      const f = p.floors[s.floorId]!;
      const world = (v: Vec2) => applyPlacement(v, f.placement);
      return { ...s, polygon: s.polygon.map(world), holes: s.holes.map((h) => h.map(world)) };
    }),
  };
}

/** Horní hrana stěny nad čistou podlahou, mm. Výška stěny se měří od hrubé desky. */
export const wallTopMm = (p: Project, w: Pick<Wall, 'floorId' | 'heightMm'>) =>
  w.heightMm - (p.floors[w.floorId]?.conduitLayers?.floor.thicknessMm ?? 0);

const INPUTS = [
  'floors',
  'floorOrder',
  'walls',
  'wallNodes',
  'openings',
  'rooms',
  'foundation',
  'stairs',
  'constructions',
] as const;
let last: { project: Project; model: BuildingModel } | undefined;
export function buildingModel(p: Project): BuildingModel {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.model;
  const model = build(p);
  last = { project: p, model };
  return model;
}

function build(p: Project): BuildingModel {
  const solids: Solid[] = [];
  const issues: SpaceIssue[] = [];
  const lintels = lintelObstacles(p);
  const lookOf = layerLooks(p);
  for (const floorId of p.floorOrder) {
    const floor = p.floors[floorId];
    if (!floor) continue;
    const el = floor.elevationMm;
    const levels = roomFloors(p, floorId);
    const ceiling = floor.conduitLayers?.ceiling.thicknessMm ?? 0;
    const axes = floorWalls(p, floorId);
    const outlines = wallOutlines(axes);
    for (const axis of axes) {
      const w = p.walls[axis.id]!;
      const length = distance(axis.a, axis.b);
      const outline = outlines.get(w.id);
      if (!length || !outline) continue;
      const top = wallTopMm(p, w);
      const gap = floor.clearHeightMm - top;
      if (gap > 1) issues.push({ code: 'wallShort', floorId, sourceId: w.id, mm: gap });
      else if (-gap > ceiling + 1 && p.floorOrder.at(-1) !== floorId)
        issues.push({ code: 'wallHigh', floorId, sourceId: w.id, mm: -gap - ceiling });
      const [startL, endL, endR, startR] = outline;
      const u = { x: (axis.b.x - axis.a.x) / length, y: (axis.b.y - axis.a.y) / length };
      const n = { x: -u.y, y: u.x };
      /** Bod stěny: poloha podél osy (krajní řez jde po pokosu rohu) a podíl tloušťky. */
      const point = (s: number, t: number): Vec2 => {
        if (s <= 0) return lerp(startR, startL, t);
        if (s >= length) return lerp(endR, endL, t);
        const d = (t - 0.5) * w.thicknessMm;
        return { x: axis.a.x + u.x * s + n.x * d, y: axis.a.y + u.y * s + n.y * d };
      };
      const quad = (s0: number, s1: number, t0: number, t1: number) => [
        point(s0, t0),
        point(s1, t0),
        point(s1, t1),
        point(s0, t1),
      ];
      const holes = Object.values(p.openings)
        .filter((o) => o.wallId === w.id)
        .map((o) => {
          const { startMm, endMm } = openingWallSpan(o);
          const sill = o.sillMm + levels.at(w, o.offsetMm, o.floorRoomId) - levels.base;
          return {
            from: Math.max(0, startMm),
            to: Math.min(length, endMm),
            // pod dveřmi a průchodem stěna není ani ve skladbě podlahy
            z0: o.sillMm === 0 && o.kind !== 'window' ? -levels.base : sill,
            z1: sill + o.heightMm,
          };
        });
      const beams = lintels
        .filter((l) => l.wallId === w.id)
        .map((l) => {
          const o = p.openings[l.openingId]!;
          const z0 = levels.at(w, o.offsetMm, o.floorRoomId) - levels.base + l.top;
          return {
            openingId: l.openingId,
            from: Math.max(0, l.lo),
            to: Math.min(length, l.hi),
            z0,
            z1: Math.min(z0 + l.height, top),
          };
        });
      const layers = wallLayers(w, levels);
      const cuts = [
        ...new Set([0, length, ...[...holes, ...beams].flatMap((h) => [h.from, h.to])]),
      ].sort((a, b) => a - b);
      cuts.slice(1).forEach((s1, i) => {
        const s0 = cuts[i]!;
        const mid = (s0 + s1) / 2;
        if (s1 - s0 < 0.5) return;
        const free = [...holes, ...beams]
          .filter((h) => h.from < mid && h.to > mid)
          .sort((a, b) => a.z0 - b.z0);
        let low = -levels.base;
        const fill = (high: number) => {
          if (high - low < 0.5) return;
          layers.forEach((l, k) =>
            solids.push({
              id: `${w.id}:${i}:${Math.round(low)}:${k}`,
              kind: l.main ? 'wall' : 'layer',
              floorId,
              sourceId: w.id,
              name: l.name,
              ...(w.layers.length && { look: lookOf(l.name) }),
              polygon: quad(s0, s1, l.t0, l.t1),
              holes: [],
              z0: el + low,
              z1: el + high,
            }),
          );
        };
        for (const h of free) {
          fill(Math.min(h.z0, top));
          low = Math.max(low, h.z1);
        }
        fill(top);
      });
      for (const b of beams)
        if (b.z1 > b.z0)
          solids.push({
            id: `${b.openingId}:lintel`,
            kind: 'lintel',
            floorId,
            sourceId: b.openingId,
            name: '',
            polygon: quad(b.from, b.to, 0, 1),
            holes: [],
            z0: el + b.z0,
            z1: el + b.z1,
          });
    }
    ringSolids(p, floorId, levels, el, solids);

    // skladby podlahy a stropu; místnost s vlastní výškou vyřízne společnou plochu
    const zones = levels.zones.map((z) => ({
      ...z,
      ceiling: p.rooms[z.id]!.ceilingBuildUpMm ?? ceiling,
    }));
    for (const [kind, key, base] of [
      ['floorLayer', 'mm', levels.base],
      ['ceilingLayer', 'ceiling', ceiling],
    ] as const) {
      const at = (mm: number) =>
        kind === 'floorLayer'
          ? // deska je společná, čistá podlaha místnosti leží výš nebo níž
            { z0: el - levels.base, z1: el - levels.base + mm }
          : { z0: el + floor.clearHeightMm, z1: el + floor.clearHeightMm + mm };
      const surface = kind === 'floorLayer' ? 'floor' : 'ceiling';
      const shared = surfaceConstruction(p, floorId, surface);
      /** Skladba rozdělí těleso na vrstvy, bez ní zůstane jedno. */
      const push = (body: Solid, c: Construction | null) =>
        solids.push(...(c ? surfaceLayers(body, c, kind === 'floorLayer') : [body]));
      levels.outlines.forEach((polygon, i) => {
        const own = zones.filter((z) => {
          const inside = interiorPoint(z.polygon);
          return (
            (z[key] !== base || surfaceConstruction(p, floorId, surface, z.id) !== shared) &&
            inside &&
            pointInPolygon(inside, polygon)
          );
        });
        if (base > 0)
          push(
            {
              id: `${floorId}:${kind}:${i}`,
              kind,
              floorId,
              sourceId: floorId,
              name: '',
              polygon,
              holes: own.map((z) => z.polygon),
              ...at(base),
            },
            shared,
          );
        for (const z of own)
          if (z[key] > 0)
            push(
              {
                id: `${z.id}:${kind}`,
                kind,
                floorId,
                sourceId: z.id,
                name: z.name,
                polygon: z.polygon,
                holes: [],
                ...at(z[key]),
              },
              surfaceConstruction(p, floorId, surface, z.id),
            );
      });
    }

    // nosná deska vyplní prostor mezi podlažími
    const above = p.floorOrder
      .map((id) => p.floors[id])
      .filter((f) => !!f && f.id !== floorId && f.elevationMm > el)
      .sort((a, b) => a!.elevationMm - b!.elevationMm)[0];
    if (above) {
      const z0 = el + floor.clearHeightMm + ceiling;
      const z1 = above.elevationMm - (above.conduitLayers?.floor.thicknessMm ?? 0);
      if (z1 < z0 - 1)
        issues.push({ code: 'floorOverlap', floorId, sourceId: above.id, mm: z0 - z1 });
      else if (z1 > z0)
        levels.outlines.forEach((polygon, i) =>
          solids.push({
            id: `${floorId}:slab:${i}`,
            kind: 'slab',
            floorId,
            sourceId: floorId,
            name: '',
            polygon,
            holes: [],
            z0,
            z1,
          }),
        );
    }
  }
  foundationSolids(p, solids);
  stairSolids(p, solids);
  return { solids, issues };
}

/** Stupně a podesty a pod nimi deska; ve stropě nad schodištěm vznikne otvor. */
function stairSolids(p: Project, solids: Solid[]) {
  for (const stair of p.stairs ?? []) {
    const floor = p.floors[stair.floorId];
    if (!floor) continue;
    const { riserMm, riseMm, steps, outline } = stairTakeoff(p, stair);
    if (riserMm === null || riseMm === null) continue;
    const el = floor.elevationMm;
    const slab = stair.slab?.thicknessMm ?? 0;
    const inclined = slab * Math.hypot(1, riserMm / stair.treadMm);
    const crossed = (s: Solid) =>
      s.kind === 'slab' || s.kind === 'ceilingLayer'
        ? s.floorId === stair.floorId
        : s.kind === 'floorLayer' && p.floors[s.floorId]!.elevationMm === el + riseMm;
    for (const s of solids)
      if (
        crossed(s) &&
        // otvor musí ležet celý v ploše a nesmí se křížit s jiným
        outline.every((q) => pointInPolygon(q, s.polygon)) &&
        !s.holes.some(
          (h) =>
            h.some((q) => pointInPolygon(q, outline)) || outline.some((q) => pointInPolygon(q, h)),
        )
      )
        s.holes = [...s.holes, outline];
    steps.forEach((x, i) =>
      solids.push({
        id: `${stair.id}:${i}`,
        kind: 'stair',
        floorId: stair.floorId,
        sourceId: stair.id,
        name: stair.name,
        polygon: x.polygon,
        holes: [],
        z0: el + Math.max(0, x.topMm - (x.landing ? Math.max(slab, riserMm) : riserMm + inclined)),
        z1: el + x.topMm,
      }),
    );
  }
}

/** Plocha po vyříznutí otvorů; otvor přes okraj nebo dva překryté změní obrys. */
function plateFaces(polygon: Vec2[], cuts: readonly { polygon: Vec2[] }[]): RegionFace[] {
  const near = (p: Vec2, of: readonly Vec2[]) =>
    of.some((q, i) => projectOnSegment(p, q, of[(i + 1) % of.length]!).distance < 1);
  const simple = cuts.every(
    ({ polygon: h }, i) =>
      h.every((q) => pointInPolygon(q, polygon) && !near(q, polygon)) &&
      cuts.every(
        ({ polygon: o }, k) =>
          k === i || !h.some((q) => pointInPolygon(q, o) || near(q, o) || near(o[0]!, h)),
      ),
  );
  if (simple) return [{ polygon, holes: cuts.map((x) => x.polygon) }];
  return regionFaces(
    [polygon, ...cuts.map((x) => x.polygon)],
    (inside) => !!inside[0] && !inside.includes(true, 1),
  );
}

function foundationSolids(p: Project, solids: Solid[]) {
  const { floorId, slab, layers, pieces, blockWalls, polygons, features } = foundationTakeoff(p);
  if (!floorId) return;
  const names = new Map(p.foundation?.strips.map((s) => [s.id, s.name]));
  const shapes = features.map((x) => ({
    ...x,
    ...p.foundation!.features.find((y) => y.id === x.id)!,
  }));
  const plate = (
    part: Pick<Solid, 'kind' | 'name' | 'z0' | 'z1'>,
    key: string | number,
    cuts: { polygon: Vec2[] }[],
    outline = polygons,
  ) =>
    outline.forEach((polygon, k) =>
      plateFaces(polygon, cuts).forEach((face, n) =>
        solids.push({
          ...part,
          id: `${floorId}:${part.kind}:${key}:${k}${n ? `.${n}` : ''}`,
          floorId,
          sourceId: floorId,
          ...face,
        }),
      ),
    );
  if (slab) {
    // deska se dělí ve dnech kapes
    const { z0, z1 } = slab;
    const floors = shapes.flatMap((x) =>
      x.kind === 'pocket' && x.depthMm! < z1 - z0 ? [z1 - x.depthMm!] : [],
    );
    const levels = [...new Set([z0, ...floors, z1])].sort((a, b) => a - b);
    levels.slice(1).forEach((top, i) => {
      const cuts = shapes.filter(
        (x) => x.kind === 'opening' || (x.kind === 'pocket' && z1 - x.depthMm! < top),
      );
      plate({ kind: 'baseSlab', name: '', z0: levels[i]!, z1: top }, i, cuts);
    });
    for (const x of shapes) {
      if (x.kind !== 'thickening' && x.kind !== 'raise') continue;
      const down = x.kind === 'thickening';
      solids.push({
        id: `${floorId}:baseSlab:${x.id}`,
        kind: 'baseSlab',
        floorId,
        sourceId: floorId,
        name: x.name,
        polygon: x.polygon,
        holes: [],
        z0: down ? z0 - x.depthMm! : z1,
        z1: down ? z0 : z1 + x.depthMm!,
      });
    }
  }
  layers.forEach((l, i) =>
    plate(
      { kind: 'baseLayer', name: l.name, z0: l.z0, z1: l.z1 },
      slab ? i + 1 : i,
      shapes.filter((x) => x.kind === 'opening' && x.cutsLayers),
      l.polygons,
    ),
  );
  for (const x of pieces)
    solids.push({
      id: `${x.stripId}:${x.sourceId}`,
      kind: 'footing',
      floorId: x.floorId,
      sourceId: x.runId,
      name: names.get(x.stripId) ?? '',
      polygon: x.polygon,
      holes: [],
      z0: x.z0,
      z1: x.z1,
    });
  // každá řada bednění je samostatné těleso, ať je v řezu vidět
  for (const x of blockWalls)
    x.polygons.forEach((polygon, k) => {
      for (let i = 0; i < x.wall.rows; i++) {
        const row = x.firstMm + i * (x.type.heightMm + x.type.bedJointMm);
        solids.push({
          id: `${x.axis.id}:${k}:${i}`,
          kind: 'formBlock',
          floorId: x.floorId,
          sourceId: x.wall.id,
          name: x.type.name,
          polygon,
          holes: [],
          z0: row,
          z1: row + x.type.heightMm,
        });
      }
    });
}

/**
 * Podlaha nebo strop po vrstvách od interiéru. Výšku drží výkres: co se do ní nevejde, chybí,
 * a co zbude, zůstane jako vrstva beze jména.
 */
function surfaceLayers(body: Solid, c: Construction, down: boolean): Solid[] {
  const out: Solid[] = [];
  const height = body.z1 - body.z0;
  let used = 0;
  const add = (mm: number, extra: Partial<Solid>) => {
    const from = used;
    used = Math.min(height, used + mm);
    if (used - from < 0.01) return;
    out.push({
      ...body,
      id: `${body.id}:${out.length}`,
      // otvory pro schody se do vrstev vyřezávají zvlášť
      holes: [...body.holes],
      ...extra,
      z0: down ? body.z1 - used : body.z0 + from,
      z1: down ? body.z1 - from : body.z0 + used,
    });
  };
  for (const l of c.layers) add(l.thicknessMm, { name: l.name, look: l.look });
  add(height - used, {});
  return out;
}

/** Vrstvy stěny jako podíly tloušťky; 1 je líc na straně `right` (viz `roomFloors`). */
function wallLayers(w: Wall, levels: ReturnType<typeof roomFloors>) {
  const inner = levels.adjacent(w, undefined, 'right').length
    ? 'right'
    : levels.adjacent(w, undefined, 'left').length
      ? 'left'
      : 'right';
  const depth = w.masonry?.depth ?? 0;
  const parts = w.layers.length
    ? w.layers.map((l) => ({ name: l.material, mm: l.thicknessMm }))
    : w.type === 'exterior' && depth > 0 && depth < w.thicknessMm
      ? [
          { name: w.masonry!.name, mm: depth },
          { name: '', mm: w.thicknessMm - depth },
        ]
      : [{ name: w.masonry?.name ?? '', mm: w.thicknessMm }];
  const total = parts.reduce((s, l) => s + l.mm, 0) || 1;
  const main = parts.reduce((a, b) => (b.mm > a.mm ? b : a));
  let at = 0;
  return parts.map((l) => {
    const [a, b] = [at / total, (at + l.mm) / total];
    at += l.mm;
    return {
      name: l.name,
      main: l === main,
      ...(inner === 'left' ? { t0: a, t1: b } : { t0: 1 - b, t1: 1 - a }),
    };
  });
}

function ringSolids(
  p: Project,
  floorId: Id,
  levels: ReturnType<typeof roomFloors>,
  el: number,
  solids: Solid[],
) {
  const seen = new Set<Id>();
  for (const wall of Object.values(p.walls)) {
    if (wall.floorId !== floorId || seen.has(wall.id) || !wall.masonry?.ringRow) continue;
    const { view, draft } = masonryView(p, wall, levels);
    for (const part of view.parts) seen.add(part.wall.id);
    let ring;
    let left = 0;
    try {
      const plan = masonryPlan(
        view.length,
        wall.heightMm,
        view.openings,
        draft,
        masonryCorners(view.context, view.wall, draft),
        levels.base,
      );
      ({ ring, left } = plan);
    } catch {
      continue; // neplatný plán hlásí výkaz zdiva
    }
    const a = p.wallNodes[view.wall.startNode];
    const b = p.wallNodes[view.wall.endNode];
    if (!ring || !a || !b) continue;
    const len = distance(a, b);
    const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    const at = (s: number, d: number) => ({
      x: a.x + u.x * (s - left) - u.y * d,
      y: a.y + u.y * (s - left) + u.x * d,
    });
    const half = wall.thicknessMm / 2;
    const z0 = el - levels.base + draft.base + ring.y;
    solids.push({
      id: `${wall.id}:ring`,
      kind: 'ring',
      floorId,
      sourceId: wall.id,
      name: '',
      polygon: [
        at(ring.x, -half),
        at(ring.x + ring.w, -half),
        at(ring.x + ring.w, half),
        at(ring.x, half),
      ],
      holes: [],
      z0,
      z1: z0 + ring.h,
    });
  }
}

export interface SectionRect {
  solid: Solid;
  /** Rozsah podél řezu, mm od začátku. */
  from: number;
  to: number;
}

/** Úseky přímky a→b uvnitř mnohoúhelníku, mm od a. */
export function insideSpans(a: Vec2, b: Vec2, polygon: readonly Vec2[]): [number, number][] {
  const len = distance(a, b);
  if (!len) return [];
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const cuts = [0, len];
  polygon.forEach((q, i) => {
    const r = polygon[(i + 1) % polygon.length]!;
    const side = (v: Vec2) => (v.x - a.x) * u.y - (v.y - a.y) * u.x;
    const [d0, d1] = [side(q), side(r)];
    if (d0 === d1 || d0 * d1 > 0) return;
    const t = d0 / (d0 - d1);
    const s = (q.x + (r.x - q.x) * t - a.x) * u.x + (q.y + (r.y - q.y) * t - a.y) * u.y;
    if (s > 0 && s < len) cuts.push(s);
  });
  cuts.sort((x, y) => x - y);
  const out: [number, number][] = [];
  cuts.slice(1).forEach((to, i) => {
    const from = cuts[i]!;
    if (to - from < 0.01) return;
    const m = (from + to) / 2;
    if (!pointInPolygon({ x: a.x + u.x * m, y: a.y + u.y * m }, polygon as Vec2[])) return;
    const prev = out.at(-1);
    if (prev && from - prev[1] < 0.01) prev[1] = to;
    else out.push([from, to]);
  });
  return out;
}

/** Svislý řez stavbou podél úsečky a→b. */
export function buildingSection(model: BuildingModel, a: Vec2, b: Vec2): SectionRect[] {
  return model.solids.flatMap((solid) => {
    let spans = insideSpans(a, b, solid.polygon);
    for (const hole of solid.holes)
      for (const [h0, h1] of insideSpans(a, b, hole))
        spans = spans.flatMap(([s0, s1]) =>
          h1 <= s0 || h0 >= s1
            ? [[s0, s1] as [number, number]]
            : ([
                [s0, h0],
                [h1, s1],
              ].filter(([x, y]) => y! - x! > 0.01) as [number, number][]),
        );
    return spans.map(([from, to]) => ({ solid, from, to }));
  });
}
