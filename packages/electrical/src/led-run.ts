import {
  type Id,
  type Project,
  type StripSpec,
  CommandError,
  connectionOfDevice,
  defineCommand,
} from '@ed/core';
import { dirOf, resolveDevice } from '@ed/geometry';
import { z } from 'zod';
import { childrenIndex } from './connections';
import { type CutPlan, cutStock } from './cut-stock';
import { type ItemOf, ledPreviewGroups, ledWattsPerM } from './led';

/**
 * LED pásek po délce: úbytek na měděné dráze, jas, nejvyšší délka a nákup. Údaje výrobce
 * (délka napájená z jednoho konce, odpor dráhy, úbytek diod) zadává uživatel, chybějící se
 * neodhadují.
 */

const positive = z.number().positive().max(100000).optional();
export const stripSpecSchema = z.strictObject({
  maxRunM: positive,
  rollM: positive,
  cutMm: positive,
  loopOhmPerM: positive,
  forwardV: positive,
  reserveMm: z.number().min(0).max(5000).optional(),
  offcutsMm: z.array(z.number().positive().max(100000)).max(200).optional(),
});

/** Údaje výrobce k typu pásku; null je smaže. */
export const setStripSpec = defineCommand<{ code: string; spec: StripSpec | null }>(
  'project.setStripSpec',
  (d, { code, spec }) => {
    const parsed = spec === null ? null : stripSpecSchema.safeParse(spec);
    if (!code || parsed?.success === false) throw new CommandError('Neplatné údaje pásku.');
    const all = { ...d.stripSpecs };
    delete all[code];
    if (spec) all[code] = structuredClone(spec);
    d.stripSpecs = all;
  },
  z.strictObject({ code: z.string().min(1), spec: stripSpecSchema.nullable() }),
);

const isStrip = (p: Project, itemOf: ItemOf, id: Id) =>
  itemOf(p.devices[id]?.catalogCode ?? '')?.led?.role === 'strip';

export type RunGap = 'length' | 'power' | 'maxRun' | 'track' | 'forward';
export interface StripRun {
  voltageV: number;
  /** Nejdelší vzdálenost po pásku od nejbližšího napájení, m; null = chybí délka. */
  reachM: number | null;
  maxRunM: number | null;
  length: 'ok' | 'over' | 'unknown';
  /** Vyhovělo by délce napájení z obou konců? null = netýká se nebo nejde posoudit. */
  bothHelps: boolean | null;
  /** Největší úbytek na dráze pásku proti začátku, %; null = chybí odpor nebo příkon. */
  dropPct: number | null;
  /** Průběh po délce tohoto pásku od začátku: poloha, napětí a jas proti plnému napětí. */
  profile: { m: number; v: number; brightnessPct: number | null }[];
  /** Nejnižší jas na tomto pásku, %; null = chybí úbytek diod. */
  minBrightnessPct: number | null;
  gaps: RunGap[];
}

/** Dílků na pásek. Při stálém proudu je výsledek v uzlech přesný. */
const CELLS = 40;

/**
 * Pásek a pásky zapojené za ním tvoří jednu dráhu: proud dalších pásků teče předchozími. Napájecí
 * místa (začátek řetězu, u `feed: both` i konec pásku) mají jmenovité napětí, úbytek na kabelu
 * počítá `ledSizing` zvlášť. Bez úbytku diod se počítá stálý odběr, jas pak zůstane neznámý.
 */
export function stripRun(p: Project, itemOf: ItemOf, id: Id): StripRun | null {
  const item = itemOf(p.devices[id]?.catalogCode ?? '');
  const voltageV = item?.led?.voltageV;
  if (item?.led?.role !== 'strip' || !voltageV || voltageV > 60) return null;
  const specOf = (x: Id): StripSpec => p.stripSpecs?.[p.devices[x]!.catalogCode] ?? {};
  const lengthOf = (x: Id) => p.devices[x]?.led?.lengthM ?? null;
  const both = (x: Id) => p.devices[x]?.led?.feed === 'both';
  const index = childrenIndex(p);
  const next = (x: Id) => (index.get(x) ?? []).filter((c) => isStrip(p, itemOf, c));

  // začátek řetězu
  let head = id;
  for (const seen = new Set<Id>([id]); ;) {
    const to = connectionOfDevice(p, head)?.to;
    if (to?.kind !== 'device' || seen.has(to.deviceId) || !isStrip(p, itemOf, to.deviceId)) break;
    head = to.deviceId;
    seen.add(head);
  }
  // pořadí shora dolů s rodičem každého pásku
  const order: { id: Id; parent: number }[] = [{ id: head, parent: -1 }];
  const seen = new Set<Id>([head]);
  for (let i = 0; i < order.length; i++)
    for (const c of next(order[i]!.id))
      if (!seen.has(c)) {
        seen.add(c);
        order.push({ id: c, parent: i });
      }
  const own = order.findIndex((o) => o.id === id);

  // dosah od napájení: začátek pásku je tak daleko jako konec předchozího
  const starts: (number | null)[] = [];
  const ends: (number | null)[] = [];
  let reachM: number | null = null;
  for (const [i, o] of order.entries()) {
    const l = lengthOf(o.id);
    const start = o.parent < 0 ? 0 : ends[o.parent]!;
    starts[i] = start;
    ends[i] = both(o.id) ? 0 : start === null || l === null ? null : start + l;
    if (i === own && start !== null && l !== null)
      reachM = both(o.id) ? (start + l) / 2 : start + l;
  }
  const spec = specOf(id);
  const maxRunM = spec.maxRunM ?? null;
  const length =
    reachM === null || maxRunM === null ? 'unknown' : reachM <= maxRunM + 1e-9 ? 'ok' : 'over';
  const l = lengthOf(id);
  const bothHelps =
    length === 'over' && !both(id) ? (starts[own]! + l!) / 2 <= maxRunM! + 1e-9 : null;

  const gaps: RunGap[] = [];
  if (order.some((o) => lengthOf(o.id) === null)) gaps.push('length');
  if (order.some((o) => !ledWattsPerM(p, itemOf, o.id))) gaps.push('power');
  if (maxRunM === null) gaps.push('maxRun');
  if (order.some((o) => !specOf(o.id).loopOhmPerM)) gaps.push('track');
  const forward = order.every((o) => {
    const v = specOf(o.id).forwardV;
    return v !== undefined && v < voltageV;
  });
  if (!forward) gaps.push('forward');
  const base = { voltageV, reachM, maxRunM, length, bothHelps, gaps } as const;
  if (gaps.some((g) => g === 'length' || g === 'power' || g === 'track'))
    return { ...base, dropPct: null, profile: [], minBrightnessPct: null };

  // uzly stromu; uzel i má rodiče parent[i] < i, takže stačí jeden průchod nahoru a jeden dolů
  const parent: number[] = [-1];
  const g: number[] = [0];
  const fixed: boolean[] = [true];
  const amps: number[] = [0];
  const stiff: number[] = [0];
  const offset: number[] = [0];
  const last: number[] = [];
  const nodes: number[][] = [];
  order.forEach((o, i) => {
    const s = specOf(o.id);
    const h = lengthOf(o.id)! / CELLS;
    const cell = (ledWattsPerM(p, itemOf, o.id)! / voltageV) * h;
    const from = o.parent < 0 ? 0 : last[o.parent]!;
    const list = [from];
    const load = (n: number, a: number) => {
      if (!forward) amps[n]! += a;
      else {
        // odpor předřadníku: proud klesá úměrně napětí nad úbytkem diod
        const k = a / (voltageV - s.forwardV!);
        stiff[n]! += k;
        offset[n]! += k * s.forwardV!;
      }
    };
    load(from, cell / 2);
    for (let k = 1; k <= CELLS; k++) {
      parent.push(list.at(-1)!);
      g.push(1 / (s.loopOhmPerM! * h));
      fixed.push(k === CELLS && both(o.id));
      amps.push(0);
      stiff.push(0);
      offset.push(0);
      const n = parent.length - 1;
      load(n, k === CELLS ? cell / 2 : cell);
      list.push(n);
    }
    last[i] = list.at(-1)!;
    nodes[i] = list;
  });
  const D = stiff.slice();
  const B = amps.map((a, i) => offset[i]! - a);
  for (let i = parent.length - 1; i > 0; i--) {
    const q = parent[i]!;
    if (fixed[i]) {
      D[q]! += g[i]!;
      B[q]! += g[i]! * voltageV;
      continue;
    }
    D[i]! += g[i]!;
    D[q]! += g[i]! - g[i]! ** 2 / D[i]!;
    B[q]! += (g[i]! * B[i]!) / D[i]!;
  }
  const V: number[] = [voltageV];
  for (let i = 1; i < parent.length; i++)
    V[i] = fixed[i] ? voltageV : (B[i]! + g[i]! * V[parent[i]!]!) / D[i]!;
  const step = l! / CELLS;
  const vf = spec.forwardV;
  const profile = nodes[own]!.map((n, k) => {
    const v = Math.max(0, V[n]!);
    return {
      m: k * step,
      v,
      brightnessPct: forward ? Math.max(0, (v - vf!) / (voltageV - vf!)) * 100 : null,
    };
  });
  return {
    ...base,
    dropPct: ((voltageV - Math.min(...profile.map((x) => x.v))) / voltageV) * 100,
    profile,
    minBrightnessPct: forward ? Math.min(...profile.map((x) => x.brightnessPct!)) : null,
  };
}

/** Konce pásku ve výkresu; null = nemá polohu nebo délku. */
export function stripEnds(p: Project, id: Id) {
  const d = p.devices[id];
  const lengthM = d?.led?.lengthM;
  const at = d && lengthM ? resolveDevice(p, d) : null;
  if (!at || !lengthM) return null;
  const { x, y, rotationDeg } = at.pose;
  const u = dirOf(rotationDeg);
  return {
    z: at.heightMm,
    ends: [
      { x, y },
      { x: x + u.x * lengthM * 1000, y: y + u.y * lengthM * 1000 },
    ] as const,
  };
}

/** Konce blíž než tolik mm na sebe navazují. */
const TOUCH_MM = 20;

export interface StripParts {
  deviceId: Id;
  /** Délka profilu a difuzoru, m; 0 = bez nich. */
  profileM: number;
  diffuserM: number;
  /** Koncovky a spojky profilu; navazující úseky stejného světla koncovku mezi sebou nemají. */
  caps: number;
  joints: number;
  /** Konektory pásku: přívody a napojení úseků. */
  connectors: number;
}

/** Profily, difuzory, koncovky, spojky a konektory po páscích. */
export function stripParts(p: Project, itemOf: ItemOf): StripParts[] {
  const ids = Object.keys(p.devices).filter((id) => isStrip(p, itemOf, id as Id)) as Id[];
  const { groups } = ledPreviewGroups(p, itemOf, ids);
  const index = childrenIndex(p);
  const placed = ids.flatMap((id) => {
    const e = stripEnds(p, id);
    return e
      ? e.ends.map((at, end) => ({ id, end, at, z: e.z, floorId: p.devices[id]!.floorId }))
      : [];
  });
  const wired = (a: Id, b: Id) =>
    (index.get(a) ?? []).includes(b) || (index.get(b) ?? []).includes(a);
  type End = (typeof placed)[number];
  const touching = (e: End, need: (o: End) => boolean) =>
    placed.filter(
      (o) =>
        o.id !== e.id &&
        o.floorId === e.floorId &&
        o.z === e.z &&
        (groups.get(o.id) === groups.get(e.id) || wired(o.id, e.id)) &&
        Math.hypot(o.at.x - e.at.x, o.at.y - e.at.y) <= TOUCH_MM &&
        need(o),
    );
  const before = (a: End, b: End) => (a.id === b.id ? a.end < b.end : a.id < b.id);
  return ids.map((deviceId) => {
    const led = p.devices[deviceId]!.led;
    const lengthM = led?.lengthM ?? 0;
    const profile = led?.profile;
    let caps = 0;
    let joints = 0;
    if (profile && lengthM)
      for (const e of placed.filter((x) => x.id === deviceId)) {
        const near = touching(e, (o) => !!p.devices[o.id]!.led?.profile);
        if (!near.length) caps += 1;
        // spojku nese vždy jen druhý z dvojice, aby se nepočítala dvakrát
        else if (near.some((o) => before(o, e))) joints += 1;
      }
    const to = connectionOfDevice(p, deviceId)?.to;
    const feeds = (to ? 1 : 0) + (led?.feed === 'both' ? 1 : 0);
    return {
      deviceId,
      profileM: profile ? lengthM : 0,
      diffuserM: profile?.diffuser ? lengthM : 0,
      caps,
      joints: joints + (profile && lengthM ? Math.ceil(lengthM / profile.stickM - 1e-9) - 1 : 0),
      connectors: led?.connectors ? feeds : 0,
    };
  });
}

export interface StripPurchase {
  code: string;
  spec: StripSpec;
  /** Délka po zkrácení na dělení pásku, m, a rezerva, m. */
  installedM: number;
  reserveM: number;
  /** Kolik mm z navržené délky nepůjde kvůli dělení osadit. */
  unlitMm: number;
  /** Pásky bez délky, v plánu chybí. */
  missing: number;
  /** null = není zadaná délka role. */
  plan: CutPlan<Id> | null;
  /** Kolik rolí by stačilo, kdyby se úseky směly nastavovat ze zbytků. */
  splicedRolls: number | null;
}

/** Nákup a dělení pásků po typech. */
export function stripPurchase(p: Project, itemOf: ItemOf): StripPurchase[] {
  const byCode = new Map<string, Id[]>();
  for (const d of Object.values(p.devices))
    if (isStrip(p, itemOf, d.id))
      byCode.set(d.catalogCode, [...(byCode.get(d.catalogCode) ?? []), d.id]);
  return [...byCode].map(([code, ids]) => {
    const spec = p.stripSpecs?.[code] ?? {};
    const cut = spec.cutMm ?? 1;
    const reserve = Math.ceil((spec.reserveMm ?? 0) / cut - 1e-9) * cut;
    const known = ids.flatMap((id) => {
      const mm = Math.round((p.devices[id]!.led?.lengthM ?? 0) * 1000);
      return mm ? [{ id, mm, fit: Math.floor(mm / cut + 1e-9) * cut }] : [];
    });
    const pieces = known.map((x) => ({ id: x.id, mm: x.fit + reserve }));
    const roll = spec.rollM ? Math.floor((spec.rollM * 1000) / cut + 1e-9) * cut : 0;
    const total = pieces.reduce((s, x) => s + x.mm, 0);
    const spare = (spec.offcutsMm ?? []).reduce((s, v) => s + Math.floor(v / cut + 1e-9) * cut, 0);
    return {
      code,
      spec,
      installedM: known.reduce((s, x) => s + x.fit, 0) / 1000,
      reserveM: (reserve * known.length) / 1000,
      unlitMm: known.reduce((s, x) => s + x.mm - x.fit, 0),
      missing: ids.length - known.length,
      plan: roll ? cutStock(pieces, roll, spec.offcutsMm) : null,
      splicedRolls: roll ? Math.max(0, Math.ceil((total - spare) / roll - 1e-9)) : null,
    };
  });
}

/** Dělení tyčí profilu po délkách tyče; difuzor se dělí stejně. */
export function profilePurchase(p: Project, itemOf: ItemOf) {
  const byStick = new Map<number, { id: Id; mm: number }[]>();
  for (const d of Object.values(p.devices)) {
    const { profile, lengthM } = d.led ?? {};
    if (!profile || !lengthM || !isStrip(p, itemOf, d.id)) continue;
    const list = byStick.get(profile.stickM) ?? [];
    byStick.set(profile.stickM, list);
    list.push({ id: d.id, mm: Math.round(lengthM * 1000) });
  }
  return [...byStick]
    .sort(([a], [b]) => a - b)
    .map(([stickM, pieces]) => ({ stickM, plan: cutStock(pieces, stickM * 1000) }));
}

/** Souhrn všech pásků pro čtení mimo výkres. */
export function stripReport(p: Project, itemOf: ItemOf) {
  const plain = ({ splices, ...plan }: CutPlan<Id>) => ({ ...plan, splices: [...splices] });
  const parts = new Map(stripParts(p, itemOf).map((x) => [x.deviceId, x]));
  return {
    strips: Object.values(p.devices).flatMap((d) => {
      const run = stripRun(p, itemOf, d.id);
      return run ? [{ id: d.id, label: d.label, ...run, parts: parts.get(d.id) }] : [];
    }),
    rolls: stripPurchase(p, itemOf).map((x) => ({ ...x, plan: x.plan && plain(x.plan) })),
    profiles: profilePurchase(p, itemOf).map((x) => ({ ...x, plan: plain(x.plan) })),
  };
}
