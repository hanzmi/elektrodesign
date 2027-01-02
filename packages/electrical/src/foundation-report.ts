import type { Project } from '@ed/core';
import {
  blockFill,
  blockLayout,
  foundationMeshes,
  foundationOrders,
  foundationRebar,
  foundationTakeoff,
  pipeBill,
  supplyOf,
} from '@ed/geometry';
import { earthMaterialKey } from '@ed/core';
import { type LineCost, lineCost } from './cost';
import { earthMaterials, earthingCut } from './earthing-cut';
import { earthJointKey, earthingPurchase } from './earthing-purchase';
import {
  type BomLine,
  type BomLineSource,
  barName,
  blockName,
  earthingLines,
  pipePartLines,
  pipePartKey,
  foundationLines,
  sheetName,
} from './project-bom';

/**
 * Co řádku chybí do objednávky: price = cena, mix = označení betonu, volume = objem části betonáže,
 * order = nález v objednávce betonu, estimate = výztuž jen odhadem kg/m, rebar = nález u prutů,
 * weight = hmotnost na metr, meshPlan = síť bez hotové pokládky, laying = nález v kladečském plánu,
 * rolls = vodič bez rozdělení na role a tyče, packs = spotřeba nebo balení u spojů, pipes = nález
 * v nářezu nebo těsnění potrubí.
 */
export type ReportGap =
  | 'price'
  | 'mix'
  | 'volume'
  | 'order'
  | 'estimate'
  | 'rebar'
  | 'weight'
  | 'meshPlan'
  | 'laying'
  | 'rolls'
  | 'packs'
  | 'pipes';
/** Jiný pohled na totéž množství; do ceny nevstupuje. */
export interface ReportFact {
  key:
    | 'order'
    | 'trips'
    | 'pallets'
    | 'stock'
    | 'bars'
    | 'metres'
    | 'laps'
    | 'sheets'
    | 'volume'
    | 'tons'
    | 'rolls'
    | 'shared'
    | 'rest'
    | 'lapM'
    | 'packs';
  values: Record<string, number | string>;
}
export interface ReportRow {
  line: BomLine;
  cost: LineCost;
  gaps: ReportGap[];
  facts: ReportFact[];
}
export interface FoundationReport {
  rows: ReportRow[];
  /** Etapy, které se ve zdrojích vyskytují. */
  stages: number[];
  materialCents: number;
  workCents: number;
  /** Řádky bez ceny; součty platí jen pro ostatní. */
  unpriced: number;
  /** Materiálové řádky, kterým kromě ceny ještě něco chybí. */
  open: number;
}

/** Řádky výkazu základů, uzemnění a potrubí ze sestav. */
export const foundationRows = (p: Project): BomLine[] => [
  ...foundationLines(p),
  ...earthingLines(p),
  ...pipePartLines(p),
];
/** Jediný výkaz základů i uzemnění: čisté množství, nákup podle plánů a co ještě chybí. */
export function foundationReport(p: Project): FoundationReport {
  const rows = foundationRows(p).map((line): ReportRow => {
    const cost = lineCost(p, line);
    const { gaps, facts } = describe(p, line);
    return {
      line,
      cost,
      facts,
      gaps: [...gaps, ...(cost.price === null ? (['price'] as const) : [])],
    };
  });
  const sum = (work: boolean) =>
    rows.reduce((n, x) => n + (x.cost.work === work ? (x.cost.costCents ?? 0) : 0), 0);
  const stages = rows.flatMap((x) => x.line.sources.flatMap((s) => s.part?.stage ?? []));
  return {
    rows,
    stages: [...new Set(stages)].sort((a, b) => a - b),
    materialCents: sum(false),
    workCents: sum(true),
    unpriced: rows.filter((x) => x.cost.price === null).length,
    open: rows.filter((x) => x.gaps.some((g) => g !== 'price')).length,
  };
}

/** Čisté množství ze zdrojů, které projdou výběrem. */
export const netOf = (line: BomLine, keep: (s: BomLineSource) => boolean): number =>
  line.sources.reduce((n, s) => n + (keep(s) ? Math.round(s.qty * 1000) : 0), 0) / 1000;

function describe(p: Project, line: BomLine): Pick<ReportRow, 'gaps' | 'facts'> {
  const gaps: ReportGap[] = [];
  const facts: ReportFact[] = [];
  const { spec } = line;
  const f = p.foundation;
  if (spec.group === 'pipe' && spec.material) {
    const key = earthMaterialKey(spec.material);
    const material = earthMaterials(p).find((x) => earthMaterialKey(x) === key);
    const cut = material && earthingCut(p, material);
    if (!cut || !line.buy || cut.issues.length) gaps.push('rolls');
    if (cut && line.buy) {
      const rolls = new Map<string, { name: string; mm: number; n: number }>();
      for (const b of cut.bins) {
        const id = `${b.item.id}/${b.mm}`;
        const row = rolls.get(id) ?? { name: b.item.name, mm: b.mm, n: 0 };
        row.n++;
        rolls.set(id, row);
      }
      facts.push(...[...rolls.values()].map((values) => ({ key: 'rolls' as const, values })));
      const n = earthingLines(p).filter(
        (x) =>
          x.spec.group === 'pipe' && x.spec.material && earthMaterialKey(x.spec.material) === key,
      ).length;
      if (n > 1) facts.push({ key: 'shared', values: { n } });
      const rest = cut.totals.restMm + cut.totals.wasteMm;
      if (rest > 0.5) facts.push({ key: 'rest', values: { m: rest / 1000 } });
    }
    const lap = cut ? cut.pieces.reduce((n, x) => n + x.lapMm, 0) : 0;
    if (lap) facts.push({ key: 'lapM', values: { m: lap / 1000 } });
  }
  if (spec.group === 'earthJoint') {
    const rows = earthingPurchase(p).lines.filter(
      (x) => earthJointKey(x.kind, x.name, x.code, x.unit) === line.key,
    );
    if (rows.some((x) => x.qty === null || x.tooLong)) gaps.push('packs');
    for (const { packs, unit } of rows)
      if (packs)
        facts.push({
          key: 'packs',
          values: { n: packs.count, size: packs.size, rest: packs.rest, unit },
        });
  }
  if (spec.group === 'pipePart') {
    const own = new Set(line.sources.map((s) => s.id));
    const { issues, cuts, rows } = pipeBill(p);
    if (issues.some((x) => own.has(x.partId))) gaps.push('pipes');
    const packs = rows.find((x) => pipePartKey(x.product.id) === line.key)?.packs;
    if (packs)
      facts.push({
        key: 'packs',
        values: {
          n: packs.count,
          size: packs.size,
          rest: packs.count * packs.size - line.qty,
          unit: 'ks',
        },
      });
    const rest = cuts
      .filter((x) => x.source === 'new' && pipePartKey(x.product.id) === line.key)
      .reduce((s, x) => s + Math.max(0, x.leftMm ?? 0), 0);
    if (rest > 0.5) facts.push({ key: 'rest', values: { m: rest / 1000 } });
  }
  if (spec.group !== 'foundation' || !f) return { gaps, facts };
  const { name } = spec;
  if (spec.kind === 'concrete') {
    if (!name) gaps.push('mix');
    const { parts, orders } = foundationOrders(p);
    if (parts.some((x) => x.concrete === name && x.volumeM3 === null)) gaps.push('volume');
    const own = orders.filter((x) => x.parts.some((v) => v.concrete === name));
    if (own.some((x) => x.issues.length)) gaps.push('order');
    for (const x of own) {
      facts.push({
        key: 'order',
        values: {
          name: x.order.name,
          net: x.baseM3,
          pct: x.order.reservePct,
          needed: x.neededM3,
          m3: x.orderM3,
        },
      });
      if (x.trips) facts.push({ key: 'trips', values: { n: x.trips.count } });
    }
  }
  if (spec.kind === 'blocks') {
    const { missing, issues } = blockLayout(p);
    const own = blockFill(p).purchase.filter(
      (x) =>
        blockName(
          f.blockTypes.find((v) => v.id === x.typeId)!,
          x,
        ) === name,
    );
    const types = new Set(own.map((x) => x.typeId));
    const walls = new Set(f.blockWalls.filter((x) => types.has(x.typeId)).map((x) => x.id));
    if (missing.some((x) => types.has(x.typeId)) || issues.some((x) => walls.has(x.wallId)))
      gaps.push('laying');
    for (const x of own) {
      if (x.bought > x.buy)
        facts.push({ key: 'stock', values: { n: x.bought - x.buy, unit: 'ks' } });
      if (x.loose)
        facts.push({
          key: 'pallets',
          values: { pallets: x.loose.pallets, pieces: x.loose.pieces },
        });
    }
  }
  if (spec.kind === 'rebar') {
    if (!name) gaps.push('estimate');
    const { items, issues, cuts } = foundationRebar(p);
    const own = items.filter((x) => barName(x.type) === name);
    const ids = new Set(own.map((x) => x.group.id));
    if (issues.some((x) => ids.has(x.groupId))) gaps.push('rebar');
    if (own.some((x) => x.kg === null)) gaps.push('weight');
    if (own.length)
      facts.push({ key: 'metres', values: { m: own.reduce((n, x) => n + x.metres, 0) } });
    const laps = own.reduce((n, x) => n + x.laps, 0);
    if (laps) facts.push({ key: 'laps', values: { n: laps } });
    for (const x of cuts) {
      if (barName(x.type) !== name) continue;
      facts.push({ key: 'bars', values: { n: x.plan.units, mm: x.stockMm } });
      const used = x.plan.bins.filter((b) => b.stock === 'offcut').length;
      if (used) facts.push({ key: 'stock', values: { n: used, unit: 'ks' } });
    }
  }
  if (spec.kind === 'mesh') gaps.push('meshPlan');
  if (spec.kind === 'sheet')
    for (const { sheet, check, done } of foundationMeshes(p)) {
      if (!done || sheetName(sheet!) !== name) continue;
      facts.push({
        key: 'sheets',
        values: { m2: check!.sheetM2, lap: check!.lapM2, waste: check!.wasteM2 },
      });
      if (check!.stock) facts.push({ key: 'stock', values: { n: check!.stock, unit: 'ks' } });
    }
  if (spec.kind === 'layer')
    foundationTakeoff(p).layers.forEach((l, i) => {
      if (l.name !== name || l.thicknessMm !== spec.thickness) return;
      facts.push({ key: 'volume', values: { m3: l.volumeM3 } });
      const supply = f.layers[i]?.supply;
      const x = supply && supplyOf(l.volumeM3, supply);
      if (x && x.orderT !== null) facts.push({ key: 'tons', values: { t: x.orderT } });
      if (x?.trips) facts.push({ key: 'trips', values: { n: x.trips.count } });
    });
  return { gaps, facts };
}
