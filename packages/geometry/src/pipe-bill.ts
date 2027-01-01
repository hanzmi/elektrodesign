import { type Id, type PipeProduct, type Project, isPipeStick } from '@ed/core';
import { type PlacedPipe, pipeAssemblies } from './pipes';

/** Zbytek před posledním řezem, včetně případného nedostatku materiálu. */
export const pipeLeftAfterCut = (rest: number, kerfMm: number) =>
  rest < 0.05 ? rest : Math.max(0, rest - kerfMm);

export const pipeRestWaste = (mm: number, min: number | null) =>
  mm > 0.05 && min !== null && mm < min;

/** Všechny sestavy sdílejí zásobu včetně kusů přidělených ručně. */
export function pipeStockBalance(p: Project) {
  const used = new Map<Id, number>();
  for (const run of p.pipework?.runs ?? [])
    for (const { from } of run.parts) {
      if (from?.kind === 'stock') used.set(from.id, (used.get(from.id) ?? 0) + 1);
    }
  return (p.pipework?.stock ?? []).map((s) => {
    const assigned = used.get(s.id) ?? 0;
    const available = Math.max(0, s.count - assigned);
    const belowMinimum = pipeRestWaste(s.lengthMm, p.pipework!.cut.minRestMm);
    return { ...s, assigned, available, belowMinimum };
  });
}

export interface PipeCutUse {
  partId: Id;
  mark: string;
  lengthMm: number;
  /** main = kus s hrdlem, offcut = kus bez hrdla ze stejné trubky. */
  kind: 'main' | 'offcut';
}
/** Jedna původní trubka nebo zbytek ze skladu a co se z ní uřízne. */
export interface PipeCutBar {
  key: string;
  /** new = koupená trubka, stock = zbytek na skladě. */
  source: 'new' | 'stock';
  /** Trubka v sestavě, případně záznam na skladě. */
  id: Id;
  product: PipeProduct;
  lengthMm: number | null;
  uses: PipeCutUse[];
  cuts: number;
  kerfMm: number;
  /** Co zbude; null = délka výrobku není známá. */
  leftMm: number | null;
  /** Zbytek kratší než mez je odpad. */
  waste: boolean;
}
export type PipeBillIssue =
  /** Z trubky se bere víc, než má. */
  | 'over'
  /** Kus bez hrdla nemá určeno, z čeho se uřízne. */
  | 'noSource'
  /** Kus je kratší než zadané minimum. */
  | 'shortPiece'
  /** Délku kusu kvůli neznámé hloubce hrdla nejde nařezat přesně. */
  | 'inexact'
  /** U výrobku není uvedeno, jestli má těsnění. */
  | 'seal'
  /** Zbytek ze skladu je použitý víckrát, než kolik je kusů. */
  | 'stockCount';
export interface PipeBillRow {
  orderedCount: number;
  surplusCount: number;
  product: PipeProduct;
  /** Kusy k nákupu; zbytky ze skladu a kusy z vlastních řezů se nekupují. */
  count: number;
  parts: { partId: Id; runId: Id; mark: string }[];
  packs: { count: number; size: number } | null;
}
export interface PipeBill {
  rows: PipeBillRow[];
  /** Těsnění kupovaná zvlášť podle profilu spoje. */
  seals: { profileId: Id; name: string; count: number; parts: { partId: Id; mark: string }[] }[];
  cuts: PipeCutBar[];
  issues: { code: PipeBillIssue; partId: Id; mark: string }[];
  /**
   * Ventilátory, které se s potrubím nekupují: mode = způsob ochrany ventilátor nemá, device =
   * kupuje se jako prvek v Elektru.
   */
  skipped: { partId: Id; mark: string; why: 'mode' | 'device' }[];
  lengths: {
    /** Délka osy mezi čely spojů pro hydrauliku a skutečná délka namontovaných trubek, mm. */
    axisMm: number;
    fittedMm: number;
    boughtMm: number;
  };
}

/** Nákup, řezy a zbytky ze skutečně položených dílů. Bez runId za všechny sestavy. */
export function pipeBill(p: Project, runId?: Id): PipeBill {
  const work = p.pipework;
  const out: PipeBill = {
    ...{ rows: [], seals: [], cuts: [], issues: [], skipped: [] },
    lengths: { axisMm: 0, fittedMm: 0, boughtMm: 0 },
  };
  if (!work) return out;
  const assemblies = pipeAssemblies(p);
  const everything = assemblies.flatMap((a) => a.parts.map((x) => ({ x, run: a.run })));
  const chosen = everything.filter((v) => !runId || v.run.id === runId);
  const rows = new Map<Id, Pick<PipeBillRow, 'product' | 'count' | 'parts'>>();
  const seals = new Map<Id, PipeBill['seals'][number]>();
  const report = (code: PipeBillIssue, x: PlacedPipe) =>
    out.issues.push({ code, partId: x.part.id, mark: x.mark });
  const { kerfMm, minPieceMm, minRestMm } = work.cut;
  const inexact = new Set(
    assemblies.flatMap((a) =>
      a.issues.flatMap((i) => (i.partId && ['depth', 'dims'].includes(i.code) ? [i.partId] : [])),
    ),
  );
  const bar = (
    source: PipeCutBar['source'],
    id: Id,
    product: PipeProduct,
    lengthMm: number | null,
    uses: PipeCutUse[],
    key: string = id,
  ): PipeCutBar => {
    const taken = uses.reduce((s, u) => s + u.lengthMm, 0);
    const rest = lengthMm === null ? null : lengthMm - taken - (uses.length - 1) * kerfMm;
    // poslední řez odpadá, když kus vyjde přesně do konce
    const cuts = rest !== null && rest < 0.05 ? uses.length - 1 : uses.length;
    const leftMm = rest === null ? null : pipeLeftAfterCut(rest, kerfMm);
    const waste = leftMm !== null && pipeRestWaste(leftMm, minRestMm);
    return { ...{ key, source, id, product, lengthMm, uses, cuts, kerfMm }, leftMm, waste };
  };
  const pieces = everything.filter((v) => v.x.part.plainMm !== null);
  const asUse = ({ x }: (typeof everything)[number]): PipeCutUse => ({
    ...{ partId: x.part.id, mark: x.mark, lengthMm: x.part.plainMm!, kind: 'offcut' },
  });
  for (const { x, run } of chosen) {
    const { part, product } = x;
    const stick = isPipeStick(product.family);
    out.lengths.axisMm += x.gainMm;
    if (stick) out.lengths.fittedMm += x.lengthMm ?? 0;
    if (stick && minPieceMm !== null && x.lengthMm !== null && x.lengthMm < minPieceMm - 0.05)
      report('shortPiece', x);
    if ((part.trimMm || part.plainMm !== null) && inexact.has(part.id)) report('inexact', x);
    if (product.family === 'fan' && p.radon) {
      const { mode, fan } = p.radon;
      const why =
        mode && mode !== 'active' ? 'mode' : fan.boughtInElectro && fan.deviceId ? 'device' : null;
      if (why) {
        out.skipped.push({ partId: part.id, mark: x.mark, why });
        continue;
      }
    }
    if (part.plainMm !== null && part.from) continue;
    if (part.plainMm !== null) report('noSource', x);
    const row = rows.get(product.id) ?? { product, count: 0, parts: [] };
    row.count += 1;
    row.parts.push({ partId: part.id, runId: run.id, mark: x.mark });
    rows.set(product.id, row);
    if (!stick) continue;

    const own = pieces.filter((v) => v.x.part.from?.id === part.id);
    if (!part.trimMm && part.plainMm === null && !own.length) continue;
    const length = product.dims.lengthMm;
    // u stavební délky se celková délka nezná, počítá se jen s odříznutou částí
    const main: PipeCutUse = {
      ...{ partId: part.id, mark: x.mark, kind: 'main' },
      lengthMm: part.plainMm ?? (length === null ? 0 : length - part.trimMm),
    };
    const cut = bar('new', part.id, product, length, [main, ...own.map(asUse)]);
    if (cut.leftMm !== null && cut.leftMm < -0.05) report('over', x);
    out.cuts.push(cut);
  }
  for (const s of work.stock) {
    const product = work.products.find((v) => v.id === s.productId)!;
    const uses = pieces.filter((v) => v.x.part.from?.kind === 'stock' && v.x.part.from.id === s.id);
    uses.forEach((v, i) => {
      if (runId && v.run.id !== runId) return;
      const cut = bar('stock', s.id, product, s.lengthMm, [asUse(v)], `${s.id}/${i}`);
      if (cut.leftMm !== null && cut.leftMm < -0.05) report('over', v.x);
      if (i >= s.count) report('stockCount', v.x);
      out.cuts.push(cut);
    });
  }
  // těsnění patří k hrdlu; dodané s výrobkem se znovu nekupuje
  for (const { x } of chosen) {
    if (x.part.plainMm !== null) continue;
    const sockets = x.ends.filter((e) => e.spec.joint === 'socket');
    if (!sockets.length) continue;
    if (x.product.seal === null) report('seal', x);
    if (x.product.seal !== 'separate') continue;
    for (const e of sockets) {
      const row = seals.get(e.spec.profileId) ?? {
        ...{ profileId: e.spec.profileId, name: e.profile?.name ?? '', count: 0, parts: [] },
      };
      row.count += 1;
      row.parts.push({ partId: x.part.id, mark: x.mark });
      seals.set(e.spec.profileId, row);
    }
  }
  out.rows = [...rows.values()].map((r) => {
    const size = r.product.packSize;
    const packs = size ? { size, count: Math.ceil(r.count / size) } : null;
    const orderedCount = packs ? packs.size * packs.count : r.count;
    if (isPipeStick(r.product.family))
      out.lengths.boughtMm += orderedCount * (r.product.dims.lengthMm ?? 0);
    return { ...r, packs, orderedCount, surplusCount: orderedCount - r.count };
  });
  out.seals = [...seals.values()];
  return out;
}
