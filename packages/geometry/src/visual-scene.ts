import {
  type Id,
  type Project,
  type SurfaceLook,
  type SurfaceTarget,
  type SurfaceType,
  surfaceLooks,
} from '@ed/core';
import type { Solid, SolidKind } from './building-model';
import { applyPlacement } from './calibration';
import { type WallFace, finishQuantities } from './finishes';
import { pointInPolygon, signedArea } from './polygon';
import { pvLayout } from './pv-layout';
import { roomFloors } from './resolve';
import { type RoofFace, planeZ } from './roof';
import { stairTakeoff } from './stairs';
import { type TerrainTriangle, drapedArea, isHardArea, plotReport } from './plot';
import { triangulate } from './triangulate';
import { openingViews, sceneModel, sceneRoof } from './twin';
import {
  type ModelInstance,
  furnitureBoxes,
  modelInstance,
  plotObjectBoxes,
} from './visual-extras';
import { type Vec2, distance, dot, lerp, sub } from './vec2';

/**
 * Scéna pro realistický pohled. Plochy leží na stejných tělesech jako technické 3D a řez, navíc
 * mají materiál a souřadnice vzorku ve skutečných milimetrech. Slouží jen k zobrazení, do výkazu
 * z ní nic nejde. Osy jsou jako v zobrazení: x doprava, y nahoru, z podle osy y výkresu.
 */
export type VisualType =
  SurfaceType | 'glass' | 'hardware' | 'pv' | 'furniture' | 'neighbour' | 'fence' | 'plant';
export type Xyz = [number, number, number];
export interface VisualPatch {
  key: string;
  sourceId: Id;
  floorId: Id;
  type: VisualType;
  /** Nejkonkrétnější plocha, které jde přiřadit materiál; u skla a panelů chybí. */
  target: SurfaceTarget | null;
  look: SurfaceLook;
  /** Těleso, ze kterého plocha vznikla; jen u základů a stropů. */
  solid?: SolidKind;
  /** Tvar doplněný jen pro obraz, třeba štít pod střechou. */
  schematic?: true;
  /** Okolí, které nemá vrhat stín na dům. */
  noShadow?: true;
  positions: number[];
  normals: number[];
  /** Souřadnice vzorku v mm. */
  uvs: number[];
}
export interface VisualScene {
  patches: VisualPatch[];
  /** Vybavení s modelem; geometrie každého modelu je v příloze jednou. */
  instances: ModelInstance[];
  min: Xyz;
  max: Xyz;
  /** Výška země pod domem; bez zadaného terénu dolní hrana stěn. */
  groundMm: number;
  /** Zadaný terén pozemku je součástí scény. */
  terrain: boolean;
}

/** Barvy ploch bez přiřazeného materiálu. Jsou jen ilustrativní, nejde o výrobky. */
export const DEFAULT_LOOKS: Record<
  VisualType,
  { color: string; roughness: number; metalness: number; opacity?: number }
> = {
  floor: { color: '#c4a47c', roughness: 0.55, metalness: 0 },
  wall: { color: '#f2efe8', roughness: 0.92, metalness: 0 },
  tile: { color: '#d3dbde', roughness: 0.25, metalness: 0 },
  ceiling: { color: '#fbfaf7', roughness: 0.95, metalness: 0 },
  facade: { color: '#e8e2d4', roughness: 0.9, metalness: 0 },
  roof: { color: '#74453a', roughness: 0.7, metalness: 0 },
  frame: { color: '#3b444d', roughness: 0.45, metalness: 0.1 },
  leaf: { color: '#b08a63', roughness: 0.5, metalness: 0 },
  gate: { color: '#878f96', roughness: 0.45, metalness: 0.2 },
  sill: { color: '#9aa3aa', roughness: 0.4, metalness: 0.3 },
  stair: { color: '#c4b299', roughness: 0.6, metalness: 0 },
  foundation: { color: '#a5a39d', roughness: 0.95, metalness: 0 },
  ground: { color: '#8a9a70', roughness: 1, metalness: 0 },
  glass: { color: '#dcecf2', roughness: 0.04, metalness: 0, opacity: 0.28 },
  hardware: { color: '#c9cdd2', roughness: 0.3, metalness: 0.9 },
  pv: { color: '#1b2a41', roughness: 0.18, metalness: 0.3 },
  paving: { color: '#a9a49a', roughness: 0.9, metalness: 0 },
  furniture: { color: '#c9b79c', roughness: 0.65, metalness: 0 },
  neighbour: { color: '#b9bcc0', roughness: 0.95, metalness: 0 },
  fence: { color: '#7d7469', roughness: 0.85, metalness: 0 },
  plant: { color: '#5d7f4a', roughness: 1, metalness: 0 },
};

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
  'roofs',
  'visual',
  'energy',
  'equipment',
  'plot',
] as const;
let last: { project: Project; scene: VisualScene } | undefined;
export function visualScene(p: Project): VisualScene {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.scene;
  const scene = build(p);
  last = { project: p, scene };
  return scene;
}

interface Meta {
  key: string;
  sourceId: Id;
  floorId: Id;
  type: VisualType;
  /** Od nejkonkrétnějšího přiřazení k typu. */
  chain: SurfaceTarget[];
  solid?: SolidKind;
  schematic?: true;
  noShadow?: true;
}
const typeTarget = (type: SurfaceType): SurfaceTarget => ({ kind: 'type', type });

function build(p: Project): VisualScene {
  const look = surfaceLooks(p);
  const patches = new Map<string, VisualPatch>();
  function patch(m: Meta) {
    let row = patches.get(m.key);
    if (!row) {
      row = {
        key: m.key,
        sourceId: m.sourceId,
        floorId: m.floorId,
        type: m.type,
        target: m.chain[0] ?? null,
        look: look(m.chain),
        ...(m.solid && { solid: m.solid }),
        ...(m.schematic && { schematic: true as const }),
        ...(m.noShadow && { noShadow: true as const }),
        positions: [],
        normals: [],
        uvs: [],
      };
      patches.set(m.key, row);
    }
    return row;
  }
  const world = (floorId: Id) => (q: Vec2) => applyPlacement(q, p.floors[floorId]!.placement);

  // ---- stěny
  const faces = new Map<string, WallFace[]>();
  for (const f of finishQuantities(p).faces) {
    const k = f.wallId + f.side;
    faces.set(k, [...(faces.get(k) ?? []), f]);
  }
  const model = sceneModel(p);
  const levels = new Map(p.floorOrder.map((id) => [id, roomFloors(p, id)]));
  const blocks = new Map<Id, Block[]>();
  for (const s of model.solids) {
    const meta = { sourceId: s.sourceId, floorId: s.floorId };
    if (s.kind === 'wall' || s.kind === 'layer' || s.kind === 'lintel') {
      const wallId = s.kind === 'lintel' ? p.openings[s.sourceId]!.wallId : s.sourceId;
      const list = blocks.get(wallId);
      const block = wallBlock(wallId, s.polygon, s.z0, s.z1);
      if (list) list.push(block);
      else blocks.set(wallId, [block]);
      continue;
    }
    if (
      s.kind === 'floorLayer' ||
      s.kind === 'ceilingLayer' ||
      s.kind === 'slab' ||
      s.kind === 'ring'
    ) {
      // boky podlahy jsou uvnitř stěn, strop a věnec tvoří pás fasády
      const sides = s.kind !== 'floorLayer';
      const row = patch({
        ...meta,
        key: `structure:${s.kind}:${s.floorId}`,
        solid: s.kind,
        sourceId: s.floorId,
        type: 'facade',
        chain: [typeTarget('facade')],
      });
      prism(row, s.polygon, s.holes, s.z0, s.z1, sides);
      continue;
    }
    const type = s.kind === 'stair' ? 'stair' : 'foundation';
    prism(
      patch({
        ...{ ...meta, key: `${s.kind}:${s.sourceId}`, type, solid: s.kind },
        chain: [typeTarget(type)],
      }),
      s.polygon,
      s.holes,
      s.z0,
      s.z1,
      true,
    );
  }

  const tops = new Map<Id, number[]>();
  for (const w of Object.values(p.walls))
    for (const node of [w.startNode, w.endNode])
      tops.set(node, [
        ...(tops.get(node) ?? []),
        p.floors[w.floorId]!.elevationMm + w.heightMm - (levels.get(w.floorId)?.base ?? 0),
      ]);
  for (const [wallId, list] of blocks) for (const block of list) wallSolid(wallId, block, list);

  function wallBlock(wallId: Id, polygon: readonly Vec2[], z0: number, z1: number): Block {
    const w = p.walls[wallId]!;
    const at = world(w.floorId);
    const [a, b] = [at(p.wallNodes[w.startNode]!), at(p.wallNodes[w.endNode]!)];
    const length = distance(a, b);
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const mid = (q: Vec2, r: Vec2) => dot(sub(lerp(q, r, 0.5), a), u);
    const depth = (q: Vec2, r: Vec2) => dot(sub(lerp(q, r, 0.5), a), { x: -u.y, y: u.x });
    const [q0, q1, q2, q3] = polygon as [Vec2, Vec2, Vec2, Vec2];
    return {
      ...{ polygon, z0, z1, s0: mid(q3, q0), s1: mid(q1, q2), length },
      ...{ t0: depth(q0, q1), t1: depth(q2, q3) },
    };
  }
  function wallSolid(wallId: Id, block: Block, all: readonly Block[]) {
    const { polygon, z0, z1 } = block;
    const w = p.walls[wallId]!;
    const at = world(w.floorId);
    const a = at(p.wallNodes[w.startNode]!);
    const b = at(p.wallNodes[w.endNode]!);
    const length = distance(a, b);
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const el = p.floors[w.floorId]!.elevationMm;
    const along = (q: Vec2) => dot(sub(q, a), u);
    const offset = (q: Vec2) => dot(sub(q, a), { x: -u.y, y: u.x });
    const outer: SurfaceType = w.type === 'exterior' ? 'facade' : 'wall';
    const rest = patch({
      key: 'reveal:' + wallId,
      sourceId: wallId,
      floorId: w.floorId,
      type: outer,
      chain: [typeTarget(outer)],
    });
    polygon.forEach((q, i) => {
      const r = polygon[(i + 1) % polygon.length]!;
      const side = i === 2 ? 'right' : 'left';
      const d = (offset(q) + offset(r)) / 2;
      const isFace = i % 2 === 0 && Math.abs(d) > w.thicknessMm / 2 - 3;
      if (i % 2 === 0 && !isFace) return; // styk vrstev je uvnitř stěny
      if (!isFace) {
        // ostění u otvoru; styk se sousedním dílem nebo stěnou je uvnitř zdiva
        const s = i === 1 ? block.s1 : block.s0;
        const beside = all.filter((x) => Math.abs((i === 1 ? x.s0 : x.s1) - s) < 1);
        const node = s < 1 ? w.startNode : s > block.length - 1 ? w.endNode : null;
        const joined = node ? [...tops.get(node)!].sort((x, y) => y - x)[1] : undefined;
        for (const [low, high] of exposed(
          [z0, z1],
          [
            ...beside.map((x) => ({ from: x.z0, to: x.z1, ...x })),
            ...(joined === undefined ? [] : [{ ...block, from: -Infinity, to: joined }]),
          ],
          block,
        ))
          wallQuad(rest, q, r, low, high, polygon);
        return;
      }
      const [s0, s1] = [along(q), along(r)];
      const own: SurfaceTarget = { kind: 'face', wallId, side };
      const list = faces.get(wallId + side) ?? [];
      const spans = list.flatMap((f) => f.spans.map(([from, to]) => ({ f, from, to })));
      const [low, high] = [Math.min(s0, s1), Math.max(s0, s1)];
      const cuts = [low, high, ...spans.flatMap((x) => [x.from, x.to])]
        .filter((s) => s >= low && s <= high)
        .sort((x, y) => x - y);
      const point = (s: number) => lerp(q, r, (s - s0) / (s1 - s0));
      cuts.slice(1).forEach((end, k) => {
        const start = cuts[k]!;
        if (end - start < 0.5) return;
        const mid = (start + end) / 2;
        const f = spans.find((x) => mid > x.from && mid < x.to)?.f;
        const [from, to] = s0 < s1 ? [point(start), point(end)] : [point(end), point(start)];
        const roomId = f?.roomId ?? null;
        const type: SurfaceType = f ? (roomId ? 'wall' : 'facade') : outer;
        const painted = patch({
          key: `face:${wallId}:${side}:${roomId ?? (f ? 'out' : '-')}`,
          ...{ sourceId: wallId, floorId: w.floorId, type },
          chain: [
            own,
            ...(roomId ? [{ kind: 'room', roomId, surface: 'wall' } as const] : []),
            typeTarget(type),
          ],
        });
        const finish = roomId ? p.rooms[roomId]!.finish : undefined;
        const tileTop =
          roomId && f!.tileM2 > 0
            ? el + (finish?.tileHeightMm ?? p.rooms[roomId]!.clearHeightMm)
            : z0;
        const split = Math.max(z0, Math.min(z1, tileTop));
        if (split > z0)
          wallQuad(
            patch({
              key: `tile:${wallId}:${side}:${roomId}`,
              ...{ sourceId: wallId, floorId: w.floorId, type: 'tile' },
              chain: [{ kind: 'room', roomId: roomId!, surface: 'tile' }, typeTarget('tile')],
            }),
            from,
            to,
            z0,
            split,
            polygon,
          );
        if (split < z1) wallQuad(painted, from, to, split, z1, polygon);
      });
    });
    for (const up of [true, false]) {
      const z = up ? z1 : z0;
      const beside = all.filter((x) => Math.abs((up ? x.z0 : x.z1) - z) < 1);
      for (const [low, high] of exposed(
        [block.s0, block.s1],
        beside.map((x) => ({ ...x, from: x.s0, to: x.s1 })),
        block,
      )) {
        const k = (s: number) => (s - block.s0) / (block.s1 - block.s0);
        const [q0, q1, q2, q3] = polygon as [Vec2, Vec2, Vec2, Vec2];
        flat(
          rest,
          [
            lerp(q0, q1, k(low)),
            lerp(q0, q1, k(high)),
            lerp(q3, q2, k(high)),
            lerp(q3, q2, k(low)),
          ],
          [],
          z,
          up,
        );
      }
    }
  }

  // ---- podlahy a stropy místností
  for (const [floorId, level] of levels) {
    const { elevationMm: el, clearHeightMm } = p.floors[floorId]!;
    for (const z of level.zones)
      for (const [surface, height] of [
        ['floor', el + z.mm - level.base + 1],
        ['ceiling', el + clearHeightMm - 1],
      ] as const) {
        const row = patch({
          ...{ key: `${surface}:${z.id}`, sourceId: z.id, floorId, type: surface },
          chain: [{ kind: 'room', roomId: z.id, surface }, typeTarget(surface)],
        });
        const holes = stairHoles(p, model.solids, floorId, z.polygon, surface);
        flat(row, z.polygon.map(world(floorId)), holes, height, surface === 'floor');
      }
  }

  // ---- otvory
  const view = openingViews(p);
  const ROLE = {
    frame: 'frame',
    glass: 'glass',
    leaf: 'leaf',
    sill: 'sill',
    hardware: 'hardware',
    pocket: 'wall',
    gate: 'gate',
  } as const;
  for (const id of Object.keys(p.openings) as Id[]) {
    const o = view(id);
    if (!o) continue;
    for (const part of o.parts) {
      const type = ROLE[part.role];
      const row = patch({
        ...{ key: `${type}:${id}`, sourceId: id, floorId: o.floorId, type },
        chain: type === 'glass' || type === 'hardware' ? [] : [typeTarget(type)],
        schematic: true,
      });
      const at = (du: number, dv: number): Vec2 => ({
        x: o.center.x + o.axis.x * (part.u + du) - o.axis.y * (part.v + dv),
        y: o.center.y + o.axis.y * (part.u + du) + o.axis.x * (part.v + dv),
      });
      const [w, d] = [part.width / 2, part.depth / 2];
      prism(
        row,
        [at(-w, -d), at(w, -d), at(w, d), at(-w, d)],
        [],
        o.z0 + part.z - part.height / 2,
        o.z0 + part.z + part.height / 2,
        true,
      );
    }
  }

  // ---- střecha
  const roof = sceneRoof(p);
  for (const f of roof.faces) {
    const chain: SurfaceTarget[] = [{ kind: 'roof', roofId: f.roofId }, typeTarget('roof')];
    const meta = { sourceId: f.roofId, floorId: f.floorId, type: 'roof' as const, chain };
    roofSlab(patch({ ...meta, key: 'roof:' + f.roofId }), f);
  }
  gables(p, roof.faces, (wallId, floorId) =>
    patch({
      ...{ key: 'gable:' + wallId, sourceId: wallId, floorId, type: 'facade' },
      chain: [typeTarget('facade')],
      schematic: true,
    }),
  );
  for (const field of p.energy?.pv ?? [])
    for (const slot of pvLayout(p, field).layout?.slots ?? []) {
      const face = slot.used && roof.faces.find((f) => f.id === slot.faceId);
      if (!face) continue;
      const corners = slot.corners.map(world(face.floorId));
      sloped(
        patch({
          ...{ key: 'pv:' + face.roofId, sourceId: face.roofId, floorId: face.floorId },
          ...{ type: 'pv', chain: [] },
        }),
        corners,
        face,
        face.thickMm + 60,
        true,
      );
    }

  // ---- vybavení
  const instances: ModelInstance[] = [];
  for (const e of Object.values(p.equipment)) {
    if (!p.floors[e.floorId]) continue;
    const own = modelInstance(p, e);
    if (own) {
      instances.push(own);
      continue;
    }
    const row = patch({
      ...{ key: 'furniture:' + e.id, sourceId: e.id, floorId: e.floorId, type: 'furniture' },
      chain: [],
      schematic: true,
    });
    for (const b of furnitureBoxes(p, e)) prism(row, b.polygon, [], b.z0, b.z1, true);
  }

  // ---- pozemek a okolí
  const bottoms = model.solids.flatMap((s) =>
    s.kind === 'wall' && s.floorId === p.floorOrder[0] ? [s.z0] : [],
  );
  const houseMm = bottoms.length ? Math.min(...bottoms) : 0;
  const plot = plotReport(p);
  const lowest = p.floorOrder[0];
  const outside: VisualPatch[] = [];
  if (plot && p.plot && lowest) {
    const meta = { sourceId: lowest, floorId: lowest };
    const slab = (row: VisualPatch, list: readonly TerrainTriangle[], lift: number) => {
      for (const t of list) spotTriangle(row, t, lift);
      outside.push(row);
    };
    if (plot.surface.length)
      slab(
        patch({ ...meta, key: 'terrain', type: 'ground', chain: [typeTarget('ground')] }),
        plot.surface,
        0,
      );
    for (const a of p.plot.areas) {
      if (a.cut) continue;
      const list = drapedArea(p, a);
      const type = isHardArea(a) ? 'paving' : 'ground';
      const row = patch({
        ...{ ...meta, key: 'area:' + a.id, type, chain: [typeTarget(type)] },
      });
      // plocha leží na terénu, zvednutí jen brání problikávání
      if (list) slab(row, list, type === 'paving' ? 12 : 6);
      else {
        flat(row, a.polygon, [], houseMm + 12, true);
        outside.push(row);
      }
    }
    const bases = new Map(plot.objects.map((x) => [x.id, x.baseMm]));
    for (const x of p.plot.objects) {
      const type =
        x.kind === 'building'
          ? 'neighbour'
          : x.kind === 'hedge' || x.kind === 'tree'
            ? 'plant'
            : 'fence';
      const row = patch({
        ...{ ...meta, key: 'object:' + x.id, type, chain: [], schematic: true },
        ...(!x.shadow && { noShadow: true }),
      });
      for (const b of plotObjectBoxes(x, bases.get(x.id) ?? houseMm))
        prism(row, b.polygon, [], b.z0, b.z1, true);
      outside.push(row);
    }
  }

  const all = [...patches.values()].filter((x) => x.positions.length);
  // kamera se řídí domem, ne velikostí pozemku
  const house = all.filter((x) => !outside.includes(x));
  const rows = house.length ? house : all;
  const min: Xyz = [Infinity, Infinity, Infinity];
  const max: Xyz = [-Infinity, -Infinity, -Infinity];
  for (const r of rows)
    r.positions.forEach((v, i) => {
      min[i % 3] = Math.min(min[i % 3]!, v);
      max[i % 3] = Math.max(max[i % 3]!, v);
    });
  const low = plot?.surface.length
    ? Math.min(...plot.surface.flatMap((t) => t.map((q) => q.zMm))) - 20
    : houseMm;
  return {
    ...{ patches: all, instances, terrain: !!plot?.surface.length },
    ...(rows.length ? { min, max } : { min: [0, 0, 0], max: [0, 0, 0] }),
    groundMm: low,
  };
}

/** Otvory pro schodiště v podlaze nebo ve stropu místnosti, v souřadnicích projektu. */
function stairHoles(
  p: Project,
  solids: readonly Solid[],
  floorId: Id,
  polygon: readonly Vec2[],
  surface: 'floor' | 'ceiling',
): Vec2[][] {
  if (!p.stairs?.length) return [];
  const placed = polygon.map((q) => applyPlacement(q, p.floors[floorId]!.placement));
  const found = new Map<string, Vec2[]>();
  for (const s of solids)
    if (
      s.floorId === floorId &&
      (surface === 'floor'
        ? s.kind === 'floorLayer'
        : s.kind === 'slab' || s.kind === 'ceilingLayer')
    )
      for (const h of s.holes)
        // vyříznutá místnost s vlastní skladbou není otvor pro schody
        if (h.every((q) => pointInPolygon(q, placed)) && isStair(p, h))
          found.set(h.map((q) => `${Math.round(q.x)},${Math.round(q.y)}`).join(';'), h);
  return [...found.values()];
}
const isStair = (p: Project, hole: readonly Vec2[]) =>
  p.stairs!.some((s) => {
    const floor = p.floors[s.floorId];
    const { outline } = stairTakeoff(p, s);
    return (
      !!floor &&
      outline.length === hole.length &&
      outline.every((q, i) => distance(applyPlacement(q, floor.placement), hole[i]!) < 1)
    );
  });

/** Díl stěny mezi dvěma svislými řezy; `s` po délce a `t` napříč od osy, mm. */
interface Block {
  polygon: readonly Vec2[];
  z0: number;
  z1: number;
  s0: number;
  s1: number;
  t0: number;
  t1: number;
  length: number;
}
/** Části úseku, které sousední díly nezakrývají po celé tloušťce. */
function exposed(
  [from, to]: [number, number],
  others: readonly (Pick<Block, 't0' | 't1'> & { from: number; to: number })[],
  { t0, t1 }: Pick<Block, 't0' | 't1'>,
): [number, number][] {
  const cuts = [from, to, ...others.flatMap((x) => [x.from, x.to])]
    .filter((v) => v >= from && v <= to)
    .sort((a, b) => a - b);
  return cuts.slice(1).flatMap((end, i): [number, number][] => {
    const start = cuts[i]!;
    const mid = (start + end) / 2;
    const covered = others
      .filter((x) => x.from < mid && x.to > mid)
      .reduce((s, x) => s + Math.max(0, Math.min(t1, x.t1) - Math.max(t0, x.t0)), 0);
    return end - start < 0.5 || covered > t1 - t0 - 2 ? [] : [[start, end]];
  });
}

// ---- stavební kameny plochy; pořadí vrcholů dává normálu ven

function triangle(row: VisualPatch, n: Xyz, pts: readonly Xyz[], uv: readonly [number, number][]) {
  for (const q of pts) row.positions.push(...q);
  for (let i = 0; i < 3; i++) row.normals.push(...n);
  for (const q of uv) row.uvs.push(...q);
}
/** Trojúhelníky s otočením tak, aby lícovaly s normálou. */
function triangles(
  row: VisualPatch,
  n: Xyz,
  pts: readonly Xyz[],
  uv: readonly [number, number][],
  index: readonly (readonly [number, number, number])[],
) {
  for (const [a, b, c] of index) {
    const [p, q, r] = [pts[a]!, pts[b]!, pts[c]!];
    const e = [q[0] - p[0], q[1] - p[1], q[2] - p[2]] as const;
    const f = [r[0] - p[0], r[1] - p[1], r[2] - p[2]] as const;
    const facing =
      (e[1] * f[2] - e[2] * f[1]) * n[0] +
      (e[2] * f[0] - e[0] * f[2]) * n[1] +
      (e[0] * f[1] - e[1] * f[0]) * n[2];
    const order = facing >= 0 ? [a, b, c] : [a, c, b];
    triangle(
      row,
      n,
      order.map((i) => pts[i]!),
      order.map((i) => uv[i]!),
    );
  }
}
/**
 * Svislá plocha. Vzorek běží zleva doprava při pohledu na líc a počítá se od počátku projektu,
 * takže po rozdělení stěny navazuje.
 */
function wallQuad(
  row: VisualPatch,
  a: Vec2,
  b: Vec2,
  z0: number,
  z1: number,
  solid: readonly Vec2[],
) {
  const len = distance(a, b);
  if (len < 0.5 || z1 - z0 < 0.5) return;
  const turn = signedArea([...solid]) > 0 ? 1 : -1;
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const n: Xyz = [u.y * turn, 0, -u.x * turn];
  // vpravo při pohledu na líc: normála míří k divákovi
  const right = { x: -n[2], y: n[0] };
  const s = (q: Vec2) => -(q.x * right.x + q.y * right.y);
  const pts: Xyz[] = [
    [a.x, z0, a.y],
    [b.x, z0, b.y],
    [b.x, z1, b.y],
    [a.x, z1, a.y],
  ];
  const uv: [number, number][] = [
    [s(a), z0],
    [s(b), z0],
    [s(b), z1],
    [s(a), z1],
  ];
  triangles(row, n, pts, uv, [
    [0, 1, 2],
    [0, 2, 3],
  ]);
}
function flat(
  row: VisualPatch,
  polygon: readonly Vec2[],
  holes: readonly (readonly Vec2[])[],
  z: number,
  up: boolean,
) {
  const all = [polygon, ...holes].flat();
  triangles(
    row,
    [0, up ? 1 : -1, 0],
    all.map((q): Xyz => [q.x, z, q.y]),
    all.map((q): [number, number] => [q.x, up ? -q.y : q.y]),
    triangulate(polygon, holes),
  );
}
function prism(
  row: VisualPatch,
  polygon: readonly Vec2[],
  holes: readonly (readonly Vec2[])[],
  z0: number,
  z1: number,
  sides: boolean,
) {
  flat(row, polygon, holes, z1, true);
  flat(row, polygon, holes, z0, false);
  if (!sides) return;
  polygon.forEach((a, i) => wallQuad(row, a, polygon[(i + 1) % polygon.length]!, z0, z1, polygon));
  for (const h of holes) {
    // stěna otvoru míří dovnitř otvoru
    const turned = [...h].reverse();
    h.forEach((a, i) => wallQuad(row, a, h[(i + 1) % h.length]!, z0, z1, turned));
  }
}
/** Kousek terénu; vzorek leží v půdorysu. */
function spotTriangle(row: VisualPatch, t: TerrainTriangle, lift: number) {
  const pts = t.map((q): Xyz => [q.x, q.zMm + lift, q.y]);
  const [a, b, c] = pts as [Xyz, Xyz, Xyz];
  const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
  const n: Xyz = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
  const k = Math.hypot(...n) * (n[1] < 0 ? -1 : 1);
  if (!k) return;
  triangles(
    row,
    [n[0] / k, n[1] / k, n[2] / k],
    pts,
    t.map((q): [number, number] => [q.x, -q.y]),
    [[0, 1, 2]],
  );
}
/** Rovina střechy; vzorek jde po spádu ve skutečné délce. */
function sloped(
  row: VisualPatch,
  polygon: readonly Vec2[],
  f: Pick<RoofFace, 'plane'>,
  lift: number,
  up: boolean,
) {
  const { gx, gy } = f.plane;
  const g = Math.hypot(gx, gy);
  const k = Math.hypot(1, g);
  const dir = g > 1e-9 ? { x: gx / g, y: gy / g } : { x: 0, y: -1 };
  const sign = up ? 1 : -1;
  const n: Xyz = [(-gx / k) * sign, sign / k, (-gy / k) * sign];
  triangles(
    row,
    n,
    polygon.map((q): Xyz => [q.x, planeZ(f.plane, q) + lift, q.y]),
    polygon.map((q): [number, number] => [
      -q.x * dir.y + q.y * dir.x,
      (q.x * dir.x + q.y * dir.y) * k,
    ]),
    triangulate(polygon),
  );
}
function roofSlab(row: VisualPatch, f: RoofFace) {
  sloped(row, f.polygon, f, f.thickMm, true);
  sloped(row, f.polygon, f, 0, false);
  if (f.thickMm < 0.5) return;
  const turn = signedArea(f.polygon) > 0 ? 1 : -1;
  f.polygon.forEach((a, i) => {
    const b = f.polygon[(i + 1) % f.polygon.length]!;
    const len = distance(a, b);
    if (len < 0.5) return;
    const n: Xyz = [((b.y - a.y) / len) * turn, 0, (-(b.x - a.x) / len) * turn];
    const [za, zb] = [planeZ(f.plane, a), planeZ(f.plane, b)];
    triangles(
      row,
      n,
      [
        [a.x, za, a.y],
        [b.x, zb, b.y],
        [b.x, zb + f.thickMm, b.y],
        [a.x, za + f.thickMm, a.y],
      ],
      [
        [0, 0],
        [len, 0],
        [len, f.thickMm],
        [0, f.thickMm],
      ],
      [
        [0, 1, 2],
        [0, 2, 3],
      ],
    );
  });
}

/** Zdivo mezi korunou obvodové stěny a střechou. Do výkazu nejde, tam patří položka štítu. */
function gables(
  p: Project,
  faces: readonly RoofFace[],
  patchOf: (wallId: Id, floorId: Id) => VisualPatch,
) {
  for (const w of Object.values(p.walls)) {
    const own = faces.filter((f) => f.floorId === w.floorId);
    const floor = p.floors[w.floorId];
    const [na, nb] = [p.wallNodes[w.startNode], p.wallNodes[w.endNode]];
    if (!own.length || !floor || !na || !nb || w.type !== 'exterior') continue;
    const [a, b] = [applyPlacement(na, floor.placement), applyPlacement(nb, floor.placement)];
    const length = distance(a, b);
    if (length < 1) continue;
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const top = floor.elevationMm + w.heightMm - (floor.conduitLayers?.floor.thicknessMm ?? 0);
    const cuts = [0, length];
    for (const f of own)
      f.polygon.forEach((q, i) => {
        const r = f.polygon[(i + 1) % f.polygon.length]!;
        const e = sub(r, q);
        const d = u.x * e.y - u.y * e.x;
        if (Math.abs(d) < 1e-9) return;
        const s = ((q.x - a.x) * e.y - (q.y - a.y) * e.x) / d;
        if (s > 1 && s < length - 1) cuts.push(s);
      });
    cuts.sort((x, y) => x - y);
    const half = w.thicknessMm / 2;
    const at = (s: number, t: number): Vec2 => ({
      x: a.x + u.x * s - u.y * t,
      y: a.y + u.y * s + u.x * t,
    });
    cuts.slice(1).forEach((end, i) => {
      const start = cuts[i]!;
      if (end - start < 1) return;
      const f = own.find((x) => pointInPolygon(at((start + end) / 2, 0), x.polygon));
      if (!f) return;
      const row = patchOf(w.id, w.floorId);
      for (const t of [-half, half]) {
        // každý líc má vlastní výšku, jinak by zdivo na okapu vystoupilo nad krytinu
        const z = (s: number) => planeZ(f.plane, at(s, t)) - top - 5;
        let [s0, s1] = [start, end];
        const [h0, h1] = [z(s0), z(s1)];
        if (h0 <= 1 && h1 <= 1) continue;
        if (h0 < 0) s0 += ((s1 - s0) * -h0) / (h1 - h0);
        else if (h1 < 0) s1 = s0 + ((s1 - s0) * h0) / (h0 - h1);
        const [z0, z1] = [Math.max(0, z(s0)), Math.max(0, z(s1))];
        const sign = Math.sign(t);
        const [q, r] = [at(s0, t), at(s1, t)];
        const n: Xyz = [-u.y * sign, 0, u.x * sign];
        const right = { x: n[2], y: -n[0] };
        const along = (v: Vec2) => v.x * right.x + v.y * right.y;
        triangles(
          row,
          n,
          [
            [q.x, top, q.y],
            [r.x, top, r.y],
            [r.x, top + z1, r.y],
            [q.x, top + z0, q.y],
          ],
          [
            [along(q), top],
            [along(r), top],
            [along(r), top + z1],
            [along(q), top + z0],
          ],
          [
            [0, 1, 2],
            [0, 2, 3],
          ],
        );
      }
    });
  }
}

/** Krátká značka stavu stavby, ze kterého scéna vznikla. Uložené pohledy a časy ji nemění. */
export function sceneRevision(p: Project): string {
  const { materials, surfaces } = p.visual ?? { materials: [], surfaces: [] };
  const text = JSON.stringify([
    ...INPUTS.map((k) => (k === 'visual' || k === 'energy' ? null : p[k])),
    ...[materials, surfaces, p.energy?.pv, p.energy?.topAzimuthDeg],
  ]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

/** Textury, na které vzhled odkazuje, ale v projektu chybí; plocha pak má jen základní barvu. */
export const missingTextures = (p: Project, has: (assetId: string) => boolean) =>
  (p.visual?.materials ?? []).flatMap((m) =>
    [m.texture, m.normal].flatMap((t) =>
      t && !has(t.assetId) ? [{ materialId: m.id, material: m.name, texture: t.name }] : [],
    ),
  );

export function patchAreaM2({ positions: q }: Pick<VisualPatch, 'positions'>): number {
  let sum = 0;
  for (let i = 0; i < q.length; i += 9) {
    const e = [q[i + 3]! - q[i]!, q[i + 4]! - q[i + 1]!, q[i + 5]! - q[i + 2]!] as const;
    const f = [q[i + 6]! - q[i]!, q[i + 7]! - q[i + 1]!, q[i + 8]! - q[i + 2]!] as const;
    sum += Math.hypot(
      e[1] * f[2] - e[2] * f[1],
      e[2] * f[0] - e[0] * f[2],
      e[0] * f[1] - e[1] * f[0],
    );
  }
  return sum / 2e6;
}
