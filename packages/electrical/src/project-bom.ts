import {
  dinProduct,
  extraProducts,
  panelAccessories,
  type Catalog,
  type CatalogCategory,
  type CatalogItem,
  type PanelAccessoryKind,
} from '@ed/catalog';
import {
  type EarthLeadItemKind,
  type BarType,
  FINISH_SLOTS,
  earthMaterialKey,
  ROOF_EDGES,
  isCompany,
  type FinishSlot,
  type Id,
  type FormBlockType,
  type MeshSheet,
  type PipeFamily,
  type PriceInfo,
  type Project,
  type RackDeviceKind,
  type RackLinkMedium,
  type PipeUse,
  surfaceConstruction,
} from '@ed/core';
import {
  MASONRY_AUX_UNIT,
  type FinishIssue,
  finishQuantities,
  type LaidBlock,
  blockFill,
  blockRebarKg,
  foundationRebar,
  blockLayout,
  foundationMeshes,
  foundationOrders,
  foundationTakeoff,
  supplyOf,
  pipeBill,
  type PipePrices,
  pvLayout,
  plotReport,
  equipmentRoomId,
  distance,
  roofTakeoff,
  stairTakeoff,
  masonryQuantities,
  resolveDevice,
  type MasonryIssue,
  type MasonryMaterial,
} from '@ed/geometry';
import { disciplineOf, rackLinkReport, rackModels } from '@ed/lowvoltage';
import {
  type ServiceQuantity,
  earthingQuantities,
  floorPipe,
  serviceQuantities,
} from '@ed/services';
import {
  billOfMaterials,
  projectCatalogItems,
  type BomFrameRow,
  type BomPanelDeviceRow,
  type BomSource,
} from './bom';
import { earthMaterials, earthingCut } from './earthing-cut';
import { earthLeadItems } from './earthing-leads';
import { earthJointKey, earthingPurchase } from './earthing-purchase';
import { stripParts } from './led-run';
import { deviceInfos } from './proposal';
import { isLowVoltageCable } from './routing/route';
import type { CableTable } from './routing/table';

export type BomTrade =
  'electrical' | 'knx' | 'lighting' | 'lowVoltage' | 'services' | 'construction';

/** Montážní díly LED pásku. */
export type LedPart = 'profile' | 'diffuser' | 'cap' | 'joint' | 'connector';

/** Druh dokončovacího materiálu. Omítka i malba se pro stěny a strop kupuje společně. */
export const FINISH_KINDS = [
  'floor',
  'skirting',
  'base',
  'tile',
  'paint',
  'facade',
  'furniture',
  'outdoor',
] as const;
export type FinishKind = (typeof FINISH_KINDS)[number];
export const FINISH_KIND_OF: Record<FinishSlot | 'facade', FinishKind> = {
  facade: 'facade',
  floor: 'floor',
  skirting: 'skirting',
  wallBase: 'base',
  tile: 'tile',
  wallPaint: 'paint',
  ceilingBase: 'base',
  ceilingPaint: 'paint',
};

/** Co řádek výkazu popisuje. Název skládá uživatelské rozhraní. */
export type BomSpec =
  | { group: 'device'; code: string; item: CatalogItem | null }
  | ({ group: 'frame' } & Omit<BomFrameRow, 'count'>)
  | { group: 'box'; boxType: string | null }
  | ({ group: 'panel'; modelName: string | null; orderCode: string | null } & Omit<
      BomPanelDeviceRow,
      'labels' | 'count'
    >)
  | {
      group: 'accessory';
      code: string;
      /** null = výrobek v katalogu není. */
      kind: PanelAccessoryKind | null;
      name: string | null;
      orderCode: string | null;
      packQty: number | null;
    }
  | { group: 'sleeve' }
  | { group: 'ledPart'; part: LedPart; stickM: number | null }
  | { group: 'cable'; cableType: string | null }
  | {
      group: 'rack';
      kind: RackDeviceKind;
      modelCode: string | null;
      heightU: number;
      ports: number;
      poe: boolean;
    }
  | ({ group: 'pipe' | 'fitting' | 'unit' } & Omit<ServiceQuantity, 'key' | 'qty' | 'sources'>)
  | { group: 'patchCord' }
  | {
      group: 'rackLink';
      medium: RackLinkMedium;
      speedMbps: number | null;
      lengthM: number | null;
    }
  | { group: 'drive'; capacityTb: number | null }
  | { group: 'transceiver'; medium: RackLinkMedium; connector: string }
  | (Extract<MasonryMaterial, { group: 'masonry' }> & { cuts: number })
  | Exclude<MasonryMaterial, { group: 'masonry' }>
  | { group: 'finish'; kind: FinishKind; name: string }
  | { group: 'drywall'; thickness: number }
  /** Základy; tloušťku mají jen vrstvy pod deskou. */
  | { group: 'foundation'; kind: FoundationKind; name: string; thickness?: number }
  /** Střecha; `size` je tloušťka vrstvy, průřez dřeva nebo rozměr okna v mm. */
  | { group: 'roof'; kind: RoofPart; name: string; size: number[] }
  | { group: 'stairs'; kind: StairPart; name: string }
  /** Skutečné trubky a tvarovky ze sestav potrubí, těsnění kupovaná zvlášť. */
  | { group: 'pipePart'; family: PipeFamily | 'seal'; name: string; code: string; maker: string }
  /** Svorky a protikorozní ochrana spojů uzemnění, díly vývodů. */
  | {
      group: 'earthJoint';
      kind: 'clamp' | 'protection' | EarthLeadItemKind;
      name: string;
      code: string;
    }
  /** Fotovoltaické panely rozložené na střeše. */
  | { group: 'pv'; name: string; wp: number }
  | {
      group: 'work';
      job:
        | 'vertical'
        | 'horizontal'
        | 'mount'
        | 'hole'
        | 'sdkHole'
        | 'installBox'
        | 'penetration'
        | 'finish'
        | 'drywall'
        | FoundationJob
        | RoofJob
        | StairPart;
      category?: CatalogCategory;
      slot?: FinishSlot | 'facade';
    };

/** Materiál a práce základů v pořadí, v jakém se staví. */
export const FOUNDATION_KINDS = ['layer', 'blocks', 'concrete', 'rebar', 'mesh', 'sheet'] as const;
export type FoundationKind = (typeof FOUNDATION_KINDS)[number];
export const FOUNDATION_JOBS = ['excavation', 'formwork', 'blockwork', 'concreting'] as const;
export type FoundationJob = (typeof FOUNDATION_JOBS)[number];

export const ROOF_PARTS = ['rafter', 'timber', 'layer', 'window', ...ROOF_EDGES] as const;
export type RoofPart = (typeof ROOF_PARTS)[number];
export const ROOF_JOBS = ['carpentry', 'roofing'] as const;
export type RoofJob = (typeof ROOF_JOBS)[number];

export const STAIR_PARTS = ['concrete', 'tread', 'riser', 'railing'] as const;
export type StairPart = (typeof STAIR_PARTS)[number];

/** Část základů, ke které zdroj patří; vede na správnou úroveň pracovní plochy. */
export interface FoundationPart {
  kind:
    'strip' | 'blocks' | 'rebar' | 'slab' | 'mesh' | 'layer' | 'excavation' | 'earthing' | 'pipe';
  /** Pas, úsek bednění, položka výztuže, vrstva sítě, díl potrubí; ostatní části ID nemají. */
  id: Id | null;
  stage: number | null;
  /** Jeden úsek pasu; u uzemnění je `id` uzel spoje nebo vývod. */
  runId?: Id;
  /** U potrubí bez ID účel, který se má otevřít. */
  use?: PipeUse;
}

/** Podíl jedné entity na řádku. Součet přes všechny zdroje dává množství řádku. */
export interface BomLineSource {
  id: Id;
  /** Místo ve výkresu, kde lze zdroj ukázat. */
  at: { kind: 'device' | 'floor' | 'wall' | 'opening' | 'routeEdge' | 'unit' | 'room'; id: Id };
  /** Stěna, ve které je otvor s překladem. */
  wallId?: Id;
  /** null = společná položka (stěna mezi místnostmi) nebo prvek mimo místnost. */
  roomId: Id | null;
  qty: number;
  missing: number;
  cuts?: number;
  label?: string;
  part?: FoundationPart;
}

export interface BomLine {
  /** Stálý klíč řádku: drží vlastní cenu projektu a přiřazení faktur. */
  key: string;
  trade: BomTrade;
  unit: 'ks' | 'm' | 'm²' | 'm³' | 'kg';
  qty: number;
  /** Zdroje bez určené délky; v množství chybí. */
  missing: number;
  /** Cena z katalogu; vlastní cenu projektu doplní `linePrice`. */
  priceCzk: number | null;
  spec: BomSpec;
  sources: BomLineSource[];
  /** Nákup podle nářezu, kladečského plánu nebo objednávky, v jednotce řádku. */
  buy?: BomPurchase;
}
export interface BomPurchase {
  /** Čisté množství, které plán pokrývá; na zbytek řádku platí běžný prořez. */
  net: number;
  qty: number;
  /** plan = prořez vyšel z plánu, order = objednávka už obsahuje vlastní rezervu. */
  basis: 'plan' | 'order';
  /** Cena celého nákupu z ceny rolí a tyčí; bez hodnoty se násobí cena za jednotku. */
  czk?: number;
}

export interface ProjectBom {
  lines: BomLine[];
  issues: MasonryIssue[];
  finishIssues: FinishIssue[];
}

/** Množství se sčítá v tisícinách jednotky (u metrů po mm), aby se součet místností shodoval s celkem. */
const milli = (n: number) => Math.round(n * 1000);
const sumQty = (sources: readonly { qty: number }[]) =>
  sources.reduce((sum, s) => sum + milli(s.qty), 0) / 1000;

function omit<T extends object, K extends keyof T>(row: T, ...keys: K[]): Omit<T, K> {
  const rest = { ...row };
  for (const key of keys) delete rest[key];
  return rest;
}

/** Přístroje racků a patch kabely. Jeden fyzický propoj panel–switch se počítá jednou. */
export function rackQuantities(p: Project) {
  const cords = new Map<string, { id: Id; rackDeviceId: Id }>();
  for (const l of Object.values(p.portLinks)) {
    if (!l.switchDeviceId || !p.rackDevices[l.rackDeviceId] || !p.rackDevices[l.switchDeviceId])
      continue;
    const key = [l.rackDeviceId, l.rackPort, l.switchDeviceId, l.switchPort].join(':');
    if (!cords.has(key)) cords.set(key, { id: l.id, rackDeviceId: l.rackDeviceId });
  }
  return {
    devices: Object.values(p.rackDevices),
    patchCords: [...cords.values()],
    links: rackLinkReport(p),
  };
}

const BOX_CATEGORIES: readonly CatalogCategory[] = [
  'socket',
  'socket400',
  'switch',
  'knxPushbutton',
  'dataOutlet',
  'tvOutlet',
  'fixedOutlet',
  'ezsKeypad',
];

export function deviceTrade(item: CatalogItem | null): BomTrade {
  if (!item) return 'electrical';
  if (item.category.startsWith('knx')) return 'knx';
  if (item.led || item.category === 'luminaire') return 'lighting';
  return disciplineOf(item.category) === 'lowVoltage' ? 'lowVoltage' : 'electrical';
}

/**
 * Společný výkaz celé stavby: silnoproud, KNX, osvětlení, slaboproud, racky, zdivo i práce.
 * Sdílí ho rozpočet, tisk, XLSX a MCP. Každá entita má v řádku jediný zdroj s jedinou místností.
 */
export function projectBom(p: Project, catalog: Catalog, cables: CableTable): ProjectBom {
  const items = projectCatalogItems(p, catalog);
  const itemOf = (code: string) => items.get(code) ?? null;
  const infos = deviceInfos(p, itemOf);
  const extras = extraProducts(p);
  const lines: BomLine[] = [];
  const byKey = new Map<string, BomLine>();
  const bySource = new Map<string, BomLineSource>();

  function line(
    key: string,
    spec: BomSpec,
    trade: BomTrade,
    unit: BomLine['unit'] = 'ks',
    priceCzk: number | null = null,
  ) {
    let row = byKey.get(key);
    if (!row) {
      row = { key, trade, unit, qty: 0, missing: 0, priceCzk, spec, sources: [] };
      byKey.set(key, row);
      lines.push(row);
    }
    return row;
  }
  function add(row: BomLine, source: BomLineSource) {
    const key = [row.key, source.id, source.label, partKey(source.part)].join('\n');
    const same = bySource.get(key);
    if (same) {
      same.qty += source.qty;
      same.missing += source.missing;
    } else {
      const own = { ...source };
      bySource.set(key, own);
      row.sources.push(own);
    }
  }
  const atDevice = (s: BomSource): BomLineSource => ({
    id: s.id,
    at: { kind: 'device', id: s.deviceId },
    roomId: infos.get(s.deviceId)?.roomId ?? null,
    qty: s.qty,
    missing: s.missing ?? 0,
    ...(s.label ? { label: s.label } : {}),
  });

  // ------------------------------------------------------------------ elektro, KNX a osvětlení
  const located = new Map<string, BomSource[]>();
  const bom = billOfMaterials(p, catalog, undefined, cables, undefined, (key, source) => {
    const list = located.get(key);
    if (list) list.push(source);
    else located.set(key, [source]);
  });
  const fill = (row: BomLine) => {
    for (const s of located.get(row.key) ?? []) add(row, atDevice(s));
  };
  for (const { code, item, lengthM } of bom.devices)
    fill(
      line(
        'device:' + code,
        { group: 'device', code, item },
        deviceTrade(item),
        lengthM === null ? 'ks' : 'm',
        item?.priceCzk ?? null,
      ),
    );
  for (const row of bom.frames) {
    const frame = omit(row, 'count');
    fill(
      line(
        'frame:' +
          JSON.stringify([frame.slots, frame.orientation, frame.manufacturer, frame.series]),
        { group: 'frame', ...frame },
        'electrical',
      ),
    );
  }
  for (const { boxType } of bom.boxes)
    fill(line('box:' + JSON.stringify(boxType), { group: 'box', boxType }, 'electrical'));
  for (const row of bom.panelDevices) {
    const device = omit(row, 'labels', 'count');
    const model = dinProduct(p, device.modelCode);
    fill(
      line(
        'panel:' + JSON.stringify(device),
        {
          group: 'panel',
          modelName: model?.name ?? null,
          orderCode: model?.orderCode ?? null,
          ...device,
        },
        device.kind.startsWith('knx') ? 'knx' : 'electrical',
        'ks',
        model?.priceCzk ?? null,
      ),
    );
  }
  const accessories = panelAccessories(p);
  for (const panel of Object.values(p.panels))
    for (const [code, qty] of Object.entries(panel.accessories ?? {})) {
      const v = accessories.get(code);
      add(
        line(
          'accessory:' + code,
          {
            group: 'accessory',
            code,
            kind: v?.kind ?? null,
            name: v?.name ?? null,
            orderCode: v?.orderCode ?? null,
            packQty: v?.packQty ?? null,
          },
          'electrical',
          'ks',
          v?.priceCzk ?? null,
        ),
        atDevice({ id: panel.id, deviceId: panel.deviceId, qty, label: panel.label }),
      );
    }
  for (const x of stripParts(p, itemOf)) {
    const stickM = p.devices[x.deviceId]!.led?.profile?.stickM ?? null;
    const parts: [LedPart, number, BomLine['unit']][] = [
      ['profile', x.profileM, 'm'],
      ['diffuser', x.diffuserM, 'm'],
      ['cap', x.caps, 'ks'],
      ['joint', x.joints, 'ks'],
      ['connector', x.connectors, 'ks'],
    ];
    for (const [part, qty, unit] of parts) {
      if (!qty) continue;
      const stick = unit === 'm' ? stickM : null;
      add(
        line(
          'ledPart:' + part + (stick ? ':' + stick : ''),
          { group: 'ledPart', part, stickM: stick },
          'lighting',
          unit,
        ),
        atDevice({ id: x.deviceId, deviceId: x.deviceId, qty }),
      );
    }
  }
  if (bom.sleeveMm > 0) fill(line('cable:sleeve', { group: 'sleeve' }, 'electrical', 'm'));
  for (const { cableType } of bom.cables) {
    const kinds = new Set(
      cables.rows.flatMap((c) =>
        c.cableType !== cableType
          ? []
          : c.kind === 'bus'
            ? ['knx' as const]
            : isLowVoltageCable(c.kind)
              ? ['lowVoltage' as const]
              : ['electrical' as const],
      ),
    );
    fill(
      line(
        'cable:' + JSON.stringify(cableType),
        { group: 'cable', cableType },
        kinds.size === 1 ? [...kinds][0]! : 'electrical',
        'm',
        extras.find((v) => v.catalog === 'cable' && v.name === cableType)?.priceCzk ?? null,
      ),
    );
  }

  // ------------------------------------------------------------------ racky
  const network = rackQuantities(p);
  const rackDeviceId = (rackId: Id) => p.racks[rackId]?.deviceId ?? rackId;
  const models = new Map(rackModels(p).map((m) => [m.code, m]));
  for (const d of network.devices) {
    const model = d.modelCode ? models.get(d.modelCode) : undefined;
    const spec = {
      kind: d.kind,
      modelCode: d.modelCode ?? null,
      heightU: d.heightU,
      ports: d.ports,
      poe: d.poe,
    };
    add(
      line(
        // Nastavení portů modelu nemění výrobek, který se kupuje.
        'rack:' + JSON.stringify(d.modelCode ? [d.kind, d.modelCode] : Object.values(spec)),
        { group: 'rack', ...spec },
        'lowVoltage',
        'ks',
        model && 'priceCzk' in model ? (model.priceCzk ?? null) : null,
      ),
      atDevice({
        id: d.id,
        deviceId: rackDeviceId(d.rackId),
        qty: 1,
        label: [p.racks[d.rackId]?.label, d.label].filter(Boolean).join('/'),
      }),
    );
  }
  for (const d of network.devices)
    if (d.drives)
      add(
        line(
          'network:drive:' + d.drives.capacityTb,
          { group: 'drive', capacityTb: d.drives.capacityTb },
          'lowVoltage',
        ),
        atDevice({
          id: d.id,
          deviceId: rackDeviceId(d.rackId),
          qty: d.drives.count,
          label: [p.racks[d.rackId]?.label, d.label].filter(Boolean).join('/'),
        }),
      );
  for (const cord of network.patchCords)
    add(
      line('network:patchCord', { group: 'patchCord' }, 'lowVoltage'),
      atDevice({
        id: cord.id,
        deviceId: rackDeviceId(p.rackDevices[cord.rackDeviceId]!.rackId),
        qty: 1,
      }),
    );

  for (const l of network.links) {
    const { medium, speedMbps, lengthM } = l;
    const source = (rackId: Id) =>
      atDevice({
        id: l.id,
        deviceId: rackDeviceId(rackId),
        qty: 1,
        label: [l.a, l.b].map((e) => `${e.rack}/${e.label}`).join(' – '),
      });
    add(
      line(
        'network:link:' + JSON.stringify([medium, speedMbps, lengthM]),
        { group: 'rackLink', medium, speedMbps, lengthM },
        'lowVoltage',
      ),
      source(l.a.rackId),
    );
    for (const end of l.modules)
      add(
        line(
          'network:module:' + JSON.stringify([medium, end.connector]),
          { group: 'transceiver', medium, connector: end.connector },
          'lowVoltage',
        ),
        source(end.rackId),
      );
  }

  // ------------------------------------------------------------------ potrubí, zařízení TZB a uzemnění
  for (const x of [...serviceQuantities(p), ...floorPipe(p)]) {
    const { key, sources, ...q } = x;
    const row = line(
      `${q.item}:${key}`,
      { group: q.item, ...omit(q, 'qty') },
      'services',
      q.item === 'pipe' ? 'm' : 'ks',
    );
    for (const s of sources) add(row, { ...s, roomId: null, missing: 0 });
  }
  const copy = (l: BomLine) => {
    const row = line(l.key, l.spec, l.trade, l.unit);
    if (l.buy) row.buy = l.buy;
    for (const source of l.sources) add(row, source);
  };
  for (const l of earthingLines(p)) copy(l);
  for (const l of pipePartLines(p)) copy(l);

  // ------------------------------------------------------------------ zdivo
  const { quantities, issues } = masonryQuantities(p);
  const order = ['masonry', 'lintel', 'ring', 'masonryAux', 'insulation', 'layer'] as const;
  for (const q of [...quantities].sort(
    (a, b) => order.indexOf(a.material.group) - order.indexOf(b.material.group),
  )) {
    const m = q.material;
    const { group, ...size } = m;
    const block =
      m.group === 'masonry'
        ? extras.find(
            (v) =>
              v.catalog === 'block' &&
              v.name === m.name &&
              v.length === m.length &&
              v.height === m.height &&
              v.depth === m.depth,
          )
        : undefined;
    const row = line(
      group + ':' + JSON.stringify(Object.values(size)),
      m.group === 'masonry' ? { ...m, cuts: 0 } : m,
      'construction',
      m.group === 'masonryAux'
        ? MASONRY_AUX_UNIT[m.item]
        : group === 'masonry' || group === 'lintel'
          ? 'ks'
          : group === 'ring'
            ? 'm'
            : 'm²',
      block?.priceCzk ?? null,
    );
    add(row, {
      id: q.openingId ?? q.wallId,
      at: q.openingId ? { kind: 'opening', id: q.openingId } : { kind: 'wall', id: q.wallId },
      wallId: q.wallId,
      roomId: null,
      qty: q.qty,
      missing: 0,
      ...(q.cuts === undefined ? {} : { cuts: q.cuts }),
    });
  }

  // ------------------------------------------------------------------ základy, schody, střecha a dokončovací práce
  const surfaces = [
    ...foundationLines(p),
    ...stairLines(p),
    ...roofLines(p),
    ...pvLines(p),
    ...finishLines(p),
  ];
  const addFinishes = (work: boolean) => {
    for (const l of surfaces) if ((l.spec.group === 'work') === work) copy(l);
  };
  addFinishes(false);

  // ------------------------------------------------------------------ práce
  addFinishes(true);
  type Job = Extract<BomSpec, { group: 'work' }>['job'];
  const work = (
    job: Job,
    deviceId: Id,
    qty: number,
    unit: BomLine['unit'] = 'ks',
    category?: CatalogCategory,
  ) =>
    add(
      line(
        'work:' + job + (category ? ':' + category : ''),
        { group: 'work', job, ...(category ? { category } : {}) },
        'electrical',
        unit,
      ),
      atDevice({ id: deviceId, deviceId, qty }),
    );
  for (const axis of ['vertical', 'horizontal'] as const)
    for (const cable of cables.rows) {
      const mm = cable.chases?.[axis] ?? 0;
      if (Math.round(mm)) work(axis, cable.deviceId, mm / 1000, 'm');
    }
  for (const { item, code } of bom.devices) {
    if (!item) continue;
    for (const { id } of located.get('device:' + code) ?? []) {
      work('mount', id, 1, 'ks', item.category);
      const d = p.devices[id]!;
      const wallId = resolveDevice(p, d)?.pose.wallId;
      if (
        d.mounting !== 'wall' ||
        !wallId ||
        (!item.boxType && !BOX_CATEGORIES.includes(item.category))
      )
        continue;
      work(p.walls[wallId]?.type === 'drywall' ? 'sdkHole' : 'hole', id, item.frameSlots);
      work('installBox', id, item.frameSlots);
    }
  }
  for (const cable of cables.rows)
    if (cable.penetrations) work('penetration', cable.deviceId, cable.penetrations);

  return {
    lines: lines.map((row) => withSources(row, row.sources)),
    issues,
    finishIssues: finishQuantities(p).issues,
  };
}

const partKey = (x: FoundationPart | undefined) => x && [x.kind, x.id, x.stage].join('/');

/** Vodiče, spoje, ochrana a díly vývodů uzemnění; nákup podle rolí, tyčí a balení. */
export function earthingLines(p: Project): BomLine[] {
  const { lines, add } = constructionLines('electrical');
  const part: FoundationPart = { kind: 'earthing', id: null, stage: null };
  for (const x of earthingQuantities(p)) {
    const { key, sources, ...q } = x;
    for (const s of sources)
      add(
        `${q.item}:${key}`,
        { group: q.item, ...omit(q, 'qty') },
        q.item === 'pipe' ? 'm' : 'ks',
        { ...s, roomId: null, part },
      );
  }
  const joints = earthingPurchase(p).lines;
  for (const x of joints) {
    if (x.qty === null) continue;
    const { kind, name, code } = x;
    // gramy se kupují po balení, ve výkazu jsou v kg
    const scale = x.unit === 'g' ? 0.001 : 1;
    const key = earthJointKey(kind, name, code, x.unit);
    for (const [i, id] of x.nodeIds.entries()) {
      const edge = Object.values(p.routeEdges).find((e) => e.a === id || e.b === id)!;
      add(key, { group: 'earthJoint', kind, name, code }, x.unit === 'g' ? 'kg' : x.unit, {
        id,
        at: { kind: 'routeEdge', id: edge.id },
        roomId: null,
        qty: x.each[i]! * scale,
        part,
      });
    }
    if (x.packs)
      addPurchase(lines.get(key)!, x.qty * scale, x.packs.count * x.packs.size * scale, 'plan');
  }
  for (const { kind, name, code, unit, sources } of earthLeadItems(p))
    for (const x of sources)
      add(earthJointKey(kind, name, code, unit), { group: 'earthJoint', kind, name, code }, unit, {
        id: x.leadId,
        at: { kind: 'routeEdge', id: x.edgeId },
        roomId: null,
        qty: x.qty,
        part,
      });
  const rows = [...lines.values()].map((row) => withSources(row, row.sources));
  for (const material of earthMaterials(p)) {
    const { totals, issues, pieces } = earthingCut(p, material);
    const own = rows.filter(
      (l) =>
        l.spec.group === 'pipe' &&
        l.spec.material &&
        earthMaterialKey(l.spec.material) === earthMaterialKey(material),
    );
    if (!own.length || issues.some((x) => x.code === 'tooLong')) continue;
    if (!pieces.length || pieces.some((x) => x.bin === null)) continue;
    // zemnič a vývody ze stejných rolí: nákup se dělí podle délky, poslední řádek dorovná součet
    const sum = own.reduce((n, l) => n + l.qty, 0);
    let left = totals.boughtMm;
    let leftCzk = totals.priceCzk;
    own.forEach((l, i) => {
      const mm =
        i === own.length - 1 ? left : Math.round(sum ? (totals.boughtMm * l.qty) / sum : 0);
      left -= mm;
      const czk =
        leftCzk === null
          ? undefined
          : i === own.length - 1
            ? Math.round(leftCzk * 100) / 100
            : Math.round((totals.priceCzk! * 100 * l.qty) / (sum || 1)) / 100;
      if (leftCzk !== null) leftCzk -= czk!;
      addPurchase(l, l.qty, mm / 1000, 'plan', czk);
    });
  }
  return rows;
}

function addPurchase(
  row: BomLine,
  net: number,
  qty: number,
  basis: BomPurchase['basis'],
  czk?: number,
) {
  const sum = row.buy ? (row.buy.czk ?? NaN) + (czk ?? NaN) : (czk ?? NaN);
  row.buy = {
    net: (row.buy?.net ?? 0) + net,
    qty: (row.buy?.qty ?? 0) + qty,
    basis,
    ...(Number.isFinite(sum) && { czk: sum }),
  };
}

export const pipePartKey = (productId: Id) => `pipePart:${productId}`;
/** Díly sestav potrubí po kusech; kusy z vlastních řezů a ze skladu se nekupují. */
export function pipePartLines(p: Project): BomLine[] {
  const { rows, seals } = pipeBill(p);
  const { lines, add } = constructionLines('services');
  const floors = new Map(
    p.pipework?.runs.flatMap((r) => r.parts.map((x) => [x.id, r.floorId] as const)),
  );
  const source = (x: { partId: Id; mark: string }) => ({
    id: x.partId,
    at: { kind: 'floor' as const, id: floors.get(x.partId)! },
    roomId: null,
    qty: 1,
    label: x.mark,
    part: { kind: 'pipe' as const, id: x.partId, stage: null },
  });
  for (const { product, count, parts, orderedCount } of rows) {
    const { name, code, maker, family } = product;
    const key = pipePartKey(product.id);
    for (const x of parts)
      add(key, { group: 'pipePart', family, name, code, maker }, 'ks', source(x));
    // počet vyšel z nářezu, obecný prořez se nepřidává
    addPurchase(lines.get(key)!, count, orderedCount, 'plan');
  }
  for (const { profileId, name, count, parts } of seals) {
    const key = `pipePart:seal/${profileId}`;
    for (const x of parts)
      add(key, { group: 'pipePart', family: 'seal', name, code: '', maker: '' }, 'ks', source(x));
    addPurchase(lines.get(key)!, count, count, 'plan');
  }
  return [...lines.values()].map((row) => withSources(row, row.sources));
}

/** Řádky stavebních prací sčítané podle klíče a zdroje. */
function constructionLines(trade: BomTrade = 'construction') {
  const lines = new Map<string, BomLine>();
  function add(
    key: string,
    spec: BomSpec,
    unit: BomLine['unit'],
    source: Omit<BomLineSource, 'missing'>,
  ) {
    let row = lines.get(key);
    if (!row) {
      row = {
        key,
        trade,
        unit,
        qty: 0,
        missing: 0,
        priceCzk: null,
        spec,
        sources: [],
      };
      lines.set(key, row);
    }
    const same = row.sources.find(
      (s) => s.id === source.id && partKey(s.part) === partKey(source.part),
    );
    if (same) same.qty += source.qty;
    else row.sources.push({ ...source, missing: 0 });
  }
  return { lines, add };
}

/** Základy: materiál a k němu řádky práce. Bez zadaných základů prázdné. */
export function foundationLines(p: Project): BomLine[] {
  const t = foundationTakeoff(p);
  const rebar = foundationRebar(p);
  const { lines, add } = constructionLines();
  const material = (
    kind: FoundationKind,
    name: string,
    unit: BomLine['unit'],
    source: Omit<BomLineSource, 'missing'>,
    thickness?: number,
  ) =>
    source.qty > 0 &&
    add(
      'foundation:' +
        JSON.stringify([
          kind,
          name,
          ...(thickness ? [thickness] : []),
          ...(kind === 'rebar' && unit === 'm' ? ['m'] : []),
        ]),
      { group: 'foundation', kind, name, ...(thickness ? { thickness } : {}) },
      unit,
      source,
    );
  const job = (
    name: FoundationJob,
    unit: BomLine['unit'],
    source: Omit<BomLineSource, 'missing'>,
  ) => source.qty > 0 && add('work:' + name, { group: 'work', job: name }, unit, source);
  const part = (
    kind: FoundationPart['kind'],
    id: Id | null = null,
    stage: number | null = null,
  ) => ({
    part: { kind, id, stage },
  });
  for (const { strip, runs, concreteM3, blocks, rebarKg, walls } of t.strips) {
    let done = 0;
    let share = 0;
    const source = (wallId: Id | null) => {
      if (wallId) return { id: wallId, at: { kind: 'wall' as const, id: wallId }, wallId };
      const floorId = runs.find((r) => !r.wallId)!.floorId;
      return { id: floorId, at: { kind: 'floor' as const, id: floorId } };
    };
    for (const w of walls) {
      const at = (qty: number) => ({
        ...source(w.wallId),
        ...part('strip', strip.id, strip.stage),
        roomId: null,
        qty,
      });
      if (strip.blocks) {
        material('concrete', strip.concrete, 'm³', at((concreteM3 ?? 0) * w.share));
        job('concreting', 'm³', at((concreteM3 ?? 0) * w.share));
      }
      // celé kusy: průběžné zaokrouhlení, aby součet stěn dal počet za pas
      share += w.share;
      const pieces = Math.round(blocks * share) - done;
      done += pieces;
      if (strip.blocks) {
        material('blocks', strip.blocks.name, 'ks', at(pieces));
        job('blockwork', 'ks', at(pieces));
      }
      // odhad se s pruty nesčítá
      if (!rebar.strips.has(strip.id)) material('rebar', '', 'kg', at((rebarKg ?? 0) * w.share));
    }
    for (const r of runs) {
      const at = (qty: number) => ({
        ...source(r.wallId),
        ...part('strip', strip.id, r.stage),
        roomId: null,
        qty,
      });
      if (!strip.blocks) {
        material('concrete', strip.concrete, 'm³', at(r.volumeM3));
        job('concreting', 'm³', at(r.volumeM3));
      }
      job('formwork', 'm²', at(r.formworkM2 ?? 0));
    }
  }
  // tvárnice nad pasem podle kladečského plánu; řezaný kus se kupuje jednou
  if (p.foundation?.blockWalls.length) {
    const layout = blockLayout(p);
    const shared = new Set(layout.sources.flatMap((s) => s.pieces.slice(1)));
    const sourceOf = (x: LaidBlock) => {
      const { place } = p.foundation!.blockWalls.find((v) => v.id === x.wallId)!;
      const run =
        place.kind === 'strip'
          ? t.strips.flatMap((s) => s.runs).find((r) => r.id === place.runId)
          : null;
      const floorId = layout.lines.find((l) => l.id === x.lineId)!.floorId;
      return run?.wallId
        ? { id: run.wallId, at: { kind: 'wall' as const, id: run.wallId }, wallId: run.wallId }
        : { id: floorId, at: { kind: 'floor' as const, id: floorId } };
    };
    for (const x of layout.pieces) {
      const type = p.foundation.blockTypes.find((v) => v.id === x.typeId)!;
      const at = {
        ...sourceOf(x),
        ...part('blocks', x.wallId, x.stage),
        roomId: null,
        qty: shared.has(x.id) ? 0 : 1,
      };
      material('blocks', blockName(type, x), 'ks', at);
      job('blockwork', 'ks', { ...at, qty: 1 });
    }
    // jen doložená výplň; díly bez údaje hlásí nezadané údaje základů
    for (const g of blockFill(p).parts) {
      const wall = p.foundation.blockWalls.find((v) => v.id === g.wallId)!;
      const x = layout.pieces.find((v) => v.wallId === wall.id)!;
      const at = {
        ...sourceOf(x),
        ...part('blocks', wall.id, g.stage),
        roomId: null,
        qty: g.litres / 1000,
      };
      material('concrete', wall.concrete, 'm³', at);
      job('concreting', 'm³', at);
    }
    for (const [wallId, qty] of blockRebarKg(p)) {
      const x = layout.pieces.find((v) => v.wallId === wallId);
      if (x)
        material('rebar', '', 'kg', {
          ...sourceOf(x),
          ...part('blocks', wallId),
          roomId: null,
          qty,
        });
    }
  }
  // pruty podle položek; bez hmotnosti na metr zůstanou metry
  for (const { group, type, floorId, metres, kg } of rebar.items)
    if (floorId)
      // cena za kg nesmí platit za metr, proto má řádek v metrech vlastní klíč
      material('rebar', barName(type), kg === null ? 'm' : 'kg', {
        id: group.id,
        at: { kind: 'floor', id: floorId },
        label: [group.mark, group.name].filter(Boolean).join(' · '),
        ...part('rebar', group.id, group.stage),
        roomId: null,
        qty: kg ?? metres,
      });
  if (t.floorId) {
    const floorId = t.floorId;
    const at = (qty: number, kind: FoundationPart['kind'] = 'slab', id: Id | null = null) => ({
      id: floorId,
      at: { kind: 'floor' as const, id: floorId },
      ...part(kind, id),
      roomId: null,
      qty,
    });
    const slab = p.foundation?.slab;
    if (t.slab && slab) {
      material('concrete', slab.concrete, 'm³', at(t.slab.concreteM3));
      job('concreting', 'm³', at(t.slab.concreteM3));
      if (slab.mesh && !p.foundation!.meshes.length)
        material('mesh', slab.mesh, 'm²', at(t.slab.meshM2 * slab.meshLayers));
    }
    // ověřená pokládka se kupuje po tabulích, jinak zůstává orientační plocha
    for (const { layer, sheet, check, done, areaM2 } of foundationMeshes(p)) {
      if (done) material('sheet', sheetName(sheet!), 'ks', at(check!.sheets, 'mesh', layer.id));
      else material('mesh', sheet?.name ?? slab?.mesh ?? '', 'm²', at(areaM2, 'mesh', layer.id));
    }
    for (const l of t.layers) material('layer', l.name, 'm²', at(l.areaM2, 'layer'), l.thicknessMm);
    job('excavation', 'm³', at(t.excavationM3 ?? 0, 'excavation'));
  }
  const order = ({ spec }: BomLine) =>
    spec.group === 'foundation'
      ? FOUNDATION_KINDS.indexOf(spec.kind)
      : spec.group === 'work'
        ? 100 + FOUNDATION_JOBS.indexOf(spec.job as FoundationJob)
        : 50;
  return [...lines.values()]
    .map((row) => withPurchase(p, withSources(row, row.sources)))
    .sort((a, b) => order(a) - order(b));
}

/** Nákup z kladečského plánu, nářezu, pokládky, objednávek betonu a dovozu vrstev. */
function withPurchase(p: Project, row: BomLine): BomLine {
  const { spec } = row;
  const f = p.foundation;
  if (spec.group !== 'foundation' || !f) return row;
  const { name } = spec;
  if (spec.kind === 'sheet') addPurchase(row, row.qty, row.qty, 'plan');
  if (spec.kind === 'blocks')
    for (const x of blockFill(p).purchase) {
      const type = f.blockTypes.find((v) => v.id === x.typeId)!;
      if (blockName(type, x) === name) addPurchase(row, x.bought, x.buy, 'plan');
    }
  if (spec.kind === 'concrete')
    for (const x of foundationOrders(p).orders)
      if (x.parts.length && !x.issues.length && x.parts[0]!.concrete === name)
        addPurchase(row, x.baseM3, x.orderM3, 'order');
  if (spec.kind === 'rebar') {
    const { items, cuts } = foundationRebar(p);
    for (const type of new Set(items.map((x) => x.type))) {
      if (barName(type) !== name) continue;
      const own = cuts.filter((x) => x.type === type);
      if (!own.length || own.some((x) => x.tooLong)) continue;
      const metres = own.reduce((n, x) => n + (x.plan.units * x.stockMm) / 1000, 0);
      addPurchase(row, row.qty, metres * (type.kgPerM ?? 1), 'plan');
    }
  }
  if (spec.kind === 'layer')
    foundationTakeoff(p).layers.forEach((l, i) => {
      const supply = f.layers[i]?.supply;
      if (!supply || l.name !== name || l.thicknessMm !== spec.thickness) return;
      const { tons, orderT } = supplyOf(l.volumeM3, supply);
      if (tons && orderT !== null) addPurchase(row, l.areaM2, (l.areaM2 * orderT) / tons, 'order');
    });
  return row;
}

export const barName = (x: BarType) => `${x.name} ⌀${x.diameterMm}`;

/** Běžný kus pod názvem typu, ostatní i se svým kódem nebo délkou. */
export const blockName = (
  t: FormBlockType,
  x: Pick<LaidBlock, 'kind' | 'code'> & Partial<Pick<LaidBlock, 'lengthMm'>>,
) =>
  x.kind === 'normal' && !x.code
    ? t.name
    : `${t.name} ${x.code || `${t.pieces.find((v) => v.kind === x.kind)?.lengthMm ?? x.lengthMm} mm`}`;

/** Označení tabule i s rozměrem, ať se dva formáty téže sítě nesečtou. */
export const sheetName = (s: MeshSheet) => `${s.name} ${s.lengthMm} × ${s.widthMm} mm`;

/** Panely rozložené na střeše; pole zadaná jen výkonem kusy nemají. */
export function pvLines(p: Project): BomLine[] {
  const panel = p.energy?.panel;
  const { lines, add } = constructionLines();
  for (const field of p.energy?.pv ?? []) {
    const { layout } = pvLayout(p, field);
    const roof = p.roofs?.find((r) => r.id === field.mount?.roofId);
    if (!layout?.count || !roof || !panel?.wp) continue;
    add(
      'pv:' + JSON.stringify([panel.name, panel.wp]),
      { group: 'pv', name: panel.name, wp: panel.wp },
      'ks',
      {
        id: field.id as Id,
        at: { kind: 'floor', id: roof.floorId },
        label: field.name,
        roomId: null,
        qty: layout.count,
      },
    );
  }
  return [...lines.values()].map((row) => ({
    ...withSources(row, row.sources),
    trade: 'electrical' as const,
  }));
}

/** Schodiště: beton a pojmenované povrchy, ke každému řádek práce. */
export function stairLines(p: Project): BomLine[] {
  const { lines, add } = constructionLines();
  for (const stair of p.stairs ?? []) {
    const t = stairTakeoff(p, stair);
    const rows: [StairPart, string | null, BomLine['unit'], number | null][] = [
      ['concrete', stair.slab?.concrete ?? null, 'm³', t.concreteM3],
      ['tread', stair.tread || null, 'm²', t.treadM2],
      ['riser', stair.riser || null, 'm²', t.riserM2],
      ['railing', stair.railing || null, 'm', t.railingM],
    ];
    for (const [kind, name, unit, qty] of rows) {
      if (name === null || !qty) continue;
      const source = {
        id: stair.id,
        at: { kind: 'floor' as const, id: stair.floorId },
        label: stair.name,
        roomId: null,
        qty,
      };
      add('stairs:' + JSON.stringify([kind, name]), { group: 'stairs', kind, name }, unit, source);
      add('work:stairs:' + kind, { group: 'work', job: kind }, unit, source);
    }
  }
  const order = ({ spec }: BomLine) =>
    spec.group === 'stairs'
      ? STAIR_PARTS.indexOf(spec.kind)
      : spec.group === 'work'
        ? 100 + STAIR_PARTS.indexOf(spec.job as StairPart)
        : 50;
  return [...lines.values()]
    .map((row) => withSources(row, row.sources))
    .sort((a, b) => order(a) - order(b));
}

/** Střecha: dřevo, skladba, okna a pojmenované hrany s řádky práce. */
export function roofLines(p: Project): BomLine[] {
  const { lines, add } = constructionLines();
  for (const { roof, netM2, areaM2, edges, rafters } of roofTakeoff(p).roofs) {
    const at = (qty: number) => ({
      id: roof.id,
      at: { kind: 'floor' as const, id: roof.floorId },
      label: roof.name,
      roomId: null,
      qty,
    });
    const material = (
      kind: RoofPart,
      name: string,
      size: number[],
      unit: BomLine['unit'],
      qty: number,
    ) =>
      qty > 0 &&
      add(
        'roof:' + JSON.stringify([kind, name, ...size]),
        { group: 'roof', kind, name, size },
        unit,
        at(qty),
      );
    let timberM = 0;
    const wood = (kind: 'rafter' | 'timber', name: string, w: number, h: number, m: number) => {
      timberM += m;
      material(kind, name, [w, h], 'm³', (m * w * h) / 1e6);
    };
    if (rafters && roof.rafters)
      wood('rafter', '', roof.rafters.widthMm, roof.rafters.heightMm, rafters.lengthM);
    for (const x of roof.timbers)
      wood('timber', x.name, x.widthMm, x.heightMm, (x.lengthMm * x.count) / 1000);
    for (const l of roof.layers) material('layer', l.name, [l.thicknessMm], 'm²', netM2);
    for (const w of roof.windows)
      material('window', w.name, [w.widthMm, w.heightMm], 'ks', w.count);
    for (const k of ROOF_EDGES) {
      const name = roof.edges[k];
      if (name) material(k, name, [], k === 'gable' ? 'm²' : 'm', edges[k]);
    }
    if (timberM > 0) add('work:carpentry', { group: 'work', job: 'carpentry' }, 'm', at(timberM));
    if (areaM2 > 0 && roof.layers.length)
      add('work:roofing', { group: 'work', job: 'roofing' }, 'm²', at(netM2));
  }
  const order = ({ spec }: BomLine) =>
    spec.group === 'roof'
      ? ROOF_PARTS.indexOf(spec.kind)
      : spec.group === 'work'
        ? 100 + ROOF_JOBS.indexOf(spec.job as RoofJob)
        : 50;
  return [...lines.values()]
    .map((row) => withSources(row, row.sources))
    .sort((a, b) => order(a) - order(b));
}

/**
 * Povrchy místností a sádrokartonové příčky: materiál a k němu řádky práce. Stejné řádky jsou
 * v celém výkazu, tady jdou spočítat bez kabelů.
 */
export function finishLines(p: Project): BomLine[] {
  const { rooms, quantities, drywall } = finishQuantities(p);
  const { lines, add } = constructionLines();
  for (const { roomId, floorM2: qty } of rooms) {
    const room = p.rooms[roomId]!;
    for (const surface of ['floor', 'ceiling'] as const) {
      const layers = surfaceConstruction(p, room.floorId, surface, roomId)?.layers ?? [];
      // povrch zadaný v místnosti nahrazuje první vrstvu skladby
      const named = surface === 'floor' ? room.finish?.floor : room.finish?.ceilingBase;
      layers.forEach(({ name, thicknessMm }, i) => {
        if (!thicknessMm || !(qty > 0) || (named && !i)) return;
        add(
          'layer:' + JSON.stringify([name, thicknessMm]),
          { group: 'layer', material: name, thickness: thicknessMm },
          'm²',
          { id: roomId, at: { kind: 'room', id: roomId }, roomId, qty },
        );
      });
    }
  }
  for (const { slot, name, roomId, wallId, qty } of quantities) {
    const kind = FINISH_KIND_OF[slot];
    const unit = slot === 'skirting' ? 'm' : 'm²';
    const source: Omit<BomLineSource, 'missing'> = wallId
      ? { id: wallId, at: { kind: 'wall', id: wallId }, wallId, roomId, qty }
      : { id: roomId!, at: { kind: 'room', id: roomId! }, roomId, qty };
    add('finish:' + JSON.stringify([kind, name]), { group: 'finish', kind, name }, unit, source);
    add('work:finish:' + slot, { group: 'work', job: 'finish', slot }, unit, source);
  }
  // vybavení a venkovní plochy jen s výrobkem, který uživatel zařadil
  const own = (
    kind: FinishKind,
    name: string,
    unit: BomLine['unit'],
    source: Omit<BomLineSource, 'missing'>,
  ) => add('finish:' + JSON.stringify([kind, name]), { group: 'finish', kind, name }, unit, source);
  for (const e of Object.values(p.equipment)) {
    if (!e.product) continue;
    const roomId = equipmentRoomId(p, e);
    own('furniture', e.product, 'ks', {
      ...{ id: e.id, roomId, qty: 1 },
      at: roomId ? { kind: 'room', id: roomId } : { kind: 'floor', id: e.floorId },
    });
  }
  const ground = p.floorOrder[0];
  const report = plotReport(p);
  if (ground && report && p.plot) {
    const at = { kind: 'floor', id: ground } as const;
    for (const a of p.plot.areas) {
      const row = report.areas.find((x) => x.id === a.id);
      if (!a.product || !row) continue;
      const source = { id: a.id as Id, at, roomId: null };
      own('outdoor', a.product, 'm²', { ...source, qty: row.slopedM2 ?? row.projectedM2 });
      for (const l of row.layers) own('outdoor', l.name, 'm³', { ...source, qty: l.m3 });
    }
    for (const x of p.plot.objects) {
      if (!x.product) continue;
      const line = x.kind === 'fence' || x.kind === 'hedge' || x.kind === 'wall';
      const m = x.points.slice(1).reduce((s, q, i) => s + distance(x.points[i]!, q), 0) / 1000;
      own('outdoor', x.product, line ? 'm' : 'ks', {
        ...{ id: x.id as Id, at, roomId: null, qty: line ? m : 1 },
      });
    }
  }
  const built = new Set<Id>();
  for (const { wallId, material, thickness, qty } of drywall) {
    const source = {
      id: wallId,
      at: { kind: 'wall', id: wallId },
      wallId,
      roomId: null,
      qty,
    } as const;
    if (material === null)
      add('drywall:' + thickness, { group: 'drywall', thickness }, 'm²', source);
    else
      add(
        'layer:' + JSON.stringify([material, thickness]),
        { group: 'layer', material, thickness },
        'm²',
        source,
      );
    // stěna s víc vrstvami se staví jednou
    if (!built.has(wallId)) add('work:drywall', { group: 'work', job: 'drywall' }, 'm²', source);
    built.add(wallId);
  }
  const order = (l: BomLine) =>
    l.spec.group === 'finish'
      ? FINISH_KINDS.indexOf(l.spec.kind)
      : l.spec.group === 'work'
        ? 100 + (l.spec.slot && l.spec.slot !== 'facade' ? FINISH_SLOTS.indexOf(l.spec.slot) : 50)
        : 50;
  return [...lines.values()]
    .map((row) => withSources(row, row.sources))
    .sort((a, b) => order(a) - order(b));
}

function withSources(row: BomLine, sources: BomLineSource[]): BomLine {
  return {
    ...row,
    sources,
    qty: sumQty(sources),
    missing: sources.reduce((n, s) => n + s.missing, 0),
    spec:
      row.spec.group === 'masonry'
        ? { ...row.spec, cuts: sources.reduce((n, s) => n + (s.cuts ?? 0), 0) }
        : row.spec,
  };
}

/** Část výkazu podle zdrojů, například jedna místnost nebo jeden prvek výkresu. */
export function filterBom(lines: readonly BomLine[], keep: (s: BomLineSource) => boolean) {
  return lines.flatMap((row) => {
    const sources = row.sources.filter(keep);
    if (!sources.length) return [];
    const part = withSources(row, sources);
    // nákup platí pro celý řádek, na část ho rozdělit nejde
    if (sources.length < row.sources.length) {
      // podíl na ceně rolí podle množství, aby součet částí dal cenu celku
      if (row.buy?.czk !== undefined && row.qty)
        part.priceCzk = Math.round((row.buy.czk / row.qty) * 100) / 100;
      delete part.buy;
    }
    return [part];
  });
}

/** Řádky, na kterých se podílí prvek, rámeček, rozvaděč, rack, stěna nebo otvor z výkresu. */
export function entityBom(p: Project, lines: readonly BomLine[], id: Id) {
  const ids = new Set<Id>([id, ...(p.assemblies[id]?.members ?? [])]);
  const placement = p.devices[id]?.placement;
  if (placement?.kind === 'assembly') ids.add(placement.assemblyId);
  return filterBom(
    lines,
    (s) => ids.has(s.id) || ids.has(s.at.id) || (!!s.wallId && ids.has(s.wallId)),
  );
}

type Prices = Pick<Project, 'materialPricesCzk'> &
  Partial<Pick<Project, 'costItems' | 'offers' | 'costSettings' | 'priceInfo'>>;

/** Položka nabídky, podle které se řádek kupuje. Nabídky platí jen v režimu firmy. */
const chosenOffer = (p: Prices, key: string) => {
  if (!isCompany(p)) return undefined;
  const offerId = p.costItems?.[key]?.offerId;
  const offer = offerId ? p.offers?.[offerId] : undefined;
  const item = offer?.items.find((i) => i.key === key);
  return offer && item && { ...item, date: offer.date, supplier: offer.supplier };
};

/** Cena projektu bez katalogu: ruční, jinak z vybrané nabídky. */
export const projectPrice = (p: Prices, key: string): number | undefined =>
  p.materialPricesCzk?.[key] ?? chosenOffer(p, key)?.priceCzk;

export interface LinePrice {
  price: number | null;
  /** Ručně zadaná cena. */
  own: boolean;
  /** `rate` = pracnost krát hodinová sazba, `plan` = cena rolí a tyčí z nářezu. */
  source: 'own' | 'offer' | 'rate' | 'plan' | 'catalog' | null;
  /** Datum a původ ceny; null = neznáme. */
  info: PriceInfo | null;
  /** Balení vybrané nabídky, i když cenu určuje ruční hodnota. */
  offerPack: number | null;
  cents: number | null;
}

/**
 * Nákupní cena (firma bez DPH, svépomoc s DPH): ruční cena projektu, vybraná nabídka, pracnost krát
 * hodinová sazba, katalog. Částka v haléřích za množství z výkresu; null = bez ceny.
 */
export function linePrice(p: Prices, row: BomLine): LinePrice {
  const custom = p.materialPricesCzk?.[row.key];
  const offer = chosenOffer(p, row.key);
  const minutes = p.costItems?.[row.key]?.minutes;
  const hourly = p.costSettings?.workRateCzk;
  const rate =
    row.spec.group === 'work' && minutes !== undefined && hourly !== undefined
      ? Math.round((minutes / 60) * hourly * 100) / 100
      : undefined;
  const plan =
    row.buy?.czk === undefined
      ? undefined
      : row.buy.qty
        ? Math.round((row.buy.czk / row.buy.qty) * 100) / 100
        : 0;
  const price = custom ?? offer?.priceCzk ?? rate ?? plan ?? row.priceCzk;
  return {
    price,
    own: custom !== undefined,
    source:
      custom !== undefined
        ? 'own'
        : offer
          ? 'offer'
          : rate !== undefined
            ? 'rate'
            : plan !== undefined
              ? 'plan'
              : row.priceCzk !== null
                ? 'catalog'
                : null,
    info:
      custom !== undefined
        ? (p.priceInfo?.[row.key] ?? null)
        : offer
          ? { date: offer.date, source: offer.supplier }
          : null,
    offerPack: offer?.packQty ?? null,
    cents: price === null ? null : Math.round(row.qty * Math.round(price * 100)),
  };
}

/** Ceny dílů potrubí pro návrh doplnění; null = cena chybí. */
export const pipePrices =
  (p: Prices): PipePrices =>
  ({ id, family, name, code, maker }) =>
    linePrice(p, {
      ...{ key: pipePartKey(id), trade: 'services', unit: 'ks', qty: 1, missing: 0 },
      ...{ priceCzk: null, sources: [] },
      spec: { group: 'pipePart', family, name, code, maker },
    }).price;

/** Cena starší než půl roku se ukazuje jako zastaralá. */
export const PRICE_MAX_DAYS = 180;
export const isPriceOld = (info: PriceInfo | null, today: string) =>
  info !== null && Date.parse(today) - Date.parse(info.date) > PRICE_MAX_DAYS * 864e5;

/** Odhad pracnosti v hodinách a počet řádků práce, u kterých pracnost chybí. */
export function workHours(p: Pick<Project, 'costItems'>, lines: readonly BomLine[]) {
  let minutes = 0;
  let missing = 0;
  for (const l of lines) {
    if (l.spec.group !== 'work') continue;
    const each = p.costItems?.[l.key]?.minutes;
    if (each === undefined) missing += 1;
    else minutes += each * l.qty;
  }
  return { hours: minutes / 60, missing };
}

export interface BomShare {
  /** null = společné položky a prvky mimo místnost. */
  roomId: Id | null;
  materialCents: number;
  workCents: number;
}

/**
 * Porovnání součtu místností a společných položek s celkem. Množství se musí shodovat přesně
 * (`mismatched` je prázdné), částky se liší nejvýš zaokrouhlením řádků na haléře.
 */
export function bomTotals(p: Project, lines: readonly BomLine[]) {
  const amount = (rows: readonly BomLine[], work: boolean) =>
    rows.reduce(
      (sum, r) => sum + ((r.spec.group === 'work') === work ? (linePrice(p, r).cents ?? 0) : 0),
      0,
    );
  const roomIds = [
    ...p.floorOrder.flatMap((f) =>
      Object.values(p.rooms).flatMap((r) => (r.floorId === f ? [r.id] : [])),
    ),
    null,
  ];
  const summed = new Map<string, number>();
  const shares = roomIds.map((roomId): BomShare => {
    const rows = filterBom(lines, (s) => s.roomId === roomId);
    for (const r of rows) summed.set(r.key, (summed.get(r.key) ?? 0) + milli(r.qty));
    return { roomId, materialCents: amount(rows, false), workCents: amount(rows, true) };
  });
  const materialCents = amount(lines, false),
    workCents = amount(lines, true);
  const sumCents = shares.reduce((sum, s) => sum + s.materialCents + s.workCents, 0);
  const totalCents = materialCents + workCents;
  return {
    shares,
    materialCents,
    workCents,
    sumCents,
    totalCents,
    roundingCents: totalCents - sumCents,
    mismatched: lines.flatMap((r) => (summed.get(r.key) === milli(r.qty) ? [] : [r.key])),
    unpriced: lines.filter((r) => linePrice(p, r).price === null).length,
    missing: lines.reduce((n, r) => n + r.missing, 0),
  };
}
