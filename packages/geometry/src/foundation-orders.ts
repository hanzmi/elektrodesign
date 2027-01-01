import type { FoundationOrder, FoundationSupply, Id, Project } from '@ed/core';
import { blockFill } from './block-fill';
import { foundationTakeoff } from './foundation';

const roundUp = (v: number, step: number | null) => (step ? Math.ceil(v / step - 1e-9) * step : v);
/** Plné jízdy a zbytek; kapacita musí být známá. */
const trips = (total: number, capacity: number) => {
  const count = Math.max(0, Math.ceil(total / capacity - 1e-9));
  return { count, full: capacity, last: count ? total - (count - 1) * capacity : 0 };
};

export interface SupplyResult {
  /** Sypaný objem; null = z přímé spotřeby v tunách ho nejde určit. */
  looseM3: number | null;
  tons: number | null;
  /** S rezervou a zaokrouhlením dodavatele. */
  orderM3: number | null;
  orderT: number | null;
  /** Jízdy podle toho, co se naplní dřív; množství v t a m³ na plnou a poslední jízdu. */
  trips: { count: number; fullT: number; fullM3: number; lastT: number; lastM3: number } | null;
  /** Co chybí, aby šly určit tuny nebo jízdy. */
  missing: ('value' | 'density' | 'truck')[];
}
/** Dovoz zhutněné vrstvy podle údajů dodavatele. Čistá výměra se tím nemění. */
export function supplyOf(compactedM3: number, s: FoundationSupply): SupplyResult {
  if (s.value === null)
    return {
      looseM3: null,
      tons: null,
      orderM3: null,
      orderT: null,
      trips: null,
      missing: ['value'],
    };
  const factor = {
    factor: s.value,
    settlement: 1 / (1 - s.value / 100),
    surcharge: 1 + s.value / 100,
    direct: null,
  }[s.basis];
  const net = factor === null ? null : compactedM3 * factor;
  const density = s.densityTm3;
  const tons = net === null ? compactedM3 * s.value : density && net * density;
  const reserve = 1 + s.reservePct / 100;
  // zaokrouhlení v tunách nebo sypaných m³ a rezerva se uplatní jen tady
  const byVolume = s.stepM3 && net !== null ? roundUp(net * reserve, s.stepM3) : null;
  const orderT =
    byVolume !== null
      ? density && byVolume * density
      : tons === null
        ? null
        : roundUp(tons * reserve, s.stepT);
  const orderM3 =
    byVolume ??
    (orderT !== null && density ? orderT / density : net === null ? null : net * reserve);
  const missing: SupplyResult['missing'] = [
    ...(density ? [] : ['density' as const]),
    ...(s.truckM3 && s.truckT ? [] : ['truck' as const]),
  ];
  let run: SupplyResult['trips'] = null;
  if (orderT !== null && density && s.truckM3 && s.truckT) {
    const x = trips(orderT, Math.min(s.truckT, s.truckM3 * density));
    run = {
      count: x.count,
      fullT: x.full,
      fullM3: x.full / density,
      lastT: x.last,
      lastM3: x.last / density,
    };
  }
  return { looseM3: net, tons, orderM3, orderT, trips: run, missing };
}

/** Část betonáže: pas v jedné etapě, výplň tvarovek, ztracené bednění nad pasem, nebo deska. */
export interface PourPart {
  key: string;
  kind: 'strip' | 'fill' | 'blocks' | 'slab';
  stripId: Id | null;
  name: string;
  stage: number | null;
  concrete: string;
  /** null = objem zatím nejde určit. */
  volumeM3: number | null;
}
export interface OrderResult {
  order: FoundationOrder;
  parts: PourPart[];
  /** Části, které už v základech nejsou. */
  lost: string[];
  baseM3: number;
  reserveM3: number;
  /** Základ s rezervou a navýšením před zaokrouhlením. */
  neededM3: number;
  /** Vypočtené množství po zaokrouhlení. */
  roundedM3: number;
  /** Co se objedná: ruční oprava, jinak vypočtené. */
  orderM3: number;
  trips: { count: number; full: number; last: number } | null;
  /** mixed = různé směsi, unknown = část bez objemu, noMix = směs není zadaná, lost = zmizelá část. */
  issues: ('mixed' | 'unknown' | 'noMix' | 'lost')[];
}

/** Betonáže a jejich objednávky; `free` jsou části, které v žádné objednávce nejsou. */
export function foundationOrders(p: Project): {
  parts: PourPart[];
  free: PourPart[];
  orders: OrderResult[];
} {
  const f = p.foundation;
  const t = foundationTakeoff(p);
  const parts: PourPart[] = t.strips.flatMap(({ strip, runs, concreteM3 }): PourPart[] => {
    const { id: stripId, name, concrete } = strip;
    if (strip.blocks)
      return runs.length
        ? [
            {
              key: `strip:${stripId}:`,
              kind: 'fill',
              stripId,
              name,
              stage: strip.stage,
              concrete,
              volumeM3: concreteM3,
            },
          ]
        : [];
    return [...new Set(runs.map((r) => r.stage))].map((stage) => ({
      key: `strip:${stripId}:${stage ?? ''}`,
      kind: 'strip',
      stripId,
      name,
      stage,
      concrete,
      volumeM3: runs.filter((r) => r.stage === stage).reduce((s, r) => s + r.volumeM3, 0),
    }));
  });
  if (f?.blockWalls.length)
    for (const x of blockFill(p).pours)
      parts.push({
        key: `blocks:${x.key}`,
        kind: 'blocks',
        stripId: null,
        name: '',
        stage: x.stage ?? null,
        concrete: x.concrete ?? '',
        volumeM3: x.missing ? null : x.litres / 1000,
      });
  if (t.slab && f?.slab)
    parts.push({
      key: 'slab',
      kind: 'slab',
      stripId: null,
      name: '',
      stage: null,
      concrete: f.slab.concrete,
      volumeM3: t.slab.concreteM3,
    });
  const byKey = new Map(parts.map((x) => [x.key, x]));
  const used = new Set<string>();
  const orders = (f?.orders ?? []).map((order): OrderResult => {
    const own = order.parts.flatMap((k) => byKey.get(k) ?? []);
    for (const x of own) used.add(x.key);
    const lost = order.parts.filter((k) => !byKey.has(k));
    const baseM3 = own.reduce((s, x) => s + (x.volumeM3 ?? 0), 0);
    const reserveM3 = (baseM3 * order.reservePct) / 100;
    const neededM3 = baseM3 + reserveM3 + order.extraM3;
    const roundedM3 = roundUp(neededM3, order.stepM3);
    const orderM3 = order.overrideM3 ?? roundedM3;
    return {
      order,
      parts: own,
      lost,
      baseM3,
      reserveM3,
      neededM3,
      roundedM3,
      orderM3,
      trips: order.truckM3 ? trips(orderM3, order.truckM3) : null,
      issues: [
        ...(new Set(own.map((x) => x.concrete)).size > 1 ? ['mixed' as const] : []),
        ...(own.some((x) => x.volumeM3 === null) ? ['unknown' as const] : []),
        ...(own.some((x) => !x.concrete) ? ['noMix' as const] : []),
        ...(lost.length ? ['lost' as const] : []),
      ],
    };
  });
  return { parts, free: parts.filter((x) => !used.has(x.key)), orders };
}
