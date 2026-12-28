import { dcFuse } from './dc-fuse';
import {
  type Catalog,
  type CatalogItem,
  LEGACY_CATALOG_CODES,
  catalogItemSchema,
} from '@ed/catalog';
import type { ActuatorChannelType, Id, PanelDeviceKind, Project } from '@ed/core';
import { resolveDevice } from '@ed/geometry';
import { summarizeCables, type CableTable, type CableTotal } from './routing/table';

/** Řádek soupisu prvků (C8). `item` null = kód, který katalog ani projekt nezná. */
export interface BomDeviceRow {
  code: string;
  item: CatalogItem | null;
  count: number;
  /** LED pásky se objednávají v metrech: součet zadaných délek, m; null = položka na kusy. */
  lengthM: number | null;
  /** Pásky bez zadané délky (v součtu chybí). */
  missingLength: number;
}

export interface BomFrameRow {
  /** Počet míst rámečku. */
  slots: number;
  orientation: 'horizontal' | 'vertical';
  /** Výrobce a řada prvního člena (rámeček se objednává k řadě). */
  manufacturer: string | null;
  series: string | null;
  count: number;
}

export interface BomBoxRow {
  boxType: string | null;
  count: number;
}

/** Přístroje rozvaděčů se stejnými parametry (M3a); označení pro dohledání v rozvaděči. */
export interface BomPanelDeviceRow {
  kind: PanelDeviceKind;
  characteristic: string | null;
  ratedCurrentA: number | null;
  poles: number | null;
  residualMa: number | null;
  rcdType: string | null;
  channelType: ActuatorChannelType | null;
  channels: number | null;
  /** Výrobek z katalogu DIN; různé modely stejných parametrů jsou samostatné řádky. */
  modelCode?: string;
  /** Zdroj 12/24 V DC. */
  dcVoltageV?: number;
  dcPowerW?: number;
  /** Pojistková svorka v přívodu LED aktoru (`FUSE_TERMINAL`); `ratedCurrentA` = vložka. */
  fuseTerminal?: true;
  /** RP/FA01, RP/FA02… */
  labels: string[];
  count: number;
}

export interface BillOfMaterials {
  devices: BomDeviceRow[];
  frames: BomFrameRow[];
  boxes: BomBoxRow[];
  panelDevices: BomPanelDeviceRow[];
  /** Kabely v metrech podle typu (z kabelové tabulky, M4 C10); prázdné bez tabulky. */
  sleeveMm: number;
  cables: CableTotal[];
}

/** Pořadí v soupisu = pořadí v rozvaděči (SPEC Modul 5, automatické rozložení bod 2). */
const KIND_ORDER: Record<PanelDeviceKind, number> = {
  meter: 0,
  spd: 1,
  mainSwitch: 2,
  rcd: 3,
  rcbo: 4,
  breaker: 5,
  fuseSwitch: 6,
  afdd: 7,
  contactor: 8,
  relay: 9,
  timer: 10,
  voltageRelay: 11,
  socketDin: 12,
  transformer: 13,
  dcSupply: 14,
  knxPsu: 15,
  knxCoupler: 16,
  knxIp: 17,
  knxUsb: 18,
  knxLogic: 19,
  knxGateway: 20,
  knxActuator: 21,
  knxBinaryInput: 22,
  terminalN: 23,
  terminalPe: 24,
  terminalBlock: 25,
};

/** Podíl jedné entity na řádku soupisu. */
export interface BomSource {
  /** Entita, která řádek tvoří (prvek, rámeček, přístroj v rozvaděči). */
  id: Id;
  /** Prvek, u kterého je vidět ve výkresu. */
  deviceId: Id;
  qty: number;
  missing?: number;
  label?: string;
}
export type Locate = (key: string, source: BomSource) => void;

function panelDeviceRows(
  project: Project,
  onFloor: (floorId: Id) => boolean,
  scope?: ReadonlySet<Id>,
  locate?: Locate,
): BomPanelDeviceRow[] {
  const rows = new Map<string, BomPanelDeviceRow>();
  for (const pd of Object.values(project.panelDevices)) {
    const panel = project.panels[pd.panelId];
    const floorId = panel ? project.devices[panel.deviceId]?.floorId : undefined;
    if (!panel || (scope && !scope.has(panel.deviceId)) || !floorId || !onFloor(floorId)) continue;
    const params = {
      kind: pd.kind,
      characteristic: pd.characteristic,
      ratedCurrentA: pd.ratedCurrentA,
      poles: pd.poles,
      residualMa: pd.residualMa,
      rcdType: pd.rcdType,
      channelType: pd.channelType,
      channels: pd.channels,
      ...(pd.dcVoltageV ? { dcVoltageV: pd.dcVoltageV } : {}),
      ...(pd.dcPowerW ? { dcPowerW: pd.dcPowerW } : {}),
      ...(pd.modelCode ? { modelCode: pd.modelCode } : {}),
    };
    const add = (item: Omit<BomPanelDeviceRow, 'labels' | 'count'>, label: string) => {
      const key = JSON.stringify(item);
      locate?.('panel:' + key, {
        id: pd.id,
        deviceId: panel.deviceId,
        qty: 1,
        label: `${panel.label}/${label}`,
      });
      const row = rows.get(key) ?? { ...item, labels: [], count: 0 };
      row.labels.push(`${panel.label}/${label}`);
      row.count += 1;
      rows.set(key, row);
    };
    add(params, pd.label);
    const fuse = dcFuse(project, pd);
    if (fuse?.fitted)
      add(
        {
          kind: 'terminalBlock',
          characteristic: null,
          ratedCurrentA: fuse.fuseA,
          poles: null,
          residualMa: null,
          rcdType: null,
          channelType: null,
          channels: null,
          fuseTerminal: true,
        },
        `F ${pd.label}`,
      );
  }
  for (const r of rows.values())
    r.labels.sort((a, b) => a.localeCompare(b, 'cs', { numeric: true }));
  return [...rows.values()].sort(
    (a, b) =>
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      (a.ratedCurrentA ?? 0) - (b.ratedCurrentA ?? 0) ||
      a.labels[0]!.localeCompare(b.labels[0]!, 'cs', { numeric: true }),
  );
}

/** Katalog trhu + vlastní položky projektu (vlastní mají přednost). */
export function projectCatalogItems(
  project: Pick<Project, 'catalogItems'>,
  base: Catalog,
): Map<string, CatalogItem> {
  const map = new Map(base.items.map((i) => [i.code, i]));
  // staré kódy (katalog podle výrobců) ukazují na obecnou položku
  for (const [old, code] of Object.entries(LEGACY_CATALOG_CODES)) {
    const item = map.get(code);
    if (item && !map.has(old)) map.set(old, { ...item, code: old });
  }
  for (const raw of project.catalogItems) {
    const parsed = catalogItemSchema.safeParse(raw);
    if (parsed.success) map.set(parsed.data.code, parsed.data);
  }
  return map;
}

const CATEGORY_ORDER: Record<CatalogItem['category'], number> = {
  socket: 0,
  socket400: 1,
  fixedOutlet: 2,
  switch: 3,
  knxPushbutton: 4,
  luminaire: 5,
  blind: 6,
  windowContact: 7,
  knxSensor: 8,
  knxModule: 8.5,
  panel: 9,
  other: 10,
  dataOutlet: 11,
  tvOutlet: 12,
  wifiAp: 13,
  camera: 14,
  ezsDetector: 15,
  ezsContact: 16,
  ezsKeypad: 17,
  ezsSiren: 18,
  rack: 19,
  access: 14.5,
  alarmPanel: 14.8,
};

/**
 * Soupis prvků (C8): počty položek, rámečky podle počtu míst a řady, krabice pro nástěnné
 * prvky (jedna na místo; na sádrokartonové stěně krabice do SDK z nastavení projektu).
 * `floorIds` omezí soupis na podlaží; bez něj celý projekt.
 */
export function billOfMaterials(
  project: Project,
  catalog: Catalog,
  floorIds?: readonly Id[],
  cables?: CableTable,
  scope?: ReadonlySet<Id>,
  locate?: Locate,
): BillOfMaterials {
  const items = projectCatalogItems(project, catalog);
  const onFloor = (floorId: Id) => !floorIds || floorIds.includes(floorId);
  const devices = Object.values(project.devices).filter(
    (d) => onFloor(d.floorId) && (!scope || scope.has(d.id)),
  );

  const deviceRows = deviceQuantities(devices, (code) => items.get(code) ?? null, locate);
  deviceRows.sort(
    (a, b) =>
      (a.item ? CATEGORY_ORDER[a.item.category] : 99) -
        (b.item ? CATEGORY_ORDER[b.item.category] : 99) ||
      (a.item?.name ?? a.code).localeCompare(b.item?.name ?? b.code, 'cs') ||
      a.code.localeCompare(b.code),
  );

  const frames = new Map<string, BomFrameRow>();
  for (const a of Object.values(project.assemblies)) {
    if (!onFloor(a.floorId)) continue;
    if (scope && !scope.has(a.members[0]!)) continue;
    const first = project.devices[a.members[0]!];
    const item = first ? items.get(first.catalogCode) : undefined;
    const row: BomFrameRow = {
      slots: a.members.reduce(
        (s, m) => s + (items.get(project.devices[m]?.catalogCode ?? '')?.frameSlots ?? 1),
        0,
      ),
      orientation: a.orientation,
      manufacturer: item?.manufacturer ?? null,
      series: item?.series ?? null,
      count: 0,
    };
    const key = JSON.stringify([row.slots, row.orientation, row.manufacturer, row.series]);
    const prev = frames.get(key) ?? row;
    prev.count += 1;
    frames.set(key, prev);
    if (first) locate?.('frame:' + key, { id: a.id, deviceId: first.id, qty: 1 });
  }

  const boxes = new Map<string | null, number>();
  for (const d of devices) {
    if (d.mounting !== 'wall') continue;
    const item = items.get(d.catalogCode);
    const pose = resolveDevice(project, d)?.pose;
    const wall = pose?.wallId ? project.walls[pose.wallId] : undefined;
    const box =
      item?.boxType ??
      (wall?.type === 'drywall'
        ? project.placementDefaults.drywallBoxType
        : project.placementDefaults.boxType);
    const slots = item?.frameSlots ?? 1;
    locate?.('box:' + JSON.stringify(box), { id: d.id, deviceId: d.id, qty: slots });
    boxes.set(box, (boxes.get(box) ?? 0) + slots);
  }

  let sleeveMm = 0;
  if (cables)
    for (const cable of cables.rows) {
      if (!scope || scope.has(cable.deviceId)) {
        const source = { id: cable.deviceId, deviceId: cable.deviceId };
        locate?.('cable:' + JSON.stringify(cable.cableType), {
          ...source,
          qty: (cable.lengthMm ?? 0) / 1000,
          missing: cable.lengthMm === null ? 1 : 0,
        });
        if (cable.sleeveMm) {
          sleeveMm += cable.sleeveMm;
          locate?.('cable:sleeve', { ...source, qty: cable.sleeveMm / 1000 });
        }
      }
    }
  return {
    sleeveMm: Math.round(sleeveMm),
    devices: deviceRows,
    frames: [...frames.values()].sort(
      (a, b) => a.slots - b.slots || a.orientation.localeCompare(b.orientation),
    ),
    boxes: [...boxes].map(([boxType, count]) => ({ boxType, count })),
    panelDevices: panelDeviceRows(project, onFloor, scope, locate),
    cables:
      scope && cables
        ? summarizeCables(cables.rows.filter((r) => scope.has(r.deviceId))).totals
        : (cables?.totals ?? []),
  };
}

export function deviceQuantities(
  devices: readonly Project['devices'][Id][],
  itemOf: (code: string) => CatalogItem | null,
  locate?: Locate,
) {
  const counts = new Map<string, number>();
  const strips = new Map<string, { m: number; missing: number }>();
  for (const d of devices) {
    counts.set(d.catalogCode, (counts.get(d.catalogCode) ?? 0) + 1);
    const strip = itemOf(d.catalogCode)?.led?.role === 'strip';
    if (strip) {
      const s = strips.get(d.catalogCode) ?? { m: 0, missing: 0 };
      strips.set(d.catalogCode, s);
      if (d.led?.lengthM) s.m += d.led.lengthM;
      else s.missing += 1;
    }
    locate?.('device:' + d.catalogCode, {
      id: d.id,
      deviceId: d.id,
      qty: strip ? (d.led?.lengthM ?? 0) : 1,
      missing: strip && !d.led?.lengthM ? 1 : 0,
    });
  }
  const deviceRows = [...counts].map(([code, count]) => ({
    code,
    item: itemOf(code) ?? null,
    count,
    // součet desetinných délek bez zbytku po plovoucí čárce
    lengthM: strips.has(code) ? Math.round(strips.get(code)!.m * 1000) / 1000 : null,
    missingLength: strips.get(code)?.missing ?? 0,
  }));
  return deviceRows;
}
