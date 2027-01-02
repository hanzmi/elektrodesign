import { isPipe } from '@ed/core';
import { isEarthingUnit } from '@ed/services';
import { catalogItemSchema, extraProducts } from '@ed/catalog';
import type { ControlTarget, Id, PanelDevice, Project } from '@ed/core';
import { type BomTrade, deviceTrade } from './project-bom';
import type { ItemOf } from './led';
import { isLowVoltageCable } from './routing/route';

/**
 * Které profese se týká rozdíl dvou stavů projektu. Podle toho se omezují návrhy zvenku: posuzuje
 * se výsledek, takže nezáleží na tom, kterým příkazem nebo nástrojem změna vznikla.
 */
export const TRADES = [
  'construction',
  'electrical',
  'lighting',
  'knx',
  'lowVoltage',
  'services',
] as const satisfies readonly BomTrade[];

export interface TradeChange {
  /** Klíč v projektu, např. `devices` nebo `voltageV`. */
  entity: string;
  /** ID entity nebo kód výrobku; u nastavení projektu null. */
  id: string | null;
  /** Všechny dotčené profese. Prázdné = společné nastavení, které nepatří žádné z nich. */
  trades: BomTrade[];
}

type Maps = {
  // jen mapy s volným klíčem, ne objekt nastavení s volitelnými položkami
  [K in keyof Project]-?: Id extends keyof NonNullable<Project[K]>
    ? NonNullable<Project[K]> extends Record<Id, { readonly id: Id }>
      ? K
      : never
    : never;
}[keyof Project];
type Entity<K extends Maps> = NonNullable<Project[K]>[Id];
/** Profese entity ve stavu `p`; null = zaniká jen spolu s prvkem, kterému patří. */
type Classify<K extends Maps> = (e: Entity<K>, p: Project) => Trades;
type Trades = readonly (BomTrade | undefined)[] | null;

/** Nastavení projektu. `null` = společné, `false` = neposuzuje se (má vlastní souhlas nebo ID). */
const SETTINGS: Record<Exclude<keyof Project, Maps | 'catalogItems'>, BomTrade | null | false> = {
  id: false,
  schemaVersion: false,
  // deník a faktury mají samostatný souhlas
  diary: false,
  site: false,
  georef: false,
  inspections: false,
  siteCosts: false,
  siteStages: false,
  tenders: false,
  contracts: false,
  contacts: false,
  defects: false,
  care: false,
  meters: false,
  invoices: false,
  name: null,
  materialPricesCzk: null,
  priceInfo: null,
  costSettings: null,
  costItems: null,
  procurement: null,
  costStatuses: null,
  placementDefaults: null,
  importProfiles: null,
  floorOrder: 'construction',
  rulesProfile: 'electrical',
  rulesOverrides: 'electrical',
  network: 'electrical',
  voltageV: 'electrical',
  mainBreakerA: 'electrical',
  installMode: 'electrical',
  cableReserves: 'electrical',
  autoRoute: 'electrical',
  routingWeights: 'electrical',
  cableSizing: 'electrical',
  loads: 'electrical',
  protection: 'electrical',
  protectionDefaults: 'electrical',
  ledMaxDropPct: 'lighting',
  stripSpecs: 'lighting',
  masonrySpecs: 'construction',
  groupAddressScheme: 'knx',
  knxScheme: 'knx',
  lowVoltage: 'lowVoltage',
  serviceSettings: 'services',
  heat: 'services',
  foundation: 'construction',
  roofs: 'construction',
  constructions: 'construction',
  stairs: 'construction',
  ifcModel: 'construction',
  visual: 'construction',
  buildPlan: 'construction',
  plot: 'construction',
  drawings: 'construction',
  energy: 'electrical',
  earthing: 'electrical',
  earthwork: 'electrical',
  pipework: 'services',
  radon: 'services',
};

export function changedTrades(before: Project, after: Project, itemOf: ItemOf): TradeChange[] {
  const device = (p: Project, id: Id | null | undefined) => {
    const d = id ? p.devices[id] : undefined;
    return d && deviceTrade(itemOf(d.catalogCode));
  };
  const panelDevice = (pd: PanelDevice | undefined) =>
    pd && (pd.kind.startsWith('knx') ? 'knx' : 'electrical');
  const target = (p: Project, t: ControlTarget) =>
    t.kind === 'device'
      ? device(p, t.deviceId)
      : t.kind === 'function'
        ? ('knx' as const)
        : panelDevice(p.panelDevices[t.panelDeviceId]);
  const route = (p: Project, id: Id): Trades => {
    const discipline = p.routes[id]?.discipline;
    if (discipline && isPipe(discipline))
      return [discipline === 'earthing' ? 'electrical' : 'services'];
    return discipline === 'lowVoltage'
      ? ['lowVoltage']
      : discipline === 'electrical'
        ? ['electrical']
        : ['electrical', 'lowVoltage'];
  };
  const building = () => ['construction'] as const;
  const electrical = () => ['electrical'] as const;
  const lowVoltage = () => ['lowVoltage'] as const;
  const knx = () => ['knx'] as const;
  // Smazání prvku bere s sebou jeho připojení a kabely, posuzuje se jen prvek.
  const gone = (id: Id) => !after.devices[id];
  const lost = (t: ControlTarget) => t.kind === 'device' && gone(t.deviceId);

  const classify: { [K in Maps]: Classify<K> } = {
    floors: building,
    walls: building,
    wallNodes: building,
    openings: building,
    rooms: building,
    equipment: building,
    protectionZones: electrical,
    circuitLabels: electrical,
    panels: electrical,
    circuits: electrical,
    panelDevices: (pd) => [panelDevice(pd)],
    devices: (d, p) => [device(p, d.id)],
    assemblies: (a, p) => a.members.map((id) => device(p, id)),
    connections: (c, p) =>
      gone(c.deviceId)
        ? null
        : [
            device(p, c.deviceId),
            c.to.kind === 'device'
              ? device(p, c.to.deviceId)
              : panelDevice(p.panelDevices[c.to.panelDeviceId]),
          ],
    controlLinks: (l, p) =>
      gone(l.controllerId) || lost(l.target)
        ? null
        : [device(p, l.controllerId), target(p, l.target)],
    cables: (c) =>
      gone(c.deviceId)
        ? null
        : c.kind === 'bus'
          ? ['knx']
          : isLowVoltageCable(c.kind)
            ? ['lowVoltage']
            : ['electrical'],
    passages: building,
    units: (u) => [isEarthingUnit(u.kind) ? 'electrical' : 'services'],
    routes: (r, p) => route(p, r.id),
    routeEdges: (e, p) => route(p, e.routeId),
    routeNodes: (n, p) => {
      const edges = Object.values(p.routeEdges).filter((e) => e.a === n.id || e.b === n.id);
      return edges.length
        ? edges.flatMap((e) => route(p, e.routeId) ?? [])
        : ['electrical', 'lowVoltage'];
    },
    busLines: knx,
    busMembers: (m) => (m.member.kind === 'device' && gone(m.member.deviceId) ? null : ['knx']),
    groupAddresses: (g) => (lost(g.target) ? null : ['knx']),
    racks: lowVoltage,
    rackDevices: lowVoltage,
    portLinks: lowVoltage,
    rackLinks: lowVoltage,
    vlans: lowVoltage,
    netAddresses: lowVoltage,
    alarmUnits: lowVoltage,
    alarmPartitions: lowVoltage,
    alarmZones: lowVoltage,
    alarmLinks: lowVoltage,
    knxFunctions: knx,
    photometries: () => ['lighting'],
    // nabídka obvykle míchá profese, proto je společná
    offers: () => [],
  };

  const out: TradeChange[] = [];
  const push = (entity: string, id: string | null, trades: Iterable<BomTrade | undefined>) => {
    const found = new Set(trades);
    // neznámý druh se posuzuje jako silnoproud, stejně jako ve výkazu
    if (found.delete(undefined)) found.add('electrical');
    out.push({ entity, id, trades: TRADES.filter((t) => found.has(t)) });
  };
  const compare = <K extends Maps>(key: K) => {
    const a = before[key] as Record<Id, Entity<K>>;
    const b = after[key] as Record<Id, Entity<K>>;
    if (a === b) return;
    const get = classify[key];
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)]) as Set<Id>) {
      if (a[id] === b[id]) continue;
      const sides = [a[id] ? get(a[id], before) : [], b[id] ? get(b[id], after) : []];
      if (sides.includes(null)) continue;
      push(
        key,
        id,
        sides.flatMap((s) => s!),
      );
    }
  };
  for (const key of Object.keys(classify) as Maps[]) compare(key);

  for (const key of Object.keys(SETTINGS) as (keyof typeof SETTINGS)[]) {
    const trade = SETTINGS[key];
    if (trade !== false && before[key] !== after[key]) push(key, null, trade ? [trade] : []);
  }
  if (before.catalogItems !== after.catalogItems) {
    const old = new Map(before.catalogItems.map((v) => [v.code, v]));
    const now = new Map(after.catalogItems.map((v) => [v.code, v]));
    for (const code of new Set([...old.keys(), ...now.keys()])) {
      const versions = [old.get(code), now.get(code)];
      if (versions[0] === versions[1]) continue;
      push(
        'catalogItems',
        code,
        versions.flatMap((v) => (v ? [productTrade(v)] : [])),
      );
    }
  }
  return out;
}

function productTrade(raw: Project['catalogItems'][number]): BomTrade {
  const [extra] = extraProducts({ catalogItems: [raw] });
  switch (extra?.catalog) {
    case 'block':
      return 'construction';
    case 'cable':
    case 'rack':
      return 'lowVoltage';
    case 'din':
      return extra.kind.startsWith('knx') ? 'knx' : 'electrical';
    case 'series':
    case 'accessory':
      return 'electrical';
    default:
      return deviceTrade(catalogItemSchema.safeParse(raw).data ?? null);
  }
}
