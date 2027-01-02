import {
  PROCUREMENT_STEPS,
  costStatuses,
  isCompany,
  type Id,
  type Invoice,
  type ProcurementState,
  type Project,
} from '@ed/core';
import { linePrice, type BomLine, type LinePrice } from './project-bom';

/**
 * Rozpočet nad společným výkazem. Částky jsou v haléřích. V režimu firmy jsou bez DPH, pokud
 * název neříká jinak. Při svépomoci jsou s DPH a prodej se rovná nákupu, přirážky se nepoužijí.
 * `null` znamená neznámou hodnotu; do součtů se nepočítá a je vyjmenovaná zvlášť.
 */

const milli = (n: number) => Math.round(n * 1000);
/** Zaokrouhlí nahoru na násobek; odchylka plovoucí čárky nesmí přidat celé balení. */
const ceilTo = (n: number, step: number) => Math.ceil(n / step - 1e-6) * step;

export interface LineCost extends LinePrice {
  key: string;
  work: boolean;
  /** Množství podle výkresu. */
  qty: number;
  wastePct: number | null;
  packQty: number | null;
  /** Co určilo nákup: plán nebo objednávka, vlastní či skupinový prořez; null = nic. */
  buyFrom: 'plan' | 'order' | 'own' | 'group' | null;
  /** Množství k nákupu: podle plánu nebo s prořezem, kusy celé, zaokrouhlené na balení. */
  buyQty: number;
  costCents: number | null;
  /** Prodejní cena za jednotku a zda je zadaná ručně. */
  sale: number | null;
  ownSale: boolean;
  saleCents: number | null;
}

export function lineCost(
  p: Pick<Project, 'materialPricesCzk' | 'priceInfo' | 'costSettings' | 'costItems' | 'offers'>,
  row: BomLine,
): LineCost {
  const work = row.spec.group === 'work';
  const settings = p.costSettings;
  const item = p.costItems?.[row.key];
  const bought = linePrice(p, row);
  const { buy } = row;
  // plán i vlastní hodnota nahrazují skupinový prořez; objednávka má rezervu už v sobě
  const loose = buy ? Math.max(0, row.qty - buy.net) : row.qty;
  const whole = loose < 0.0005;
  const own = buy?.basis === 'order' && whole ? undefined : item?.wastePct;
  const group = buy && whole ? undefined : settings?.wastePct?.[row.key.split(':', 1)[0]!];
  const wastePct = work ? null : (own ?? group ?? null);
  const packQty = work ? null : (item?.packQty ?? bought.offerPack ?? null);
  const pct = 1 + (wastePct ?? 0) / 100;
  const planned = buy ? buy.qty * (buy.basis === 'plan' ? 1 + (own ?? 0) / 100 : 1) : 0;
  let amount = ceilTo(milli(planned + loose * pct), 1);
  if (row.unit === 'ks') amount = ceilTo(amount, 1000);
  if (packQty) amount = ceilTo(amount, Math.max(1, milli(packQty)));
  const markup = work ? settings?.workMarkupPct : settings?.materialMarkupPct;
  const priceCents = bought.price === null ? null : Math.round(bought.price * 100);
  const company = isCompany(p);
  const sale = !company
    ? bought.price
    : (item?.salePriceCzk ??
      (priceCents === null || markup === undefined
        ? null
        : Math.round(priceCents * (1 + markup / 100)) / 100));
  // role a tyče z nářezu mají celkovou cenu přesně, ne přes zaokrouhlenou cenu za metr
  const exact =
    bought.source === 'plan' && amount === milli(buy!.qty) ? Math.round(buy!.czk! * 100) : null;
  const total = (cents: number | null) =>
    cents === null ? null : Math.round((amount * cents) / 1000);
  return {
    ...bought,
    key: row.key,
    work,
    qty: row.qty,
    wastePct,
    packQty,
    buyFrom: buy?.basis ?? (wastePct === null ? null : own === undefined ? 'group' : 'own'),
    buyQty: amount / 1000,
    costCents: exact ?? total(priceCents),
    sale,
    ownSale: company && item?.salePriceCzk !== undefined,
    saleCents: total(sale === null ? null : Math.round(sale * 100)),
  };
}

export interface CostPart {
  costCents: number;
  saleCents: number;
  /** Zisk z řádků, u kterých je známá nákupní i prodejní cena. */
  marginCents: number;
  /** Marže v % z prodejní ceny; null = není z čeho počítat. */
  marginPct: number | null;
  reserveCents: number;
  /** Prodej včetně rezervy, bez DPH. */
  netCents: number;
  /** null = sazba DPH není zadaná. */
  vatCents: number | null;
  grossCents: number | null;
}

export interface ProjectCost {
  rows: LineCost[];
  material: CostPart;
  work: CostPart;
  total: CostPart;
  /** Klíče bez nákupní ceny, bez prodejní ceny a s neúplným množstvím. */
  unpriced: string[];
  unsold: string[];
  incomplete: string[];
}

/** Marže, rezerva a DPH pro celou stavbu. Balení se zaokrouhluje jednou za stavbu, ne po místnostech. */
export function projectCost(p: Project, lines: readonly BomLine[]): ProjectCost {
  const rows = lines.map((l) => lineCost(p, l));
  const s = p.costSettings ?? {};
  const margin = (list: LineCost[]) => {
    const known = list.filter((r) => r.costCents !== null && r.saleCents !== null);
    const sale = known.reduce((n, r) => n + r.saleCents!, 0);
    const cents = sale - known.reduce((n, r) => n + r.costCents!, 0);
    return { marginCents: cents, marginPct: sale ? (cents / sale) * 100 : null };
  };
  const part = (work: boolean): CostPart => {
    const list = rows.filter((r) => r.work === work);
    const saleCents = list.reduce((n, r) => n + (r.saleCents ?? 0), 0);
    const reserveCents = Math.round((saleCents * (s.reservePct ?? 0)) / 100);
    const netCents = saleCents + reserveCents;
    const vat = !isCompany(p) ? 0 : work ? s.workVatPct : s.materialVatPct;
    // bez částky sazba nechybí
    const vatCents = vat === undefined ? (netCents ? null : 0) : Math.round((netCents * vat) / 100);
    return {
      costCents: list.reduce((n, r) => n + (r.costCents ?? 0), 0),
      saleCents,
      ...margin(list),
      reserveCents,
      netCents,
      vatCents,
      grossCents: vatCents === null ? null : netCents + vatCents,
    };
  };
  const material = part(false),
    work = part(true);
  const both = (get: (v: CostPart) => number) => get(material) + get(work);
  const vatCents =
    material.vatCents === null || work.vatCents === null ? null : material.vatCents + work.vatCents;
  const netCents = both((v) => v.netCents);
  return {
    rows,
    material,
    work,
    total: {
      costCents: both((v) => v.costCents),
      saleCents: both((v) => v.saleCents),
      ...margin(rows),
      reserveCents: both((v) => v.reserveCents),
      netCents,
      vatCents,
      grossCents: vatCents === null ? null : netCents + vatCents,
    },
    unpriced: rows.flatMap((r) => (r.price === null ? [r.key] : [])),
    unsold: rows.flatMap((r) => (r.sale === null ? [r.key] : [])),
    incomplete: lines.flatMap((l) => (l.missing ? [l.key] : [])),
  };
}

// -------------------------------------------------------------------- nabídky

export interface OfferCell {
  priceCzk: number;
  /** Cena množství k nákupu podle balení této nabídky. */
  cents: number;
  best: boolean;
  /** Změna jednotkové ceny proti předchozí verzi téže nabídky v Kč; null = není s čím porovnat. */
  changeCzk: number | null;
}

/** Porovnání nabídek nad stejným množstvím z výkazu. Chybějící položka nabídky je `null`, ne nula. */
export function compareOffers(p: Project, lines: readonly BomLine[], offerIds?: readonly Id[]) {
  if (!isCompany(p)) throw Error('Nabídky jsou jen v režimu firmy.');
  const offers = (offerIds ?? (Object.keys(p.offers) as Id[]))
    .map((id) => {
      const offer = p.offers[id];
      if (!offer) throw Error('Neznámá nabídka ' + id);
      return offer;
    })
    .sort(
      (a, b) =>
        a.supplier.localeCompare(b.supplier, 'cs') ||
        a.number.localeCompare(b.number, 'cs') ||
        a.version - b.version,
    );
  const norm = (s: string) => s.toLowerCase();
  const prices = new Map(offers.map((o) => [o.id, new Map(o.items.map((i) => [i.key, i]))]));
  const previous = new Map(
    offers.map((o) => {
      const older = Object.values(p.offers)
        .filter(
          (v) =>
            norm(v.supplier) === norm(o.supplier) &&
            norm(v.number) === norm(o.number) &&
            v.version < o.version,
        )
        .sort((a, b) => b.version - a.version)[0];
      return [o.id, new Map(older?.items.map((i) => [i.key, i.priceCzk]))];
    }),
  );
  const rows = lines.flatMap((line) => {
    const cells = offers.map((o): OfferCell | null => {
      const item = prices.get(o.id)!.get(line.key);
      if (!item) return null;
      const { costCents } = lineCost(
        {
          ...p,
          materialPricesCzk: {},
          costItems: { [line.key]: { ...p.costItems?.[line.key], offerId: o.id } },
        },
        line,
      );
      const before = previous.get(o.id)!.get(line.key);
      return {
        priceCzk: item.priceCzk,
        cents: costCents!,
        best: false,
        changeCzk: before === undefined ? null : Math.round((item.priceCzk - before) * 100) / 100,
      };
    });
    const known = cells.filter((c) => c !== null);
    if (!known.length) return [];
    const best = Math.min(...known.map((c) => c.cents));
    if (known.length > 1) for (const c of known) c.best = c.cents === best;
    return [{ key: line.key, line, current: lineCost(p, line), cells }];
  });
  const common = rows.filter((r) => r.cells.every(Boolean));
  const keys = new Set(lines.map((l) => l.key));
  const materials = lines.filter((l) => l.spec.group !== 'work');
  return {
    offers: offers.map((o, i) => ({
      offer: o,
      totalCents: rows.reduce((n, r) => n + (r.cells[i]?.cents ?? 0), 0),
      /** Součet jen za položky, které mají všechny porovnávané nabídky. */
      commonCents: common.reduce((n, r) => n + r.cells[i]!.cents, 0),
      /** Materiál z výkazu, který nabídka neoceňuje. */
      missing: materials.flatMap((l) => (prices.get(o.id)!.has(l.key) ? [] : [l.key])),
      /** Položky nabídky, které už ve výkazu nejsou. */
      extra: o.items.flatMap((v) => (keys.has(v.key) ? [] : [v.key])),
    })),
    common: common.length,
    rows,
  };
}

// -------------------------------------------------------------------- plnění a faktury

/** Částky faktury k porovnání s plánem: svépomoc s DPH, firma bez DPH. DPH se rozpustí poměrně, i když má doklad více sazeb. */
export function invoiceNet(p: Pick<Project, 'costSettings'>, i: Invoice) {
  const net = (isCompany(p) ? i.net : undefined) ?? i.amount;
  const allocations = (i.allocations ?? []).map((a) => ({
    ...a,
    cents: net === i.amount ? a.cents : Math.round((a.cents * net) / i.amount),
  }));
  return { net, allocations, rest: net - allocations.reduce((n, a) => n + a.cents, 0) };
}

export interface ActualRow {
  key: string;
  /** null = položka už ve výkazu není, ale má plnění nebo fakturu. */
  line: BomLine | null;
  name: string | null;
  /** Množství k nákupu připadající na výběr. */
  planQty: number;
  planCents: number | null;
  ordered: number;
  delivered: number;
  installed: number;
  billedCents: number;
  /** Podíl faktur za položku bez určené místnosti, rozdělený podle plánovaného množství. */
  sharedCents: number;
  /** Plán minus faktury; null = plán bez ceny nebo s neúplným množstvím. */
  leftCents: number | null;
  /** Štítek společný všem místům výběru; null = žádný, nebo se liší (`mixedStatus`). */
  statusId: string | null;
  mixedStatus: boolean;
  /** Místnosti výběru, ve kterých položka je. */
  places: { roomId: string; planQty: number; qty: number }[];
}

/**
 * Plán proti skutečnosti pro místnost, společné položky (`none`), nebo celou stavbu (null).
 * Bez `invoices` se faktury nečtou, aby je výstup bez zvláštního souhlasu neprozradil.
 */
export function actualCosts(
  p: Project,
  lines: readonly BomLine[],
  roomId: string | null,
  invoices: readonly Invoice[] = [],
) {
  const byKey = new Map(lines.map((l) => [l.key, l]));
  const allocations = invoices.flatMap((i) => invoiceNet(p, i).allocations);
  const names = new Map(allocations.map((a) => [a.key, a.name]));
  const keys = new Set([
    ...byKey.keys(),
    ...Object.keys(p.procurement ?? {}),
    ...allocations.map((a) => a.key),
  ]);
  const rows = [...keys].flatMap((key): ActualRow[] => {
    const line = byKey.get(key) ?? null;
    const total = line ? milli(line.qty) : 0;
    const own =
      line?.sources
        .filter((s) => roomId === null || (s.roomId ?? 'none') === roomId)
        .reduce((n, s) => n + milli(s.qty), 0) ?? 0;
    const missing = !!line?.sources.some(
      (s) => s.missing && (roomId === null || (s.roomId ?? 'none') === roomId),
    );
    const part = total ? own / total : 0;
    const cost = line && lineCost(p, line);
    const done = Object.entries(p.procurement?.[key] ?? {}).flatMap(([room, v]) =>
      roomId === null || room === roomId ? [v] : [],
    );
    const sum = (get: (v: (typeof done)[number]) => number) =>
      done.reduce((n, v) => n + milli(get(v)), 0) / 1000;
    const billed = allocations.filter((a) => a.key === key);
    const cents = (list: typeof billed) => list.reduce((n, a) => n + a.cents, 0);
    const billedCents = cents(billed.filter((a) => roomId === null || a.roomId === roomId));
    const sharedCents =
      roomId === null ? 0 : Math.round(cents(billed.filter((a) => !a.roomId)) * part);
    const planCents =
      !cost || cost.costCents === null || missing ? null : Math.round(cost.costCents * part);
    const inPlace = new Map<string, number>();
    for (const s of line?.sources ?? []) {
      const place = s.roomId ?? 'none';
      if (roomId === null || place === roomId)
        inPlace.set(place, (inPlace.get(place) ?? 0) + milli(s.qty));
    }
    // místnost bez položky, ale s plněním, má také svůj štítek
    for (const place of Object.keys(p.procurement?.[key] ?? {}))
      if ((roomId === null || place === roomId) && !inPlace.has(place)) inPlace.set(place, 0);
    const statuses = new Set(
      [...inPlace.keys()].map((place) => p.procurement?.[key]?.[place]?.statusId ?? null),
    );
    if (!own && !missing && !done.length && !billedCents) return [];
    return [
      {
        key,
        line,
        name: line ? null : (names.get(key) ?? null),
        planQty: cost ? Math.round(cost.buyQty * part * 1000) / 1000 : 0,
        planCents,
        ordered: sum((v) => v.ordered),
        delivered: sum((v) => v.delivered),
        installed: sum((v) => v.installed),
        billedCents,
        sharedCents,
        leftCents: planCents === null ? null : planCents - billedCents - sharedCents,
        statusId: statuses.size === 1 ? [...statuses][0]! : null,
        mixedStatus: statuses.size > 1,
        places: [...inPlace].map(([place, qty]) => ({
          roomId: place,
          planQty: cost && total ? Math.round((cost.buyQty * qty * 1000) / total) / 1000 : 0,
          qty: qty / 1000,
        })),
      },
    ];
  });
  const sum = (get: (r: ActualRow) => number | null) => rows.reduce((n, r) => n + (get(r) ?? 0), 0);
  return {
    rows,
    planCents: sum((r) => r.planCents),
    billedCents: sum((r) => r.billedCents),
    sharedCents: sum((r) => r.sharedCents),
    /** Fakturováno bez přiřazení k položce; do místností se nerozděluje. */
    unassignedCents: invoices.reduce((n, i) => n + invoiceNet(p, i).rest, 0),
    unpriced: rows.filter((r) => r.line && r.planCents === null).length,
  };
}

/**
 * Změny pro nastavení štítku ve všech místech řádku. Štítek s krokem doplní množství do plánu včetně
 * předchozích kroků. Pozdější kroky vynuluje, jen když byly splněné celé; částečné množství zadané
 * ručně zůstane. Zrušení štítku a štítek bez kroku množství nemění.
 */
export function statusChanges(p: Project, row: ActualRow, statusId: string | null) {
  const status = statusId === null ? null : costStatuses(p).find((s) => s.id === statusId);
  if (status === undefined) throw Error('Neznámý štítek ' + statusId);
  const reached = status?.step ? PROCUREMENT_STEPS.indexOf(status.step) : -1;
  return row.places.map((place) => {
    const old = p.procurement?.[row.key]?.[place.roomId];
    const next: Partial<ProcurementState> = {};
    if (reached >= 0)
      PROCUREMENT_STEPS.forEach((step, i) => {
        // montuje se množství z výkresu, prořez a zbytek balení ne
        const full = step === 'installed' ? place.qty : place.planQty;
        const now = old?.[step] ?? 0;
        if (i <= reached) next[step] = Math.max(now, full);
        else if (now && now >= full) next[step] = 0;
      });
    return { key: row.key, roomId: place.roomId, ...next, statusId };
  });
}
