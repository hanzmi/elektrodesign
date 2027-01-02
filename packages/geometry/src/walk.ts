import type { Id, Point, Project } from '@ed/core';
import { applyPlacement } from './calibration';
import { equipmentModel, equipmentOutline, heightRange } from './equipment-shape';
import { drapedArea, plotReport, terrainAt, type TerrainTriangle } from './plot';
import { pointInPolygon } from './polygon';
import { interiorPoint } from './interior';
import { roomFloors } from './resolve';
import { projectOnSegment } from './segment';
import { stairTakeoff } from './stairs';
import { openingViews, sceneModel } from './twin';
import { equipmentOnFloorMm, furnitureBoxes, plotObjectBoxes } from './visual-extras';
import type { Vec2 } from './vec2';
import { visualScene } from './visual-scene';

/**
 * Procházka stavbou z pohledu očí. Překážky jsou stejná tělesa jako v technickém 3D a řezu,
 * zavřený otvor je překážka navíc. Nic se neukládá, pohyb je jen stav pohledu.
 */
export const WALK = {
  /** Poloměr a výška postavy, nejvyšší schod nahoru i dolů, mm. */
  radiusMm: 220,
  bodyMm: 1750,
  stepMm: 350,
  /** Delší pohyb se dělí, aby neprošel tenkou stěnou. */
  moveMm: 50,
  eyeMm: 1650,
} as const;
/** Nohy jsou výška chodidel nad ±0. */
export interface WalkState {
  x: number;
  y: number;
  feetMm: number;
}
export type WalkStop = 'wall' | 'closed' | 'equipment' | 'stair' | 'object' | 'step' | 'drop';
export interface WalkBlock {
  reason: WalkStop;
  /** Stěna, otvor, vybavení nebo schodiště, které brání v cestě. */
  sourceId: string | null;
}
interface Body {
  polygon: readonly Vec2[];
  holes: readonly (readonly Vec2[])[];
  z0: number;
  z1: number;
  reason: WalkStop;
  sourceId: string;
  box: readonly [number, number, number, number];
  /** Jen zavřený otvor; otevřený se přeskočí. */
  openingId?: Id;
  noGround?: true;
}
export interface WalkWorld {
  bodies: Body[];
  /** Vodorovné pochozí plochy bez vlastního tělesa. */
  floors: Pick<Body, 'polygon' | 'holes' | 'z1' | 'box'>[];
  terrain: readonly TerrainTriangle[];
  groundMm: number;
  doors: { id: Id; kind: string; center: Vec2; z0: number; z1: number }[];
}
const box = (q: readonly Vec2[]) =>
  [
    Math.min(...q.map((v) => v.x)),
    Math.min(...q.map((v) => v.y)),
    Math.max(...q.map((v) => v.x)),
    Math.max(...q.map((v) => v.y)),
  ] as const;
const within = (q: Vec2, b: Pick<Body, 'polygon' | 'holes' | 'box'>) =>
  q.x >= b.box[0] &&
  q.x <= b.box[2] &&
  q.y >= b.box[1] &&
  q.y <= b.box[3] &&
  pointInPolygon(q, b.polygon) &&
  !b.holes.some((h) => pointInPolygon(q, h));

let last: { project: Project; world: WalkWorld } | undefined;
export function walkWorld(p: Project): WalkWorld {
  if (last?.project === p) return last.world;
  const world = build(p);
  last = { project: p, world };
  return world;
}
function build(p: Project): WalkWorld {
  const bodies: Body[] = [];
  const floors: WalkWorld['floors'] = [];
  const doors: WalkWorld['doors'] = [];
  for (const s of sceneModel(p).solids)
    bodies.push({
      ...{ polygon: s.polygon, holes: s.holes, z0: s.z0, z1: s.z1 },
      ...{ reason: s.kind === 'stair' ? 'stair' : 'wall', sourceId: s.sourceId },
      box: box(s.polygon),
    });
  const stairs = (p.stairs ?? []).flatMap((s) => {
    const floor = p.floors[s.floorId];
    const { riseMm, outline } = stairTakeoff(p, s);
    return floor && riseMm !== null
      ? [
          {
            topMm: floor.elevationMm + riseMm,
            hole: outline.map((q) => applyPlacement(q, floor.placement)),
          },
        ]
      : [];
  });
  for (const floorId of p.floorOrder) {
    const floor = p.floors[floorId];
    if (!floor) continue;
    const at = (q: Vec2) => applyPlacement(q, floor.placement);
    const level = roomFloors(p, floorId);
    const own = level.zones.map((z) => ({ polygon: z.polygon.map(at), mm: z.mm - level.base }));
    const holes = stairs
      .filter((s) => Math.abs(s.topMm - floor.elevationMm) < 1)
      .map((s) => s.hole);
    const add = (polygon: Vec2[], cut: Vec2[][], z1: number) =>
      floors.push({ polygon, holes: cut, z1, box: box(polygon) });
    for (const z of own) add(z.polygon, holes, floor.elevationMm + z.mm);
    for (const o of level.outlines)
      add(o.map(at), [...holes, ...own.map((z) => z.polygon)], floor.elevationMm);
  }
  const view = openingViews(p);
  for (const o of Object.values(p.openings)) {
    const v = view(o.id);
    if (!v) continue;
    const half = v.widthMm / 2;
    const t = p.walls[o.wallId]!.thicknessMm / 2 + 1;
    const point = (s: number, k: number) => ({
      x: v.center.x + v.axis.x * s + v.normal.x * k,
      y: v.center.y + v.axis.y * s + v.normal.y * k,
    });
    const quad = (k: number) => [
      point(-half, -k),
      point(half, -k),
      point(half, k),
      point(-half, k),
    ];
    if (o.kind !== 'window') {
      const sill = quad(t + 60);
      floors.push({ polygon: sill, holes: [], z1: v.z0, box: box(sill) });
      doors.push({ id: o.id, kind: o.kind, center: v.center, z0: v.z0, z1: v.z1 });
    }
    if (o.kind === 'passage') continue;
    const leaf = quad(Math.min(t, 50));
    bodies.push({
      ...{ polygon: leaf, holes: [], z0: v.z0, z1: v.z1, box: box(leaf), noGround: true },
      ...{ reason: 'closed', sourceId: o.id, openingId: o.id },
    });
  }
  for (const e of Object.values(p.equipment)) {
    const floor = p.floors[e.floorId];
    if (!floor) continue;
    const z = equipmentOnFloorMm(p, e);
    const [lo, hi] = heightRange(e);
    const list = equipmentModel(p, e)
      ? [
          {
            polygon: equipmentOutline(p, e).map((q) => applyPlacement(q, floor.placement)),
            ...{ z0: z + lo, z1: z + hi },
          },
        ]
      : furnitureBoxes(p, e);
    for (const b of list)
      bodies.push({
        ...{ ...b, holes: [], box: box(b.polygon), noGround: true },
        ...{ reason: 'equipment', sourceId: e.id },
      });
  }
  const plot = plotReport(p);
  const groundMm = visualScene(p).groundMm;
  const terrain = [...(plot?.surface ?? [])];
  if (p.plot) {
    for (const a of p.plot.areas) if (a.cut) terrain.push(...(drapedArea(p, a) ?? []));
    const bases = new Map(plot?.objects.map((x) => [x.id, x.baseMm]));
    for (const x of p.plot.objects)
      for (const b of plotObjectBoxes(x, bases.get(x.id) ?? groundMm))
        bodies.push({
          ...{ ...b, holes: [], box: box(b.polygon), noGround: true },
          ...{ reason: 'object', sourceId: x.id },
        });
  }
  return { bodies, floors, terrain, groundMm, doors };
}

/** Nejvyšší plocha, na kterou se dá z dané výšky stoupnout. Nic níž než `groundMm` není. */
export function groundAt(w: WalkWorld, q: Vec2, feetMm: number): number {
  const reach = feetMm + WALK.stepMm;
  const earth = w.terrain.length ? terrainAt(w.terrain, q) : null;
  // mimo zadaný terén je rovina; uvnitř terénu chybí jen pod domem
  let best = earth ?? w.groundMm;
  const use = (b: Pick<Body, 'polygon' | 'holes' | 'z1' | 'box'>) => {
    if (b.z1 > best && b.z1 <= reach && within(q, b)) best = b.z1;
  };
  for (const b of w.bodies) if (!b.noGround) use(b);
  for (const f of w.floors) use(f);
  return best;
}
type Hit = WalkBlock & { nx: number; ny: number; depth: number };
function hit(w: WalkWorld, q: Vec2, feetMm: number, open: ReadonlySet<string>): Hit | null {
  let worst: Hit | null = null;
  const r = WALK.radiusMm;
  for (const b of w.bodies) {
    if (b.z1 <= feetMm + WALK.stepMm || b.z0 >= feetMm + WALK.bodyMm) continue;
    if (b.openingId && open.has(b.openingId)) continue;
    if (q.x < b.box[0] - r || q.x > b.box[2] + r || q.y < b.box[1] - r || q.y > b.box[3] + r)
      continue;
    const inside = within(q, b);
    // vedlejší stupeň je u ramene vždy výš nebo níž, rozhoduje až jeho půdorys
    if (b.reason === 'stair' && !inside) continue;
    let near = { distance: Infinity, x: 0, y: 0 };
    for (const ring of [b.polygon, ...b.holes])
      ring.forEach((a, i) => {
        const s = projectOnSegment(q, a, ring[(i + 1) % ring.length]!);
        if (s.distance < near.distance) near = { distance: s.distance, ...s.point };
      });
    if (!inside && near.distance >= r) continue;
    const depth = inside ? r + near.distance : r - near.distance;
    if (worst && worst.depth >= depth) continue;
    const sign = inside ? -1 : 1;
    const len = near.distance || 1;
    worst = {
      ...{ reason: b.reason, sourceId: b.sourceId, depth },
      ...{ nx: (sign * (q.x - near.x)) / len, ny: (sign * (q.y - near.y)) / len },
    };
  }
  return worst;
}
/** Jeden malý krok; null = prošel. */
function tryStep(
  w: WalkWorld,
  s: WalkState,
  d: Vec2,
  open: ReadonlySet<string>,
): { state: WalkState } | { block: WalkBlock; hit?: Hit } {
  const q = { x: s.x + d.x, y: s.y + d.y };
  const feetMm = groundAt(w, q, s.feetMm);
  if (s.feetMm - feetMm > WALK.stepMm) return { block: { reason: 'drop', sourceId: null } };
  const h = hit(w, q, Math.max(feetMm, s.feetMm - WALK.stepMm), open);
  if (!h) {
    const earth = w.terrain.length ? terrainAt(w.terrain, q) : null;
    if (earth !== null && earth - s.feetMm > WALK.stepMm && feetMm < earth)
      return { block: { reason: 'step', sourceId: null } };
    return { state: { ...q, feetMm } };
  }
  return { block: { reason: h.reason, sourceId: h.sourceId }, hit: h };
}
/** Posun o vektor s klouzáním podél překážky. `block` říká, co pohyb omezilo. */
export function walkMove(
  w: WalkWorld,
  from: WalkState,
  delta: Vec2,
  open: ReadonlySet<string> = new Set(),
): { state: WalkState; block: WalkBlock | null } {
  const length = Math.hypot(delta.x, delta.y);
  const n = Math.ceil(length / WALK.moveMm);
  let state = from;
  let block: WalkBlock | null = null;
  for (let i = 0; i < n; i++) {
    const d = { x: delta.x / n, y: delta.y / n };
    const first = tryStep(w, state, d, open);
    if ('state' in first) {
      state = first.state;
      continue;
    }
    block = first.block;
    const h = first.hit;
    if (!h) break;
    const k = d.x * h.nx + d.y * h.ny;
    const slide = { x: d.x - h.nx * k, y: d.y - h.ny * k };
    if (Math.hypot(slide.x, slide.y) < 1) break;
    const second = tryStep(w, state, slide, open);
    if (!('state' in second)) break;
    state = second.state;
  }
  return { state, block };
}
/** Místo je volné, když se do něj postava vejde a má pod sebou zem. */
export const standsFree = (w: WalkWorld, s: WalkState, open: ReadonlySet<string> = new Set()) =>
  !hit(w, s, s.feetMm, open);
/** Nejbližší volné místo na stejné úrovni, do 6 m. */
export function safeSpot(
  w: WalkWorld,
  q: Point,
  nearFeetMm: number,
  open: ReadonlySet<string> = new Set(),
): WalkState | null {
  for (let r = 0; r <= 6000; r += 150) {
    const n = r ? Math.max(8, Math.ceil((r * 2 * Math.PI) / 300)) : 1;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const at = { x: q.x + r * Math.cos(a), y: q.y + r * Math.sin(a) };
      const feetMm = groundAt(w, at, nearFeetMm);
      if (Math.abs(feetMm - nearFeetMm) > WALK.stepMm * 2) continue;
      const s = { ...at, feetMm };
      if (standsFree(w, s, open)) return s;
    }
  }
  return null;
}
/** Těleso, ve kterém leží kamera; po změně stavby může uložený pohled skončit ve zdi. */
export function cameraInside(
  p: Project,
  at: { x: number; y: number; z: number },
): { sourceId: string; kind: 'wall' | 'equipment' | 'stair' | 'object' } | null {
  const b = walkWorld(p).bodies.find(
    (x) => !x.openingId && at.z > x.z0 && at.z < x.z1 && within(at, x),
  );
  return b ? { sourceId: b.sourceId, kind: b.reason as 'wall' } : null;
}
export interface WalkResult {
  /** Došel až k poslednímu bodu. */
  reached: boolean;
  end: WalkState;
  lengthMm: number;
  /** Bod, ke kterému se nedostal, a překážka. */
  stopped: { point: number; block: WalkBlock } | null;
  /** Místa, kde postava stála u jednotlivých bodů. */
  at: WalkState[];
}
/** Přímá chůze od bodu k bodu, pro kontrolu cesty bez obrazovky. */
export function walkTo(
  w: WalkWorld,
  start: WalkState,
  points: readonly Vec2[],
  open: ReadonlySet<string> = new Set(),
): WalkResult {
  let state = start;
  let lengthMm = 0;
  const at: WalkState[] = [];
  for (const [i, to] of points.entries()) {
    let block: WalkBlock | null = null;
    let best = Math.hypot(to.x - state.x, to.y - state.y);
    let idle = 0;
    while (best > 30) {
      const left = Math.hypot(to.x - state.x, to.y - state.y);
      const k = Math.min(1, WALK.moveMm / left);
      const r = walkMove(w, state, { x: (to.x - state.x) * k, y: (to.y - state.y) * k }, open);
      lengthMm += Math.hypot(r.state.x - state.x, r.state.y - state.y);
      state = r.state;
      block = r.block ?? block;
      const now = Math.hypot(to.x - state.x, to.y - state.y);
      idle = now < best - 1 ? 0 : idle + 1;
      best = Math.min(best, now);
      if (idle > 3) break;
    }
    if (best > 30)
      return {
        ...{ reached: false, end: state, lengthMm, at },
        stopped: { point: i, block: block ?? { reason: 'wall', sourceId: null } },
      };
    at.push(state);
  }
  return { reached: true, end: state, lengthMm, stopped: null, at };
}

/** Začátek procházky: venku 1,5 m před prvními vchodovými dveřmi, jinak v první místnosti. */
export function startSpot(p: Project): (WalkState & { look: Vec2 }) | null {
  const w = walkWorld(p);
  const view = openingViews(p);
  const entry = Object.values(p.openings)
    .filter((o) => o.kind !== 'window')
    .map((o) => view(o.id))
    .filter((v) => !!v && v.outsideInferred)
    .sort((a, b) => a!.z0 - b!.z0)[0];
  if (entry) {
    const { center: c, normal: n } = entry;
    const s = safeSpot(w, { x: c.x + n.x * 1500, y: c.y + n.y * 1500 }, entry.z0);
    if (s) return { ...s, look: { x: c.x - s.x, y: c.y - s.y } };
  }
  for (const room of Object.values(p.rooms)) {
    const s = roomSpot(p, room.id);
    if (s) return { ...s, look: { x: 1, y: 0 } };
  }
  return null;
}
/** Volné místo v místnosti, pro skok bez chůze. */
export function roomSpot(p: Project, roomId: Id): WalkState | null {
  const floorId = p.rooms[roomId]?.floorId;
  const floor = floorId && p.floors[floorId];
  const zone = floor && roomFloors(p, floorId).zones.find((z) => z.id === roomId);
  const inside = zone && interiorPoint(zone.polygon);
  return inside
    ? safeSpot(walkWorld(p), applyPlacement(inside, floor.placement), floor.elevationMm)
    : null;
}
/** Podlaží pod nohama; pod nejnižším platí nejnižší. */
export function floorUnder(p: Project, feetMm: number): Id | null {
  const list = p.floorOrder
    .filter((id) => p.floors[id])
    .sort((a, b) => p.floors[b]!.elevationMm - p.floors[a]!.elevationMm);
  return (
    list.find((id) => p.floors[id]!.elevationMm <= feetMm + WALK.stepMm) ?? list.at(-1) ?? null
  );
}
