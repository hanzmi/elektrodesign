import type { Id, PanelDevice, Project } from '@ed/core';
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
  /** Jmenovitý proud zvolené vložky, A. */
  fuseA: number | null;
  /** V přívodu V+ je pojistková svorka (je potřeba, nebo ji uživatel zadal). */
  fitted: boolean;
  /** Největší vložka: co snese aktor i svorka, A. */
  fuseMaxA: number | null;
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
  const fuseA = pd.fuseA ?? null;
  return {
    supplyId: supply.id,
    supplyIds: group.map((x) => x.id),
    supplyMaxA,
    actuatorMaxA,
    fromChannels: !pd.inputMaxA && sum !== null,
    needed,
    fuseA,
    fitted: needed === true || fuseA !== null,
    fuseMaxA: actuatorMaxA === null ? null : Math.min(actuatorMaxA, FUSE_TERMINAL.maxA),
  };
}

export type DcFuseIssue =
  /** Pojistka je potřeba, ale nemá zadaný proud. */
  | 'dcFuseMissing'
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
  if (f.fuseA === null) return f.needed ? ['dcFuseMissing'] : [];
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
export const fuseDevice = (pd: PanelDevice): PanelDevice => ({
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
  ratedCurrentA: pd.fuseA ?? null,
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
  return [...own, ...own.filter((d) => d.fuseSlot && dcFuse(p, d)?.fitted).map(fuseDevice)];
}
