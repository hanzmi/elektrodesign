import { type Project, visualAssetIds } from '@ed/core';
import { stableStringify } from './stable-json';

/**
 * Pravidla historie záloh. Samotné uložení řeší aplikace, tady je jen to, co jde ověřit bez
 * prohlížeče: kdy zálohovat, co smí vypadnout a čím se dvě verze projektu liší.
 */
export type BackupReason =
  /** Průběžná záloha při práci. */
  | 'auto'
  /** Vytvořil uživatel; sama nikdy nezmizí. */
  | 'manual'
  /** Stav těsně před obnovou jiné zálohy. */
  | 'restore'
  /** Původní data, která tato verze aplikace neumí načíst. */
  | 'unreadable';

export interface BackupInfo {
  key: string;
  projectId: string;
  savedAt: string;
  reason: BackupReason;
}

export const BACKUP_INTERVAL_MS = 10 * 60_000;
const KEEP_AUTO = 10;
const KEEP_DAYS = 14;
const KEEP_RESTORE = 5;

const newestFirst = <T extends BackupInfo>(rows: readonly T[]) =>
  [...rows].sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0));

/** Je čas na další průběžnou zálohu projektu? Čas v budoucnosti (posunuté hodiny) nebrání. */
export function backupDue(rows: readonly BackupInfo[], projectId: string, now: Date): boolean {
  return !rows.some((r) => {
    const age = now.getTime() - Date.parse(r.savedAt);
    return (
      r.projectId === projectId && r.reason !== 'unreadable' && age >= 0 && age < BACKUP_INTERVAL_MS
    );
  });
}

/**
 * Zálohy, které smí vypadnout. Z průběžných zůstane posledních 10 a poslední z každého
 * ze 14 posledních dnů práce, ze stavů před obnovou 5. `tight` (plné úložiště) nechá
 * z průběžných jen tu nejnovější. Ruční zálohy a nečitelná data nevypadnou nikdy.
 */
export function backupsToDrop<T extends BackupInfo>(rows: readonly T[], tight = false): T[] {
  const drop: T[] = [];
  for (const projectId of new Set(rows.map((r) => r.projectId))) {
    const own = newestFirst(rows.filter((r) => r.projectId === projectId));
    const days = new Set<string>();
    own
      .filter((r) => r.reason === 'auto')
      .forEach((r, i) => {
        const day = r.savedAt.slice(0, 10);
        const daily = !days.has(day) && days.size < KEEP_DAYS;
        days.add(day);
        if (tight ? i > 0 : i >= KEEP_AUTO && !daily) drop.push(r);
      });
    drop.push(...own.filter((r) => r.reason === 'restore').slice(tight ? 1 : KEEP_RESTORE));
  }
  return drop;
}

/** Podklady a přílohy, na které projekt odkazuje. */
export function projectAssetIds(project: Project): string[] {
  const ids = [
    ...Object.values(project.floors).map((f) => f.underlay?.assetId),
    project.ifcModel?.assetId,
    ...visualAssetIds(project),
    ...(project.invoices ?? []).map((i) => i.attachment?.assetId),
    ...(project.diary ?? []).flatMap((e) => e.photos),
    ...(project.defects ?? []).flatMap((x) => x.photos),
    ...(project.tenders ?? []).flatMap((x) => x.bids.map((b) => b.attachment?.assetId)),
    ...(project.contracts ?? []).map((c) => c.attachment?.assetId),
  ];
  return [...new Set(ids.filter((id): id is string => !!id))];
}

/** Použité podklady; ostatní (např. po kroku zpět) se do souboru ani zálohy neukládají. */
export function usedAssets(
  project: Project,
  assets: Readonly<Record<string, Uint8Array>>,
): Record<string, Uint8Array> {
  return Object.fromEntries(
    projectAssetIds(project).flatMap((id) => (assets[id] ? [[id, assets[id]]] : [])),
  );
}

export const DIFF_GROUPS = [
  'building',
  'devices',
  'panels',
  'links',
  'knx',
  'routes',
  'network',
  'catalog',
  'records',
  'settings',
] as const;
export type DiffGroup = (typeof DIFF_GROUPS)[number];

/** Nové pole projektu sem musí přibýt, jinak neprojde typová kontrola. */
export const GROUP_OF: Record<Exclude<keyof Project, 'id' | 'schemaVersion'>, DiffGroup> = {
  floors: 'building',
  floorOrder: 'building',
  wallNodes: 'building',
  walls: 'building',
  openings: 'building',
  rooms: 'building',
  equipment: 'building',
  protectionZones: 'building',
  passages: 'building',
  units: 'building',
  serviceSettings: 'settings',
  heat: 'settings',
  energy: 'settings',
  earthing: 'settings',
  earthwork: 'settings',
  pipework: 'building',
  radon: 'building',
  ifcModel: 'building',
  visual: 'building',
  buildPlan: 'building',
  plot: 'building',
  georef: 'building',
  drawings: 'building',
  foundation: 'building',
  roofs: 'building',
  constructions: 'building',
  stairs: 'building',
  devices: 'devices',
  assemblies: 'devices',
  panels: 'panels',
  panelDevices: 'panels',
  circuits: 'panels',
  circuitLabels: 'panels',
  connections: 'links',
  controlLinks: 'links',
  portLinks: 'links',
  rackLinks: 'network',
  vlans: 'network',
  netAddresses: 'network',
  alarmUnits: 'network',
  alarmPartitions: 'network',
  alarmZones: 'network',
  alarmLinks: 'network',
  knxFunctions: 'knx',
  photometries: 'devices',
  busLines: 'knx',
  busMembers: 'knx',
  groupAddresses: 'knx',
  groupAddressScheme: 'settings',
  knxScheme: 'settings',
  routes: 'routes',
  routeNodes: 'routes',
  routeEdges: 'routes',
  cables: 'routes',
  racks: 'network',
  rackDevices: 'network',
  catalogItems: 'catalog',
  importProfiles: 'catalog',
  materialPricesCzk: 'catalog',
  priceInfo: 'catalog',
  costSettings: 'settings',
  costItems: 'catalog',
  offers: 'catalog',
  procurement: 'catalog',
  costStatuses: 'settings',
  diary: 'records',
  site: 'records',
  inspections: 'records',
  siteCosts: 'records',
  siteStages: 'records',
  tenders: 'records',
  contracts: 'records',
  contacts: 'records',
  defects: 'records',
  care: 'records',
  meters: 'records',
  invoices: 'records',
  name: 'settings',
  rulesProfile: 'settings',
  network: 'settings',
  voltageV: 'settings',
  mainBreakerA: 'settings',
  installMode: 'settings',
  rulesOverrides: 'settings',
  lowVoltage: 'settings',
  cableReserves: 'settings',
  autoRoute: 'settings',
  ledMaxDropPct: 'settings',
  stripSpecs: 'settings',
  masonrySpecs: 'settings',
  cableSizing: 'settings',
  loads: 'settings',
  protection: 'settings',
  protectionDefaults: 'settings',
  routingWeights: 'settings',
  placementDefaults: 'settings',
};

export interface ProjectDiff {
  group: DiffGroup;
  added: number;
  removed: number;
  changed: number;
}

function entries(group: DiffGroup, key: string, value: unknown): [string, string][] {
  if (value === undefined) return [];
  // pořadí podlaží a nastavení se mění jako celek
  if (group === 'settings' || key === 'floorOrder' || typeof value !== 'object' || !value)
    return [[key, stableStringify(value)]];
  const rows: [string, unknown][] = Array.isArray(value)
    ? value.map((v: { id?: string; code?: string }, i) => [v?.id ?? v?.code ?? String(i), v])
    : Object.entries(value);
  return rows.map(([id, v]) => [key + '/' + id, stableStringify(v)]);
}

/** Rozdíl dvou verzí projektu po skupinách. Prázdný výsledek = shodný obsah včetně vazeb. */
export function compareProjects(before: Project, after: Project): ProjectDiff[] {
  const collect = (p: Project) => {
    const groups = new Map<DiffGroup, Map<string, string>>();
    for (const [key, group] of Object.entries(GROUP_OF)) {
      const target = groups.get(group) ?? new Map<string, string>();
      for (const [id, v] of entries(group, key, p[key as keyof Project])) target.set(id, v);
      groups.set(group, target);
    }
    return groups;
  };
  const [a, b] = [collect(before), collect(after)];
  return DIFF_GROUPS.flatMap((group) => {
    const [from, to] = [a.get(group)!, b.get(group)!];
    const added = [...to.keys()].filter((k) => !from.has(k)).length;
    const removed = [...from.keys()].filter((k) => !to.has(k)).length;
    const changed = [...to].filter(([k, v]) => from.has(k) && from.get(k) !== v).length;
    return added || removed || changed ? [{ group, added, removed, changed }] : [];
  });
}
