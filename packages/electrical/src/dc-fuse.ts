import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import type { Id, PanelDevice, Project } from '@ed/core';
import { ledChannelCount, ledSpan } from './connections';
import { type ItemOf, ledChannelLoads } from './led';
import { directSupply, isLedActuator, parallelSupplies } from './panel/supply';

/**
 * Řadová svorka s trubičkovou pojistkou 5×20 a kontrolkou 24 V DC: Klemsan PYK 4 SLD
 * (obj. č. 307299). Proud a šířka podle údajů prodejce výrobce; proud je nejvyšší pro svorku,
 * ne pro vložku.
 */
export const FUSE_TERMINAL = {
  type: 'PYK 4 SLD',
  fuse: '5×20',
  maxA: 10,
  voltageV: 24,
  widthMm: 8,
} as const;

export interface DcFuse {
  /** Zdroj 12/24 V, ze kterého je aktor napájený. */
  supplyId: Id;
  /** Všechny zdroje paralelního provozu (i `supplyId`). */
  supplyIds: Id[];
  /** Nejvyšší proud zdroje (výkon / napětí), A; null = chybí výkon nebo napětí. */
  supplyMaxA: number | null;
  /** Nejvyšší proud aktoru, A: zadaný celkový, jinak součet kanálů; null = nezadáno. */
  actuatorMaxA: number | null;
  /** `actuatorMaxA` je jen součet proudů kanálů. */
  fromChannels: boolean;
  /** Zdroj dá víc, než aktor snese, přívod je potřeba jistit; null = chybí údaje. */
  needed: boolean | null;
  /** Jmenovitý proud vložky, A: zadaný uživatelem, jinak vypočtený; null = chybí proud aktoru. */
  fuseA: number | null;
  /** `fuseA` je vypočtený. */
  auto: boolean;
  /** Počet kanálů, se kterými se počítá: s připojenými pásky, bez nich všechny. */
  channels: number;
  /** Pásky na aktoru ještě nejsou, `channels` jsou všechny kanály. */
  noStrips: boolean;
  /** Nejvyšší proud kanálu × `channels`, A (bez omezení svorkou a aktorem). */
  channelsA: number | null;
  /** V přívodu V+ je pojistková svorka (je potřeba, nebo ji uživatel zadal). */
  fitted: boolean;
  /** Největší vložka: co snese aktor i svorka, A. */
  fuseMaxA: number | null;
}

const MARKET_ITEMS = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));

/** Počet barev pásku podle vlastní položky projektu, jinak katalogu trhu. */
function stripColors(p: Project, deviceId: Id): number {
  const code = p.devices[deviceId]?.catalogCode ?? '';
  const own = p.catalogItems.find((i) => i.code === code) as CatalogItem | undefined;
  return ledChannelCount(own ?? MARKET_ITEMS.get(code) ?? null);
}

/** Kanály aktoru, na které jsou připojené pásky (RGB zabere tři…). */
function connectedChannels(p: Project, panelDeviceId: Id): Set<number> {
  const out = new Set<number>();
  for (const c of Object.values(p.connections)) {
    if (c.to.kind !== 'panelDevice' || c.to.panelDeviceId !== panelDeviceId) continue;
    const colors = c.to.more ? c.to.more.length + 1 : stripColors(p, c.deviceId);
    for (const ch of ledSpan(c.to, colors)) out.add(ch);
  }
  return out;
}

/** Jištění přívodu V+ ze zdroje do LED aktoru; null = není to LED aktor nebo nemá zdroj. */
export function dcFuse(p: Project, pd: PanelDevice): DcFuse | null {
  if (!isLedActuator(pd)) return null;
  const supply = directSupply(p, pd);
  if (!supply) return null;
  const { dcVoltageV } = supply;
  // paralelní zdroje dají součet proudů; neznámý výkon jednoho z nich = neznámý celek
  const group = parallelSupplies(p, supply);
  const powerW = group.every((x) => x.dcPowerW) ? group.reduce((n, x) => n + x.dcPowerW!, 0) : null;
  const supplyMaxA = powerW && dcVoltageV ? powerW / dcVoltageV : null;
  const sum = pd.channelMaxA && pd.channels ? pd.channelMaxA * pd.channels : null;
  const actuatorMaxA = pd.inputMaxA ?? sum;
  const needed =
    supplyMaxA === null || actuatorMaxA === null ? null : supplyMaxA > actuatorMaxA + 1e-6;
  const fuseMaxA = actuatorMaxA === null ? null : Math.min(actuatorMaxA, FUSE_TERMINAL.maxA);
  // vložka: nejvyšší proud kanálu × připojené kanály, ne víc, než snese aktor a svorka
  const used = connectedChannels(p, pd.id).size;
  const channels = used || (pd.channels ?? 0);
  const channelsA = pd.channelMaxA && channels ? pd.channelMaxA * channels : null;
  const autoA = fuseMaxA === null ? null : Math.min(channelsA ?? fuseMaxA, fuseMaxA);
  return {
    supplyId: supply.id,
    supplyIds: group.map((x) => x.id),
    supplyMaxA,
    actuatorMaxA,
    fromChannels: !pd.inputMaxA && sum !== null,
    needed,
    fuseA: pd.fuseA ?? autoA,
    auto: !pd.fuseA,
    channels,
    noStrips: used === 0,
    channelsA,
    fitted: needed === true || !!pd.fuseA,
    fuseMaxA,
  };
}

export type DcFuseIssue =
  /** Vložka je větší než nejvyšší proud aktoru. */
  | 'dcFuseOver'
  /** Vložka je větší, než snese pojistková svorka. */
  | 'dcFuseTerminal'
  /** Vložka je menší než proud připojených pásků. */
  | 'dcFuseUnder';

/** Proud všech pásků na aktoru, A (pásky bez údajů v součtu chybí). */
export const ledActuatorAmps = (p: Project, itemOf: ItemOf, panelDeviceId: Id): number =>
  ledChannelLoads(p, itemOf, panelDeviceId).reduce((n, l) => n + l.amps, 0);

export function dcFuseIssues(f: DcFuse, loadA: number): DcFuseIssue[] {
  if (!f.fitted || f.fuseA === null) return [];
  const out: DcFuseIssue[] = [];
  if (f.actuatorMaxA !== null && f.fuseA > f.actuatorMaxA + 1e-6) out.push('dcFuseOver');
  if (f.fuseA > FUSE_TERMINAL.maxA) out.push('dcFuseTerminal');
  if (loadA > f.fuseA + 1e-6) out.push('dcFuseUnder');
  return out;
}

const RAIL_PREFIX = 'fuse:';
/** Id pojistky aktoru mezi přístroji na liště. */
export const fuseRailId = (actuatorId: Id): Id => `${RAIL_PREFIX}${actuatorId}` as Id;
/** Aktor, kterému pojistka na liště patří; null = id není pojistka. */
export const fuseOwner = (id: string): Id | null =>
  id.startsWith(RAIL_PREFIX) ? (id.slice(RAIL_PREFIX.length) as Id) : null;

/** Pojistka jako přístroj pro lištu: jedno místo rastru (svorka je užší než modul). */
export const fuseDevice = (pd: PanelDevice, fuseA: number | null = null): PanelDevice => ({
  id: fuseRailId(pd.id),
  origin: pd.origin,
  locked: pd.locked,
  confidence: null,
  reason: null,
  review: null,
  panelId: pd.panelId,
  label: `F ${pd.label}`,
  kind: 'terminalBlock',
  characteristic: null,
  ratedCurrentA: fuseA,
  poles: null,
  phases: null,
  residualMa: null,
  rcdType: null,
  rcdId: null,
  channelType: null,
  channels: null,
  supplyId: null,
  busCurrentMa: null,
  modules: 1,
  slot: pd.fuseSlot ?? null,
  description: null,
  breakingKa: null,
  feederCable: null,
  note: null,
});

/** Vše, co zabírá místo na lištách rozvaděče: přístroje a na lištu přesunuté pojistky. */
export function railDevices(p: Project, panelId: Id): PanelDevice[] {
  const own = Object.values(p.panelDevices).filter((d) => d.panelId === panelId);
  return [
    ...own,
    ...own.flatMap((d) => {
      const f = d.fuseSlot ? dcFuse(p, d) : null;
      return f?.fitted ? [fuseDevice(d, f.fuseA)] : [];
    }),
  ];
}
