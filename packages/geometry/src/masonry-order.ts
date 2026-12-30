import { type Id, type Masonry, type MasonrySpec, CommandError, defineCommand } from '@ed/core';
import { z } from 'zod';
import type { BlockPiece, masonryPlan } from './masonry';

type Plan = ReturnType<typeof masonryPlan>;
export type Block = Pick<Masonry, 'name' | 'length' | 'height' | 'depth'>;

/** Stejná tvárnice má stejné údaje výrobce a společnou zásobu dořezů. */
export const blockKey = (b: Block) => `${b.name}|${b.length}×${b.height}×${b.depth}`;

const mm = z.number().positive().max(100000).optional();
const amount = z.number().positive().max(1e6).optional();
const count = z.number().int().positive().max(1000).optional();
export const masonrySpecSchema = z.strictObject({
  shareCuts: z.boolean().optional(),
  profiled: z.boolean().optional(),
  kerfMm: z.number().min(0).max(50).optional(),
  reservePct: z.number().min(0).max(100).optional(),
  palletPcs: count,
  glueKgPerM3: amount,
  glueBagKg: amount,
  mortarKgPerM3: amount,
  mortarBagKg: amount,
  ringFaces: z.union([z.literal(1), z.literal(2)]).optional(),
  ringBlockMm: mm,
  ringBlockDepthMm: mm,
  ringInsulationMm: mm,
  uProfileMm: mm,
  uCoreCm2: amount,
  cornerBars: z.number().int().min(0).max(1000).optional(),
  cornerLengthMm: z.number().positive().max(100000).optional(),
  cornerDiameterMm: z.number().positive().max(100000).optional(),
  ringBars: count,
  ringBarMm: mm,
  barStockM: amount,
  barLapMm: mm,
  stirrupStepMm: mm,
  stirrupLengthMm: mm,
  stirrupMm: mm,
  tieRows: count,
  tieScrews: count,
  insulationAnchorsPerM2: amount,
});

/** Údaje výrobce a projektu k tvárnici pro výkaz a objednávku; null je smaže. */
export const setMasonrySpec = defineCommand<{ block: string; spec: MasonrySpec | null }>(
  'project.setMasonrySpec',
  (d, { block, spec }) => {
    const parsed = spec === null ? null : masonrySpecSchema.safeParse(spec);
    if (!block || parsed?.success === false) throw new CommandError('Neplatné údaje zdiva.');
    const all = { ...d.masonrySpecs };
    delete all[block];
    if (spec) all[block] = structuredClone(spec);
    d.masonrySpecs = all;
  },
  z.strictObject({ block: z.string().min(1), spec: masonrySpecSchema.nullable() }),
);

/** Dořez se stěnou, které patří. `end` = strana s původním čelem, na kterou navazuje soused. */
export interface CutNeed {
  wallId: Id;
  row: number;
  w: number;
  /** Kolik se u děrované tvárnice odřízne zleva; dutiny pak navazují svisle. */
  from: number | null;
  end: 'left' | 'right' | null;
}
export interface CutBlock {
  pieces: CutNeed[];
  leftMm: number;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.05;

/** Na které straně dořezu pokračuje řada. Volná strana je u ostění, rohu nebo výřezu. */
export function cutEnds(
  pieces: readonly BlockPiece[],
  joint: number,
): (piece: BlockPiece) => CutNeed['end'] {
  const rows = new Map<number, BlockPiece[]>();
  for (const p of pieces) rows.set(p.row, [...(rows.get(p.row) ?? []), p]);
  return (p) => {
    const row = rows.get(p.row) ?? [];
    const right = row.some((o) => near(o.x, p.x + p.w + joint));
    const left = row.some((o) => near(o.x + o.w + joint, p.x));
    return left === right ? null : left ? 'left' : 'right';
  };
}

/**
 * Dořezy na tvárnice. Z jedné vzniknou nejvýš dva díly, každý má jedno původní čelo. Poloha dílů ve
 * stěně se nemění, takže převazba, rohy i ostění zůstávají podle plánu. U děrovaných tvárnic smí
 * díl jen z místa, které zachová svislé dutiny. Zbytek na výšku se znovu nepoužije.
 */
export function shareCuts(
  cuts: readonly CutNeed[],
  length: number,
  { kerfMm = 0, profiled = false }: Pick<MasonrySpec, 'kerfMm' | 'profiled'>,
): CutBlock[] {
  const open: CutBlock[] = [];
  const done: CutBlock[] = [];
  const order = [...cuts].sort((a, b) => b.w - a.w);
  const used = new Set<CutNeed>();
  for (const a of order) {
    if (used.has(a)) continue;
    used.add(a);
    const partner = order.find((b) => {
      if (used.has(b) || a.w + b.w + kerfMm > length + 0.01) return false;
      if ((a.from === null) !== (b.from === null)) return false;
      if (a.from !== null && b.from !== null) {
        const [l, r] = a.from <= b.from ? [a, b] : [b, a];
        return l.from! + l.w + kerfMm <= r.from! + 0.01;
      }
      return !profiled || a.end === null || b.end === null || a.end !== b.end;
    });
    if (partner) used.add(partner);
    const pieces = partner ? [a, partner] : [a];
    (partner ? done : open).push({
      pieces,
      leftMm: Math.max(
        0,
        length - pieces.reduce((s, x) => s + x.w, 0) - (length > a.w ? kerfMm : 0),
      ),
    });
  }
  return [...done, ...open];
}

export interface RowBalance {
  row: number;
  full: number;
  cuts: number;
  /** Objem zdiva v řadě, m³. */
  netM3: number;
  /** Odpad, kdyby byl každý dořez z nové tvárnice, m³. */
  wasteM3: number;
}

const volume = (p: BlockPiece, depth: number) =>
  (p.w * p.h - p.notches.reduce((s, n) => s + n.w * n.h, 0)) * depth * 1e-9;

/** Kusy a odpad po řadách; součet objemu a odpadu dává objem spotřebovaných tvárnic. */
export function rowBalance(plan: Pick<Plan, 'pieces' | 'rows'>, b: Block): RowBalance[] {
  const one = b.length * b.height * b.depth * 1e-9;
  const rows = Array.from({ length: plan.rows }, (_, i) => ({
    row: i + 1,
    full: 0,
    cuts: 0,
    netM3: 0,
    wasteM3: 0,
  }));
  for (const p of plan.pieces) {
    const r = rows[p.row - 1]!;
    const net = volume(p, b.depth);
    if (p.full) r.full += 1;
    else r.cuts += 1;
    r.netM3 += net;
    r.wasteM3 += one - net;
  }
  return rows;
}

/** Pomocný materiál zdiva. Rozměr rozlišuje výrobky téhož druhu. */
export type MasonryAuxItem =
  | 'glue'
  | 'mortar'
  | 'concrete'
  | 'uProfile'
  | 'ringBlock'
  | 'ringInsulation'
  | 'rebar'
  | 'stirrup'
  | 'tie'
  | 'tieScrew'
  | 'insulationAnchor';
export const MASONRY_AUX_UNIT = {
  glue: 'kg',
  mortar: 'kg',
  concrete: 'm³',
  uProfile: 'm',
  ringBlock: 'm',
  ringInsulation: 'm',
  rebar: 'm',
  stirrup: 'ks',
  tie: 'ks',
  tieScrew: 'ks',
  insulationAnchor: 'ks',
} as const satisfies Record<MasonryAuxItem, string>;
export interface AuxNeed {
  item: MasonryAuxItem;
  size: number | null;
  qty: number;
}

/** Pomocný materiál jedné průběžné stěny. Položka bez zadaného údaje se nepočítá. */
export function masonryAux(plan: Plan, m: Masonry, spec: MasonrySpec): AuxNeed[] {
  const out: AuxNeed[] = [];
  const add = (item: MasonryAuxItem, qty: number, size: number | null = null) => {
    if (qty > 0) out.push({ item, size, qty });
  };
  const net = plan.pieces.reduce((s, p) => s + volume(p, m.depth), 0);
  if (spec.glueKgPerM3) add('glue', net * spec.glueKgPerM3);
  if (spec.mortarKgPerM3)
    add(
      'mortar',
      plan.foundation.reduce((s, f) => s + f.w * f.h * m.depth * 1e-9, 0) * spec.mortarKgPerM3,
    );
  const { ring } = plan;
  if (ring) {
    const u = spec.uProfileMm !== undefined;
    const faces = u ? 0 : (spec.ringFaces ?? 0);
    if (u) add('uProfile', ring.w / 1000, spec.uProfileMm);
    if (faces && spec.ringBlockMm) add('ringBlock', (ring.w * faces) / 1000, spec.ringBlockMm);
    const insulation = u ? 0 : (spec.ringInsulationMm ?? 0);
    if (insulation) add('ringInsulation', ring.w / 1000, insulation);
    // Beton jen tehdy, když je znám průřez jádra.
    if (u ? spec.uCoreCm2 : !faces || spec.ringBlockDepthMm) {
      const core = u
        ? spec.uCoreCm2! * 100
        : ring.h * Math.max(0, m.depth - faces * (spec.ringBlockDepthMm ?? 0) - insulation);
      add('concrete', ring.w * core * 1e-9);
    }
    if (spec.ringBars && spec.ringBarMm) {
      const length = ringBarLength(ring.w, spec);
      if (length !== null) add('rebar', length, spec.ringBarMm);
    }
    if (spec.stirrupStepMm && spec.stirrupMm)
      add('stirrup', ringStirrups(ring.w, spec.stirrupStepMm), spec.stirrupMm);
  }
  const butts = [m.leftJoin, m.rightJoin].filter((j) => j === 'butt').length;
  if (spec.tieRows && butts) {
    const ties = butts * Math.floor((plan.rows - 1) / spec.tieRows);
    add('tie', ties);
    if (spec.tieScrews) add('tieScrew', ties * spec.tieScrews);
  }
  return out;
}

export const ringStirrups = (mm: number, stepMm: number) => Math.floor(mm / stepMm + 1e-9) + 1;

/** Každá další tyč prodlouží řadu jen o délku po odečtení přesahu. */
export function ringBarLength(mm: number, s: MasonrySpec) {
  if (!s.ringBars) return null;
  const stock = (s.barStockM ?? 0) * 1000,
    lap = s.barLapMm ?? 0;
  if (stock && lap >= stock) return null;
  const joins = stock ? Math.max(0, Math.ceil((mm - stock) / (stock - lap) - 1e-9)) : 0;
  return (s.ringBars * (mm + joins * lap)) / 1000;
}

/** Hmotnost betonářské oceli, kg/m, z průměru a hustoty 7850 kg/m³. */
export const steelKgPerM = (diameterMm: number) => (Math.PI / 4) * diameterMm ** 2 * 1e-6 * 7850;

export interface MasonryOrder {
  key: string;
  block: Block;
  spec: MasonrySpec;
  full: number;
  cuts: number;
  /** Tvárnice na dořezy: se sdílením, nebo jedna na každý dořez. */
  cutBlocks: number;
  /** Kolik tvárnic by sdílení dořezů ušetřilo; po zapnutí kolik šetří. */
  saved: number;
  /** Rezerva a celkem k objednání, ks. */
  reserve: number;
  total: number;
  pallets: { count: number; lastPcs: number } | null;
  netM3: number;
  wasteM3: number;
  /** Balení pomocného materiálu, které jde ze zadaných údajů určit. */
  packs: {
    item: MasonryAuxItem;
    size: number | null;
    qty: number;
    packs: number | null;
    kg: number | null;
  }[];
  shared: CutBlock[];
}
export interface BlockUse {
  block: Block;
  full: number;
  cuts: CutNeed[];
  netM3: number;
  aux: AuxNeed[];
}

export function masonryOrder(use: BlockUse, spec: MasonrySpec): MasonryOrder {
  const { block } = use;
  const shared = shareCuts(use.cuts, block.length, spec);
  const cutBlocks = spec.shareCuts ? shared.length : use.cuts.length;
  const used = use.full + cutBlocks;
  const reserve = Math.ceil((used * (spec.reservePct ?? 0)) / 100 - 1e-9);
  const total = used + reserve;
  const one = block.length * block.height * block.depth * 1e-9;
  const sums = new Map<string, AuxNeed>();
  for (const a of use.aux) {
    const key = a.item + '|' + a.size;
    const sum = sums.get(key) ?? { ...a, qty: 0 };
    sum.qty += a.qty;
    sums.set(key, sum);
  }
  const packs = [...sums.values()].map((a) => {
    const per = (unit: number | null | undefined) => (unit ? Math.ceil(a.qty / unit - 1e-9) : null);
    const pack = {
      glue: per(spec.glueBagKg),
      mortar: per(spec.mortarBagKg),
      concrete: null,
      uProfile: per(a.size && a.size / 1000),
      ringBlock: per(a.size && a.size / 1000),
      ringInsulation: null,
      rebar: per(spec.barStockM),
      stirrup: null,
      tie: null,
      tieScrew: null,
      insulationAnchor: null,
    }[a.item];
    const kg =
      a.item === 'rebar'
        ? a.qty * steelKgPerM(a.size!)
        : a.item === 'stirrup' && spec.stirrupLengthMm
          ? (a.qty * spec.stirrupLengthMm * steelKgPerM(a.size!)) / 1000
          : null;
    return { ...a, packs: pack, kg };
  });
  return {
    key: blockKey(block),
    block,
    spec,
    full: use.full,
    cuts: use.cuts.length,
    cutBlocks,
    saved: use.cuts.length - shared.length,
    reserve,
    total,
    pallets: spec.palletPcs
      ? {
          count: Math.ceil(total / spec.palletPcs),
          lastPcs: total % spec.palletPcs || (total ? spec.palletPcs : 0),
        }
      : null,
    netM3: use.netM3,
    wasteM3: used * one - use.netM3,
    packs,
    shared,
  };
}
