import type { FormBlockType, FormBlockWall, Foundation, Id, Project } from '@ed/core';
import { foundationTakeoff } from './foundation';
import { joinAxes } from './join-axes';
import { wallJointsByNode, wallOutlines } from './outline';
import type { WallAxis } from './plan';
import { regionAreaM2 } from './region';
import { type Vec2, add, normalize, distance, perpLeft, scale, sub } from './vec2';

/** Úsek pasu, na který se bednění staví. */
export interface BlockSupport {
  id: Id;
  stripId: Id;
  floorId: Id;
  widthMm: number;
  topMm: number;
  offsetMm: number;
  axis: WallAxis;
}

export interface BlockWallShape {
  wall: FormBlockWall;
  type: FormBlockType;
  floorId: Id;
  /** Osa tvárnic ve skutečné poloze, od začátku ke konci. */
  a: Vec2;
  b: Vec2;
  axis: WallAxis;
  /** Spodek zakládací vrstvy, spodek první řady a vršek poslední řady nad ±0. */
  baseMm: number;
  firstMm: number;
  topMm: number;
  /** Půdorys; další díly jsou výplně styku tří a víc stěn. */
  polygons: Vec2[][];
  /** Líc tvárnice uvnitř pasu, mm; záporný přesahuje. null = samostatná stěna. */
  sides: { left: number; right: number } | null;
}

/** Výška od podkladu po vršek dané řady. */
export const blockRise = (t: FormBlockType, rows: number) =>
  t.beddingMm + rows * t.heightMm + Math.max(0, rows - 1) * t.bedJointMm;

/** Kolik celých řad se vejde pod cílovou výšku a kolik do ní zbývá. */
export function blockRowsTo(t: FormBlockType, riseMm: number) {
  const rows = Math.max(
    0,
    Math.floor((riseMm - t.beddingMm + t.bedJointMm) / (t.heightMm + t.bedJointMm) + 1e-6),
  );
  return { rows, leftMm: riseMm - (rows ? blockRise(t, rows) : 0) };
}

/** Tvar bednění podle úseků pasů. Rohy se spojí na pokos, vazbu řad řeší kladečský plán. */
export function blockWallShapes(
  f: Foundation,
  supports: readonly BlockSupport[],
  floorExists: (id: Id) => boolean,
): BlockWallShape[] {
  const out: BlockWallShape[] = [];
  for (const wall of f.blockWalls) {
    const type = f.blockTypes.find((x) => x.id === wall.typeId);
    if (!type) continue;
    const { place } = wall;
    const from =
      place.kind === 'strip'
        ? supports.filter((r) => r.stripId === place.stripId && r.id === place.runId)
        : floorExists(place.floorId)
          ? [
              {
                floorId: place.floorId,
                widthMm: type.widthMm,
                topMm: place.baseMm,
                offsetMm: 0,
                axis: {
                  id: wall.id,
                  startNode: `${wall.id}:a` as Id,
                  endNode: `${wall.id}:b` as Id,
                  a: place.a,
                  b: place.b,
                  thicknessMm: type.widthMm,
                },
              },
            ]
          : [];
    from.forEach((s, i) => {
      const id = (i ? `${wall.id}@${i}` : wall.id) as Id;
      const u = normalize(sub(s.axis.b, s.axis.a));
      const side = { axis: 0, left: -1, right: 1 }[wall.align];
      const shiftMm = s.offsetMm + (side * (s.widthMm - type.widthMm)) / 2 + wall.offsetMm;
      const { startExtMm: s0, endExtMm: s1 } = wall;
      if (distance(s.axis.a, s.axis.b) + s0 + s1 < 1) return;
      const axis: WallAxis = {
        id,
        startNode: s0 ? (`${id}:a` as Id) : s.axis.startNode,
        endNode: s1 ? (`${id}:b` as Id) : s.axis.endNode,
        a: s0 ? sub(s.axis.a, scale(u, s0)) : s.axis.a,
        b: s1 ? add(s.axis.b, scale(u, s1)) : s.axis.b,
        thicknessMm: type.widthMm,
        ...(shiftMm && { shiftMm }),
      };
      const by = scale(perpLeft(u), shiftMm);
      const half = (s.widthMm - type.widthMm) / 2;
      const off = shiftMm - s.offsetMm;
      out.push({
        wall,
        type,
        floorId: s.floorId,
        a: add(axis.a, by),
        b: add(axis.b, by),
        axis,
        baseMm: s.topMm,
        firstMm: s.topMm + type.beddingMm,
        topMm: s.topMm + blockRise(type, wall.rows),
        polygons: [],
        sides: place.kind === 'strip' ? { left: half + off, right: half - off } : null,
      });
    });
  }
  for (const floorId of new Set(out.map((x) => x.floorId))) {
    const own = out.filter((x) => x.floorId === floorId);
    const joined = joinAxes(own.map((x) => x.axis));
    const outlines = wallOutlines(joined);
    own.forEach((x, i) => {
      x.axis = joined[i]!;
      x.polygons.push(outlines.get(x.axis.id)!);
    });
    for (const { nodeId, polygon } of wallJointsByNode(joined, outlines))
      own
        .filter((x) => x.axis.startNode === nodeId || x.axis.endNode === nodeId)
        .reduce((a, b) => (b.type.widthMm > a.type.widthMm ? b : a))
        .polygons.push(polygon);
  }
  return out;
}

export interface BlockIssue {
  /**
   * lostStrip = úsek pasu už není; replaces = pas je sám z tvárnic místo betonu; overhang = část
   * půdorysu areaM2 neleží na žádném pasu ve stejné výšce; slab = bednění zasahuje mm do desky;
   * target = do cílové výšky zbývá mm (záporné = je nad ní); overlap = stejné místo a výšku zabírá
   * jiné bednění (otherId) nebo pas (stripId).
   */
  code: 'lostStrip' | 'replaces' | 'overhang' | 'slab' | 'target' | 'overlap';
  wallId: Id;
  mm?: number;
  areaM2?: number;
  otherId?: Id;
  stripId?: Id;
}
export interface BlockWallResult {
  wall: FormBlockWall;
  type: FormBlockType;
  /** Úsek v půdorysu; null = pas, na kterém bednění stálo, už není. */
  shape: BlockWallShape | null;
  lengthMm: number;
  /** Spodek a vršek každé řady nad ±0. */
  rows: { z0: number; z1: number }[];
  /** Volné místo mezi vrškem bednění a spodkem desky; záporné = kolize. */
  slabGapMm: number | null;
  /** Celé řady, které se vejdou pod cílovou výšku. */
  target: { rows: number; leftMm: number } | null;
}

/** Zakládací vrstva a řady s kontrolou proti pasům, desce a cílové výšce. */
export function foundationBlocks(p: Project): { walls: BlockWallResult[]; issues: BlockIssue[] } {
  const f = p.foundation;
  if (!f?.blockWalls.length) return { walls: [], issues: [] };
  const t = foundationTakeoff(p);
  const issues: BlockIssue[] = [];
  const walls: BlockWallResult[] = [];
  const area = (own: Vec2[][], other: Vec2[][], both: boolean) =>
    regionAreaM2([...own, ...other], (inside) => {
      const at = inside.indexOf(true);
      return at >= 0 && at < own.length && inside.indexOf(true, own.length) >= 0 === both;
    });
  for (const wall of f.blockWalls) {
    const type = f.blockTypes.find((x) => x.id === wall.typeId);
    if (!type) continue;
    const shapes = t.blockWalls.filter((x) => x.wall.id === wall.id);
    if (!shapes.length) {
      issues.push({ code: 'lostStrip', wallId: wall.id });
      walls.push({ wall, type, shape: null, lengthMm: 0, rows: [], slabGapMm: null, target: null });
      continue;
    }
    for (const shape of shapes) {
      const { polygons, baseMm, firstMm, topMm } = shape;
      const { place } = wall;
      if (place.kind === 'strip') {
        if (f.strips.find((s) => s.id === place.stripId)?.blocks)
          issues.push({ code: 'replaces', wallId: wall.id, stripId: place.stripId });
        const base = t.pieces.filter(
          (x) => x.floorId === shape.floorId && Math.abs(x.z1 - baseMm) < 0.5,
        );
        const areaM2 = area(
          polygons,
          base.map((x) => x.polygon),
          false,
        );
        if (areaM2 > 1e-4) issues.push({ code: 'overhang', wallId: wall.id, areaM2 });
      }
      const slabGapMm =
        f.slab && t.slabBottomMm !== null && shape.floorId === t.floorId
          ? t.slabBottomMm - topMm
          : null;
      if (slabGapMm !== null && slabGapMm < -0.5)
        issues.push({ code: 'slab', wallId: wall.id, mm: -slabGapMm });
      const target =
        wall.targetMm === null ? null : blockRowsTo(type, Math.max(0, wall.targetMm - baseMm));
      if (wall.targetMm !== null && Math.abs(wall.targetMm - topMm) > 0.5)
        issues.push({ code: 'target', wallId: wall.id, mm: wall.targetMm - topMm });
      const meets = (x: { z0: number; z1: number }) => x.z0 < topMm - 0.5 && x.z1 > baseMm + 0.5;
      for (const other of t.blockWalls) {
        if (other === shape || other.floorId !== shape.floorId) continue;
        // každou dvojici jednou; styk v rohu dělí pokos beze zbytku
        if (t.blockWalls.indexOf(other) > t.blockWalls.indexOf(shape)) continue;
        if (!meets({ z0: other.baseMm, z1: other.topMm })) continue;
        const areaM2 = area(polygons, other.polygons, true);
        if (areaM2 > 1e-4)
          issues.push({ code: 'overlap', wallId: wall.id, otherId: other.wall.id, areaM2 });
      }
      for (const strip of f.strips) {
        const own = t.pieces.filter(
          (x) => x.stripId === strip.id && x.floorId === shape.floorId && meets(x),
        );
        const areaM2 = own.length
          ? area(
              polygons,
              own.map((x) => x.polygon),
              true,
            )
          : 0;
        if (areaM2 > 1e-4)
          issues.push({ code: 'overlap', wallId: wall.id, stripId: strip.id, areaM2 });
      }
      walls.push({
        wall,
        type,
        shape,
        lengthMm: distance(shape.a, shape.b),
        rows: Array.from({ length: wall.rows }, (_, i) => {
          const z0 = firstMm + i * (type.heightMm + type.bedJointMm);
          return { z0, z1: z0 + type.heightMm };
        }),
        slabGapMm,
        target,
      });
    }
  }
  return { walls, issues };
}
