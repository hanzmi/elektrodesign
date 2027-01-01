import {
  type Id,
  type Project,
  CommandError,
  createSeededIdGenerator,
  defineCommand,
  draftState,
  execute,
} from '@ed/core';
import { z } from 'zod';
import { addWalls } from './commands';
import { foundationTakeoff } from './foundation';
import { crossesItself, moveOutlineSide } from './foundation-slab';
import { floorWalls } from './plan';
import { lerp, type Vec2, distance } from './vec2';

export interface OutlineGap {
  /** Dva volné konce stěn nejblíž k sobě; spojnice je jen návrh. */
  a: Vec2;
  b: Vec2;
  mm: number;
}
/** Volné konce stěn nejnižšího podlaží a návrh jejich spojení, když chybí uzavřený obrys. */
export function outlineGaps(p: Project): { ends: Vec2[]; gaps: OutlineGap[] } {
  const { floorId, issues } = foundationTakeoff(p);
  if (!floorId || !issues.some((x) => x.code === 'noOutline')) return { ends: [], gaps: [] };
  const axes = floorWalls(p, floorId);
  const points = axes.flatMap((w) => [w.a, w.b]);
  const ends = points.filter(
    (v, i) =>
      !points.some((o, k) => k !== i && distance(v, o) < 1) &&
      // konec opřený o bok jiné stěny volný není
      !axes.some((w, k) => k !== i >> 1 && onAxis(v, w.a, w.b)),
  );
  const pairs = ends
    .flatMap((a, i) => ends.slice(i + 1).map((b) => ({ a, b, mm: distance(a, b) })))
    // konce téže stěny spojnicí obrys neuzavřou
    .filter((x) => !axes.some((w) => same(w.a, x.a) && same(w.b, x.b)))
    .sort((x, y) => x.mm - y.mm);
  const used = new Set<Vec2>();
  const gaps = pairs.filter((x) => {
    if (used.has(x.a) || used.has(x.b)) return false;
    used.add(x.a).add(x.b);
    return true;
  });
  return { ends, gaps };
}
const same = (a: Vec2, b: Vec2) => distance(a, b) < 1;
const onAxis = (v: Vec2, a: Vec2, b: Vec2) => {
  const len = distance(a, b);
  const t = len && ((v.x - a.x) * (b.x - a.x) + (v.y - a.y) * (b.y - a.y)) / len ** 2;
  return t > 0 && t < 1 && distance(v, lerp(a, b, t)) < 1;
};

/** Uzavře vlastní obrys desky spojnicemi volných konců. Stěny v půdorysu se nemění. */
export const closeFoundationOutline = defineCommand<Record<string, never>>(
  'foundation.closeOutline',
  (draft) => {
    const p = draftState(draft);
    const { gaps } = outlineGaps(p);
    if (!gaps.length) throw new CommandError('Obrys nemá volné konce, které by šlo spojit.');
    const { floorId } = foundationTakeoff(p);
    const walls = Object.values(p.walls).filter((w) => w.floorId === floorId);
    const thicknessMm = Math.max(...walls.map((w) => w.thicknessMm));
    // spojnice se zkusí jako stěna na kopii projektu, uloží se jen výsledný obrys
    let trial = p;
    const ids = createSeededIdGenerator(1);
    for (const { a, b } of gaps)
      trial = execute(
        trial,
        addWalls({
          floorId: floorId!,
          points: [a, b],
          closed: false,
          thicknessMm,
          heightMm: walls[0]!.heightMm,
          type: 'exterior',
        }),
        { ids, actor: 'user' },
      ).state;
    const { polygons } = foundationTakeoff(trial);
    if (!polygons.length)
      throw new CommandError('Spojením volných konců obrys nevznikne. Nakreslete vlastní obrys.');
    const f = draft.foundation!;
    f.outline = { kind: 'own', polygons };
    // přesahy už v převzatém tvaru jsou
    if (f.slab) f.slab = { ...f.slab, overhangMm: 0, overhangs: [] };
  },
  z.strictObject({}),
);

/**
 * Posune stranu obrysu desky o `byMm` ven. U převzatého obrysu změní přesah u stěny, vlastní obrys
 * posune; sousední strany se prodlouží nebo zkrátí.
 */
export const moveFoundationSide = defineCommand<{ side: number; byMm: number }>(
  'foundation.moveSide',
  (draft, { side, byMm }) => {
    const p = draftState(draft);
    const { sides } = foundationTakeoff(p);
    const s = sides[side];
    if (!s) throw new CommandError('Strana obrysu neexistuje.');
    const { slab, outline } = p.foundation!;
    if (outline?.kind === 'own') {
      const first = sides.findIndex((x) => x.polygon === s.polygon);
      const moved = moveOutlineSide(outline.polygons[s.polygon]!, side - first, byMm);
      if (!moved || crossesItself(moved))
        throw new CommandError('O tolik stranu posunout nejde, obrys by se zrušil.');
      draft.foundation!.outline = {
        kind: 'own',
        polygons: outline.polygons.map((x, i) => (i === s.polygon ? moved : x)),
      };
      return;
    }
    if (!slab || !s.wallId)
      throw new CommandError('Strana není u stěny. Převezměte obrys jako vlastní a posuňte ho.');
    const wallId: Id = s.wallId;
    const overhangMm = s.overhangMm + byMm;
    const rest = (slab.overhangs ?? []).filter((x) => x.wallId !== wallId);
    draft.foundation!.slab = {
      ...slab,
      overhangs: overhangMm === slab.overhangMm ? rest : [...rest, { wallId, overhangMm }],
    };
    if (foundationTakeoff(draftState(draft)).issues.some((x) => x.code === 'outlineBroken'))
      throw new CommandError('O tolik stranu posunout nejde, obrys by se zrušil.');
  },
  z.strictObject({
    side: z.int().min(0).max(25_000),
    byMm: z.number().min(-100_000).max(100_000),
  }),
);

/** Kontrolní úhlopříčky obrysu: u čtyřúhelníku obě, jinde nejdelší spojnice dvou rohů. */
export function outlineDiagonals(polygon: readonly Vec2[]): OutlineGap[] {
  const all = polygon.flatMap((a, i) =>
    polygon.slice(i + 2).flatMap((b, k) => {
      const j = i + 2 + k;
      return i === 0 && j === polygon.length - 1 ? [] : [{ a, b, mm: distance(a, b) }];
    }),
  );
  if (polygon.length === 4) return all;
  return all.sort((x, y) => y.mm - x.mm).slice(0, 1);
}
