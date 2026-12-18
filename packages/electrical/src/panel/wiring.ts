import { dcFuse } from '../dc-fuse';
import type { Id, LinePhase, PanelDevice, Project } from '@ed/core';
import { circuitAt } from '../wiring-commands';
import type { CircuitRow } from './circuits';
import { defaultModules, fuseRailId } from './layout';
import {
  channelBreaker,
  channelGroups,
  channelSupply,
  directSupply,
  isBlindActuator,
  isLedActuator,
  isMainsPsu,
  parallelSupplies,
  type PanelBus,
  panelBuses,
  supplyBreaker,
} from './supply';

/**
 * Zapojení přístrojů v rozvaděči pro čelní pohled: kdo koho napájí a kam vedou vývody.
 * Logické vazby; geometrii (vodiče, propojky) kreslí UI podle poloh na liště.
 */

export type PanelLinkKind =
  /** Hřebenová propojka: jistič leží hned za svým chráničem na téže liště. */
  | 'busbar'
  /** Vodič mezi přístroji. */
  | 'wire'
  /** Napájení KNX aktoru nebo zdroje 12/24 V z jističe. */
  | 'supply'
  /** Vodiče V+ a GND ze zdroje 12/24 V do LED aktoru. */
  | 'dc'
  /** Propojení V+ a GND zdrojů 12/24 V v paralelním provozu. */
  | 'dcParallel';

export interface PanelLink {
  /** null = přívod do rozvaděče. */
  from: Id | null;
  to: Id;
  kind: PanelLinkKind;
  /** Žaluziový aktor: kanály, jejichž společné L vodič napájí (skupina); bez něj napájení aktoru. */
  channels?: number[];
}

export interface PanelOutput {
  panelDeviceId: Id;
  circuit: string;
  devices: number;
  rooms: string[];
  cable: string | null;
}

/** Skupina svorek, na které končí jeden odcházející kabel (svorkovnice nahoře ve skříni). */
export interface TerminalGroup {
  panelDeviceId: Id;
  channel: number;
  circuit: string;
  /** Popisek skupiny: `FA01`, při více kabelech z vývodu `FA01.1`, `FA01.2`. */
  label: string;
  cable: string | null;
  /** Svorky v pořadí L/L1–L3, N, další žíly, PE; u žaluzie BK, BN, N, PE. */
  conductors: string[];
  /**
   * N a PE kabelu končí na řadové svorce: N z ní vede vodičem na přípojnici, PE přes nosnou DIN
   * lištu; jinak jdou žíly kabelu přímo na přípojnice.
   */
  ownNPe: boolean;
  /** Kanály barev LED pásku v pořadí žil (první žíla je společný plus); jen u více barev. */
  ledChannels?: number[];
  /** Zvolený druh svorky – viz `terminalBlock`. */
  block: TerminalBlockKind;
  /**
   * Kam vede N vývodu: `main` = hlavní N přípojnice, id chrániče = N svorkovnice za tímto
   * chráničem (N musí procházet chráničem, který obvod chrání), `device` = N svorka přístroje
   * (jistič s chráničem).
   */
  nBar: NBarRef;
  /** Žaluziový aktor: jistič skupiny kanálu (jeho svorka N u RCBO). */
  supplyId?: Id;
}

export type NBarRef = Id | 'main' | 'device';

/** N přípojnice v rozvaděči a počet N vodičů, které z ní vedou (vývody, na hlavní i chrániče). */
export interface NBar {
  id: Id | 'main';
  label: string;
  count: number;
}

/**
 * `lnpe` = patrová instalační svorka L/N/PE s propojením N a PE (např. Weidmüller AITB 2,5 BB
 * NL-PE), jedna na kabel; `feedThrough` = průchozí svorka na každou fázovou a další žílu,
 * N a PE na můstky.
 */
/** `fuse` = pojistková svorka v přívodu V+ LED aktoru (`FUSE_TERMINAL`). */
export type TerminalBlockKind = 'lnpe' | 'feedThrough' | 'fuse';

/** Strany pojistkové svorky: od zdroje a k aktoru. */
export const FUSE_IN = 'V+';
export const FUSE_OUT = 'V+F';

export interface FuseGroup extends TerminalGroup {
  supplyIds: Id[];
  /** Pojistka na liště přístrojů (`fuseRailId`); null = mezi řadovými svorkami. */
  railId: Id | null;
  /** Jmenovitý proud vložky, A; null = nezadáno. */
  fuseA: number | null;
}

/**
 * Řadové svorky skupiny zleva doprava; každá je seznam žil v jejích patrech odshora. Patrová
 * svorka nese poslední spínanou žílu s N a PE, zbylé žíly mají průchozí svorku. Pětižilový 3F kabel
 * má stejnou svorku s L1, N a PE a vedle ní dvoupatrovou svorku pro zbylé fáze L2 a L3.
 */
export function terminalBodies(
  g: Pick<TerminalGroup, 'conductors' | 'ownNPe' | 'block'>,
): string[][] {
  if (g.block === 'fuse') return [[...g.conductors]];
  const live = g.conductors.filter((c) => c !== 'N' && c !== 'PE');
  if (g.block === 'lnpe') {
    if (live.join(',') === 'L1,L2,L3')
      return [
        ['L1', 'N', 'PE'],
        ['L2', 'L3'],
      ];
    // náhradní žíly (číslované) do patrové svorky nepatří
    const main = live.filter((c) => !/^\d+$/.test(c)).at(-1)!;
    return [...live.filter((c) => c !== main).map((c) => [c]), [main, 'N', 'PE']];
  }
  return (g.ownNPe ? g.conductors : live).map((c) => [c]);
}

/** Největší průřez žíly patrové svorky L/N/PE (AITB 2,5: 4 mm² dle údaje výrobce). */
export const LNPE_MAX_MM2 = 4;

/** Průřez žíly z označení kabelu (`CYKY-J 3×2,5` → 2.5), null = neznámý. */
export function cableCrossSection(cableType: string | null): number | null {
  const m = cableType?.match(/\d+\s*[×x]\s*(\d+(?:[,.]\d+)?)/);
  return m ? Number(m[1]!.replace(',', '.')) : null;
}

/** Automatický výběr svorky pro kabel: L/N/PE do `LNPE_MAX_MM2` → patrová svorka. */
export function terminalBlock(conductors: string[], cableType: string | null): TerminalBlockKind {
  const mm2 = cableCrossSection(cableType);
  return /^(L|L1,L2,L3),N,PE$/.test(conductors.join(',')) && (mm2 === null || mm2 <= LNPE_MAX_MM2)
    ? 'lnpe'
    : 'feedThrough';
}

/**
 * Žíly kabelu podle označení (`CYKY-J 3×2,5`: počet žil, J = s ochranným vodičem, O = bez)
 * a podle toho, zda je obvod třífázový. Neznámý typ → L, N, PE (L1–L3, N, PE u 3f).
 */
export function cableConductors(cableType: string | null, threePhase: boolean): string[] {
  const phases = threePhase ? ['L1', 'L2', 'L3'] : ['L'];
  const m = cableType?.match(/-([JO])\s*(\d+)\s*[×x]/i);
  const pe = m ? m[1]!.toUpperCase() === 'J' : true;
  const cores = m ? Number(m[2]) : phases.length + 2;
  const rest = cores - phases.length - (pe ? 1 : 0);
  const out = [...phases];
  if (rest >= 1) out.push('N');
  for (let i = 1; i < rest; i++) out.push(String(i));
  if (pe) out.push('PE');
  return out;
}

/**
 * Žíly kabelu od žaluziového kanálu k motoru: černá a hnědá = dva spínané směry, modrá N,
 * zelenožlutá PE (kódy barev dle ČSN EN 60445). Který směr je nahoru, určuje až motor.
 * Kabel s jiným počtem žil než J se 4 a více žilami → null (použije se obecné pravidlo).
 */
export function blindConductors(cableType: string | null): string[] | null {
  const m = cableType?.match(/-([JO])\s*(\d+)\s*[×x]/i);
  if (m && (m[1]!.toUpperCase() !== 'J' || Number(m[2]) < 4)) return null;
  const spare = m ? Number(m[2]) - 4 : 0;
  return ['BK', 'BN', 'N', ...Array.from({ length: spare }, (_, i) => String(i + 1)), 'PE'];
}

/** Kanály s malým napětím na výstupu: žíly nejsou L ani N a na přípojnici N nepatří. */
const LOW_VOLTAGE_CHANNELS: readonly (string | null)[] = ['blindDc', 'ledCv', 'ledCc', 'analog'];

/**
 * Žíly kabelu malého napětí: očíslované, význam určuje aktor; neznámý kabel = společný vodič
 * a jeden na kanál (RGB pásek 4 žíly).
 */
export function lowVoltageConductors(cableType: string | null, channels = 1): string[] {
  const m = cableType?.match(/-([JO])\s*(\d+)\s*[×x]/i);
  const pe = m?.[1]!.toUpperCase() === 'J';
  const n = m ? Number(m[2]) - (pe ? 1 : 0) : channels + 1;
  return [...Array.from({ length: n }, (_, i) => String(i + 1)), ...(pe ? ['PE'] : [])];
}

export interface PanelWiring {
  /**
   * Přívodní svorky: `source` = vývod nadřazeného rozvaděče (`RH/FA30`), null = přívod zvenku.
   * Žíly podle pólů přívodního jističe, hlavního vypínače nebo elektroměru; bez údaje L1–L3, N, PE.
   */
  incoming: {
    source: string | null;
    conductors: string[];
    /** PEN přívodu se v rozvaděči dělí na N a PE (hlavní rozvaděč v síti TN-C / TN-C-S). */
    penSplit: boolean;
    /** V rozvaděči je hlavní ochranná přípojnice (MET) – hlavní rozvaděč. */
    met: boolean;
  };
  links: PanelLink[];
  /** Fáze přívodu každého přístroje rozvaděče (`supplyPhases`); prázdné = nejde určit. */
  phases: Record<Id, LinePhase[]>;
  /** Počet kusů svorek podle druhu (`ll` = dvoupatrová pro L2 a L3, `feedThrough` = počet průchozích svorek). */
  blocks: Record<TerminalBlockKind | 'll', number>;
  /** N přípojnice: hlavní a za každým chráničem, s počtem všech připojených N vodičů včetně přívodu. */
  nBars: NBar[];
  /** Vstupní N chráničů a RCBO: z hlavní N přípojnice, u RCBO pod chráničem z jeho N přípojnice. */
  neutralFeeds: { id: Id; bar: Id | 'main' }[];
  /** N zdrojů KNX a 12/24 V za jejich jističem. */
  supplyNeutrals: { id: Id; bar: NBarRef; breakerId: Id }[];
  /** Zdroje KNX s jističem: jejich PE vede z PE přípojnice. */
  supplyEarths: Id[];
  /** Přístroje propojené sběrnicí KNX, po liniích. */
  buses: PanelBus[];
  /**
   * Počet vodičů přímo na PE přípojnici: přívod (PE nebo PEN), propojka na N (rozdělení PEN),
   * MET a vývody, jejichž PE nejde DIN lištou.
   */
  peCount: number;
  /** Počet ochranných vodičů na řadových svorkách, které PE předávají DIN liště. */
  peRail: number;
  /** Svorkovnice vývodů zleva doprava podle polohy přístrojů na liště. */
  terminals: TerminalGroup[];
  /** Pojistkové svorky v přívodech V+ LED aktorů (`dcFuse`). */
  fuses: FuseGroup[];
  /** Obsazené vývody (obvody s prvky), v pořadí tabulky obvodů. */
  outputs: PanelOutput[];
}

const byLabel = (a: PanelDevice, b: PanelDevice) =>
  a.label.localeCompare(b.label, 'cs', { numeric: true }) || (a.id < b.id ? -1 : 1);
const width = (pd: PanelDevice) => Math.max(1, Math.ceil(defaultModules(pd)));

/**
 * Fáze, které do přístroje vedou: zadané na přístroji, jinak fáze jeho obvodu, tři a víc pólů = celé
 * 3F, jinak fáze jednofázového chrániče nad ním; aktor podle jističe, který ho napájí.
 * Prázdné = nezadáno (fázi nehádáme).
 */
export function supplyPhases(p: Project, pd: PanelDevice): LinePhase[] {
  if (pd.phases?.length) return [...pd.phases];
  // na přívodu: bez zadaných pólů podle přívodu rozvaděče (výchozí přívod je třífázový)
  if (pd.poles === null && (INCOMING_KINDS as readonly string[]).includes(pd.kind)) {
    const { feed, threePhase } = incomingSupply(p, pd.panelId);
    return threePhase ? ['L1', 'L2', 'L3'] : feed ? supplyPhases(p, feed) : [];
  }
  if (isLedActuator(pd)) return [];
  if (pd.kind === 'knxActuator' || isMainsPsu(pd)) {
    const supply = directSupply(p, pd);
    return supply ? supplyPhases(p, supply) : [];
  }
  const circuit =
    pd.kind === 'breaker' || pd.kind === 'rcbo' ? circuitAt(p, pd.id, 1)?.phase : null;
  if (circuit === '3f' || (!circuit && (pd.poles ?? 0) >= 3)) return ['L1', 'L2', 'L3'];
  if (circuit) return [circuit];
  const rcd = pd.rcdId ? p.panelDevices[pd.rcdId] : undefined;
  return rcd?.phases?.length === 1 ? [...rcd.phases] : [];
}

/** Přístroje přímo na přívodu rozvaděče. */
const INCOMING_KINDS = ['mainSwitch', 'meter', 'spd'] as const;

/** Vývod nadřazeného rozvaděče a počet fází přívodu: podle něj, hlavního vypínače, elektroměru. */
function incomingSupply(p: Project, panelId: Id) {
  const panel = p.panels[panelId];
  const feed = panel?.feedDeviceId ? p.panelDevices[panel.feedDeviceId] : undefined;
  const own = Object.values(p.panelDevices).filter((d) => d.panelId === panelId);
  const known = (kind: PanelDevice['kind']) =>
    own.filter((d) => d.kind === kind && d.poles !== null).sort(byLabel)[0]?.poles;
  const poles = feed?.poles ?? known('mainSwitch') ?? known('meter') ?? null;
  return { feed, threePhase: poles === null || poles >= 3 };
}

export function panelWiring(p: Project, panelId: Id, rows: readonly CircuitRow[]): PanelWiring {
  const all = Object.values(p.panelDevices)
    .filter((d) => d.panelId === panelId)
    .sort(byLabel);
  const of = (kind: PanelDevice['kind']) => all.filter((d) => d.kind === kind);
  const links: PanelLink[] = [];

  // vstupní řetěz v sérii: přívod → elektroměr → hlavní vypínač
  let head: Id | null = null;
  for (const pd of [...of('meter'), ...of('mainSwitch')]) {
    links.push({ from: head, to: pd.id, kind: 'wire' });
    head = pd.id;
  }

  // větve z hlavního vypínače (nebo přímo z přívodu)
  const rcdIds = new Set(of('rcd').map((d) => d.id));
  const standalone = [...of('rcbo'), ...of('breaker')].filter(
    (b) => !b.rcdId || !rcdIds.has(b.rcdId),
  );
  for (const pd of [...of('spd'), ...of('rcd'), ...standalone])
    links.push({ from: head, to: pd.id, kind: 'wire' });

  // jističe pod chráničem: propojkou, pokud leží souvisle hned za ním na téže liště
  for (const rcd of of('rcd')) {
    const group = of('breaker').filter((b) => b.rcdId === rcd.id);
    const bridged = new Set<Id>();
    if (rcd.slot) {
      let cursor = rcd.slot.index + width(rcd);
      const sameRow = group
        .filter((b) => b.slot && b.slot.row === rcd.slot!.row)
        .sort((a, b) => a.slot!.index - b.slot!.index);
      for (const b of sameRow) {
        if (b.slot!.index !== cursor) break;
        bridged.add(b.id);
        cursor += width(b);
      }
    }
    for (const b of group)
      links.push({ from: rcd.id, to: b.id, kind: bridged.has(b.id) ? 'busbar' : 'wire' });
    // jistič s chráničem potřebuje i N, proto vede z chrániče vodiči
    for (const b of of('rcbo').filter((b) => b.rcdId === rcd.id))
      links.push({ from: rcd.id, to: b.id, kind: 'wire' });
  }

  // napájení KNX aktorů a zdrojů 12/24 V; LED aktory ze zdroje
  for (const pd of [...of('knxActuator'), ...all.filter(isMainsPsu)]) {
    if (isBlindActuator(pd)) {
      // žaluziový aktor: elektronika (L a N dole) z jističe aktoru, společné L kanálů z jističe
      // každého kanálu
      const own = directSupply(p, pd);
      if (own?.panelId === panelId) links.push({ from: own.id, to: pd.id, kind: 'supply' });
      for (const g of channelGroups(p, pd))
        if (g.supply?.panelId === panelId)
          links.push({ from: g.supply.id, to: pd.id, kind: 'supply', channels: g.channels });
      continue;
    }
    const s = directSupply(p, pd);
    if (s?.panelId === panelId)
      links.push({ from: s.id, to: pd.id, kind: s.kind === 'dcSupply' ? 'dc' : 'supply' });
  }

  // paralelní zdroje se propojí do řetězu V+ a GND
  for (const pd of of('dcSupply')) {
    const group = parallelSupplies(p, pd);
    const i = group.findIndex((x) => x.id === pd.id);
    if (i > 0) links.push({ from: group[i - 1]!.id, to: pd.id, kind: 'dcParallel' });
  }

  const outputs = rows
    .filter((r) => r.deviceIds.length > 0)
    .map((r) => ({
      panelDeviceId: r.panelDeviceId,
      circuit: r.circuit,
      devices: r.deviceIds.length,
      rooms: [...r.rooms],
      cable: r.cableTypes.length ? r.cableTypes.join(', ') : null,
    }));
  const rcdSet = new Set(of('rcd').map((d) => d.id));
  const nBarOf = (id: Id, channel = 1): NBarRef => {
    // N vývodů aktoru patří k chrániči jističe, který kanál napájí
    const own = p.panelDevices[id];
    const pd =
      own?.kind === 'knxActuator'
        ? (channelBreaker(p, own, channel) ?? own)
        : own && isMainsPsu(own)
          ? (supplyBreaker(p, own) ?? own)
          : own;
    if (pd?.kind === 'rcbo') return 'device';
    return pd?.rcdId && rcdSet.has(pd.rcdId) ? pd.rcdId : 'main';
  };
  const slotKey = (id: Id) => {
    const s = p.panelDevices[id]?.slot;
    return s ? s.row * 10000 + s.index : Number.MAX_SAFE_INTEGER;
  };
  const terminals: TerminalGroup[] = rows
    .filter((r) => r.deviceIds.length > 0)
    .sort((a, b) => slotKey(a.panelDeviceId) - slotKey(b.panelDeviceId) || a.channel - b.channel)
    .flatMap((r) => {
      const pd = p.panelDevices[r.panelDeviceId];
      const threePhase = r.phase === '3f' || (r.poles ?? pd?.poles ?? 1) >= 3;
      const feeders = r.feederCables.length ? r.feederCables : [null];
      const short = r.circuit.split('/').pop() ?? r.circuit;
      return feeders
        .map((cable, i) => {
          const low = pd?.kind === 'knxActuator' && LOW_VOLTAGE_CHANNELS.includes(pd.channelType);
          const blind =
            !low &&
            pd?.kind === 'knxActuator' &&
            (pd.channelType === 'blind' || r.feederBlinds[i] === true)
              ? blindConductors(cable)
              : null;
          return {
            panelDeviceId: r.panelDeviceId,
            channel: r.channel,
            circuit: r.circuit,
            label: feeders.length > 1 ? `${short}.${i + 1}` : short,
            cable,
            conductors: low
              ? lowVoltageConductors(cable, r.feederLed[i]?.length)
              : (blind ?? cableConductors(cable, threePhase)),
            ownNPe: blind !== null,
            ...(low && (r.feederLed[i]?.length ?? 1) > 1 ? { ledChannels: r.feederLed[i]! } : {}),
          };
        })
        .map((g) => ({
          ...g,
          // žaluzie: patrová svorka pro hnědou, N a PE, vedle ní průchozí pro černou
          block: terminalBlock(g.ownNPe ? ['L', 'N', 'PE'] : g.conductors, g.cable),
          nBar: nBarOf(g.panelDeviceId, g.channel),
          ...(pd && isBlindActuator(pd) && channelSupply(p, pd, g.channel)
            ? { supplyId: channelSupply(p, pd, g.channel)!.id }
            : {}),
        }))
        .map((g) => ({ ...g, ownNPe: g.ownNPe || g.block === 'lnpe' }));
    });
  const { feed, threePhase } = incomingSupply(p, panelId);
  const phases = cableConductors(null, threePhase).filter((c) => /^L/.test(c));
  // podružný rozvaděč dostává z vývodu N i PE; hlavní podle typu sítě
  const main = !feed;
  const penSplit = main && (p.network === 'TN-C-S' || p.network === 'TN-C');
  const conductors = !main
    ? [...phases, 'N', 'PE']
    : penSplit
      ? [...phases, 'PEN']
      : p.network === 'TN-S'
        ? [...phases, 'N', 'PE']
        : [...phases, 'N']; // TT, IT: ochranný vodič z uzemnění přes MET
  const incoming = {
    source: feed ? `${p.panels[feed.panelId]?.label ?? '?'}/${feed.label}` : null,
    conductors,
    penSplit,
    met: main,
  };
  const nCount = (bar: NBarRef) =>
    terminals
      .filter((g) => g.nBar === bar)
      .reduce((n, g) => n + g.conductors.filter((x) => x === 'N').length, 0);
  const peOf = (has: (g: TerminalGroup) => boolean) =>
    terminals.filter((g) => has(g) && g.conductors.includes('PE')).length;
  const neutralFeeds = [...of('rcd'), ...of('rcbo')].map((d) => ({
    id: d.id,
    bar: d.kind === 'rcbo' && d.rcdId && rcdSet.has(d.rcdId) ? d.rcdId : ('main' as const),
  }));
  const feedN = (bar: Id | 'main') => neutralFeeds.filter((x) => x.bar === bar).length;
  const supplyNeutrals = [
    ...all.filter(isMainsPsu),
    ...of('knxActuator').filter(isBlindActuator),
  ].flatMap((d) => {
    const s = directSupply(p, d);
    return s?.panelId === panelId ? [{ id: d.id, bar: nBarOf(d.id), breakerId: s.id }] : [];
  });
  // aktor svorku PE nemá
  const supplyEarths = supplyNeutrals
    .map((x) => x.id)
    .filter((id) => isMainsPsu(p.panelDevices[id]!));
  const dcN = (bar: NBarRef) => supplyNeutrals.filter((x) => x.bar === bar).length;
  // přívod přípojnice: N nebo propojka z PE (rozdělení PEN), PE nebo PEN
  const inN = penSplit || conductors.includes('N') ? 1 : 0;
  const inPe = conductors.some((c) => c === 'PE' || c === 'PEN') ? 1 : 0;
  const fuses = all.flatMap((d): FuseGroup[] => {
    const f = dcFuse(p, d);
    if (!f?.fitted || p.panelDevices[f.supplyId]?.panelId !== panelId) return [];
    return [
      {
        panelDeviceId: d.id,
        supplyIds: f.supplyIds,
        railId: d.fuseSlot ? fuseRailId(d.id) : null,
        fuseA: f.fuseA,
        channel: 0,
        circuit: '',
        label: `F ${d.label}`,
        cable: null,
        conductors: [FUSE_IN, FUSE_OUT],
        block: 'fuse',
        nBar: 'main',
        ownNPe: false,
      },
    ];
  });
  const blocks = { lnpe: 0, ll: 0, feedThrough: 0, fuse: fuses.length };
  for (const g of terminals) {
    for (const body of terminalBodies(g)) {
      if (body.length > 2) blocks.lnpe += 1;
      else if (body.length > 1) blocks.ll += 1;
      else blocks.feedThrough += 1;
    }
  }
  return {
    incoming,
    blocks,
    links,
    phases: Object.fromEntries(all.map((d) => [d.id, supplyPhases(p, d)])),
    neutralFeeds,
    supplyNeutrals,
    supplyEarths,
    buses: panelBuses(p, panelId),
    nBars: [
      {
        id: 'main' as const,
        label: 'N',
        count: inN + nCount('main') + feedN('main') + dcN('main'),
      },
      ...of('rcd')
        .sort(byLabel)
        .map((r) => ({
          id: r.id,
          label: `N ${r.label}`,
          count: 1 + nCount(r.id) + feedN(r.id) + dcN(r.id),
        })),
    ],
    peCount:
      inPe + (penSplit ? 1 : 0) + (main ? 1 : 0) + peOf((g) => !g.ownNPe) + supplyEarths.length,
    peRail: peOf((g) => g.ownNPe),
    terminals,
    fuses,
    outputs,
  };
}
