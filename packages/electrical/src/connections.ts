import type { CatalogItem } from '@ed/catalog';
import {
  NO_OUTPUT_KINDS,
  type ActuatorChannelType,
  type ControlFunction,
  type Connection,
  type Id,
  type Panel,
  type PanelDevice,
  type Project,
  connectionOfDevice,
} from '@ed/core';
import { terminalCount } from './connection-commands';

/**
 * Graf připojení (M3a): z každého prvku vede nejvýš jedno připojení k předchozímu prvku nebo
 * k vývodu/kanálu přístroje v rozvaděči. Obvod = strom prvků pod jedním vývodem.
 */

export interface Terminal {
  panelDeviceId: Id;
  channel: number;
}

export interface Trace {
  /** Prvky od daného prvku směrem k rozvaděči (včetně něj). */
  path: Id[];
  /** Vývod/kanál, kde řetěz končí; null = nekončí v rozvaděči. */
  terminal: Terminal | null;
  cycle: boolean;
}

/** Stav připojení prvku jako ikona v UniFi: až do rozvaděče / nedokončený řetěz / nic. */
export type LinkStatus = 'connected' | 'open' | 'none';

export function traceToPanel(p: Project, deviceId: Id): Trace {
  const path: Id[] = [];
  const seen = new Set<Id>();
  let cur: Id | null = deviceId;
  while (cur) {
    if (seen.has(cur)) return { path, terminal: null, cycle: true };
    seen.add(cur);
    path.push(cur);
    const c: Connection | undefined = connectionOfDevice(p, cur);
    if (!c) return { path, terminal: null, cycle: false };
    if (c.to.kind === 'panelDevice')
      return {
        path,
        terminal: { panelDeviceId: c.to.panelDeviceId, channel: c.to.channel },
        cycle: false,
      };
    cur = c.to.deviceId;
  }
  return { path, terminal: null, cycle: false };
}

export function linkStatus(
  p: Project,
  deviceId: Id,
  /** Položka prvku z katalogu; bez ní se řetěz kontaktů na modul v krabici bere jako otevřený. */
  itemOfDevice: (id: Id) => CatalogItem | null = () => null,
): LinkStatus {
  if (!connectionOfDevice(p, deviceId)) return 'none';
  const { path, terminal } = traceToPanel(p, deviceId);
  // kontakt končí na KNX vstupu v krabici, do rozvaděče odtud vede sběrnice
  return terminal || isInputModule(itemOfDevice(path.at(-1)!)) ? 'connected' : 'open';
}

/** Klíč uzlu grafu: prvek, nebo vývod přístroje. */
const terminalKey = (t: Terminal) => `${t.panelDeviceId}#${t.channel}`;

/** Děti každého uzlu v pořadí vzniku připojení. */
export function childrenIndex(p: Project): Map<string, Id[]> {
  const out = new Map<string, Id[]>();
  for (const c of Object.values(p.connections)) {
    const key =
      c.to.kind === 'device'
        ? c.to.deviceId
        : terminalKey({ panelDeviceId: c.to.panelDeviceId, channel: c.to.channel });
    const list = out.get(key) ?? [];
    list.push(c.deviceId);
    out.set(key, list);
  }
  return out;
}

/** Prvky obvodu pod vývodem/kanálem v pořadí průchodu do hloubky (pořadí na výkrese). */
export function circuitDevices(p: Project, t: Terminal, index = childrenIndex(p)): Id[] {
  const out: Id[] = [];
  const seen = new Set<Id>();
  const walk = (key: string) => {
    for (const child of index.get(key) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      out.push(child);
      walk(child);
    }
  };
  walk(terminalKey(t));
  return out;
}

/** Kanál 1 → A, 2 → B … (jako na štítcích aktorů). */
export function channelName(channel: number): string {
  let n = channel;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Označení vývodu: `RP/FA20`, u aktoru `RP/AK1.A`, u binárního vstupu `RP/BI1.3`. */
/** Stabilní klíč obvodu (vývodu přístroje) pro uložení v modelu. */
export const circuitKey = (t: Terminal): string => `${t.panelDeviceId}#${t.channel}`;

export function terminalLabel(p: Project, t: Terminal): string {
  const pd = p.panelDevices[t.panelDeviceId];
  if (!pd) return '?';
  const panel = p.panels[pd.panelId];
  const base = `${panel?.label || '?'}/${pd.label || '?'}`;
  if (pd.kind === 'knxBinaryInput') return `${base}.${t.channel}`;
  return pd.kind === 'knxActuator' ? `${base}.${channelName(t.channel)}` : base;
}

/**
 * Štítky prvků podle výkresu: `RP/FA20.1`, `RP/FA20.2` v pořadí obvodu; prvky za spínačem
 * (svítidla ovládaná spínačem) dostanou písmeno: `RP/FA20.2.A`, `RP/FA20.2.B`.
 * Prvky bez dokončeného řetězu štítek nemají.
 */
export function circuitLabels(
  p: Project,
  categoryOf: (deviceId: Id) => CatalogItem['category'] | null,
): Map<Id, string> {
  const labels = new Map<Id, string>();
  const index = childrenIndex(p);
  for (const pd of Object.values(p.panelDevices)) {
    const n = terminalCount(pd);
    const channels = new Set<number>();
    for (let ch = 1; ch <= n; ch++) channels.add(ch);
    // aktor bez zadaného počtu kanálů: použité kanály
    for (const c of Object.values(p.connections))
      if (c.to.kind === 'panelDevice' && c.to.panelDeviceId === pd.id) channels.add(c.to.channel);
    for (const ch of [...channels].sort((a, b) => a - b)) {
      const base = terminalLabel(p, { panelDeviceId: pd.id, channel: ch });
      let counter = 0;
      const seen = new Set<Id>();
      const walk = (key: string, switchLabel: string | null, letter: { n: number }) => {
        for (const child of index.get(key) ?? []) {
          if (seen.has(child)) continue;
          seen.add(child);
          if (switchLabel !== null) {
            letter.n += 1;
            labels.set(child, `${switchLabel}.${channelName(letter.n)}`);
            walk(child, switchLabel, letter);
            continue;
          }
          counter += 1;
          const own = `${base}.${counter}`;
          labels.set(child, own);
          if (categoryOf(child) === 'switch') walk(child, own, { n: 0 });
          else walk(child, null, { n: 0 });
        }
      };
      walk(terminalKey({ panelDeviceId: pd.id, channel: ch }), null, { n: 0 });
    }
  }
  return labels;
}

export interface OutputUse {
  channel: number;
  name: string;
  /** Prvky připojené přímo na vývod. */
  direct: Id[];
  /** Všechny prvky obvodu. */
  devices: Id[];
  /** Ovladače napojené na kanál (KNX vazby). */
  controllers: Id[];
  /** Žaluzie na univerzálním aktoru: druhý výstup dvojice (druhý směr); jinak null. */
  pair: number | null;
  /** Kanál zabraný další barvou LED pásku: kanál, na kterém je pásek připojený; jinak null. */
  led: number | null;
}

type CategoryOf = (deviceId: Id) => CatalogItem['category'] | null;
/** Kolik kanálů LED aktoru prvek zabere (CCT 2, RGB 3, RGBW 4…). */
type LedChannelsOf = (deviceId: Id) => number;

export const ledChannelCount = (item: CatalogItem | null): number =>
  item?.led?.role === 'strip' ? (item.led.channels ?? 1) : 1;

/** Kanály barev pásku v pořadí jeho žil; bez výběru (nebo po změně pásku) sousední. */
export function ledSpan(to: { channel: number; more?: number[] }, n: number): number[] {
  if (to.more && to.more.length === n - 1) return [to.channel, ...to.more];
  return Array.from({ length: n }, (_, i) => to.channel + i);
}

/** Kanály ostatních prvků připojených na aktor. */
function otherSpans(p: Project, deviceId: Id, panelDeviceId: Id, ledChannelsOf: LedChannelsOf) {
  return Object.values(p.connections).flatMap((c) =>
    c.deviceId !== deviceId && c.to.kind === 'panelDevice' && c.to.panelDeviceId === panelDeviceId
      ? [ledSpan(c.to, ledChannelsOf(c.deviceId))]
      : [],
  );
}

/**
 * Návrh kanálů pro barvy pásku: od `first` (bez něj od prvního volného) další volné kanály za ním,
 * pak před ním. Na kanálu stejného pásku převezme jeho kanály (pásky svítí souběžně). Null =
 * volných kanálů není dost.
 */
export function suggestLedSpan(
  p: Project,
  deviceId: Id,
  panelDeviceId: Id,
  ledChannelsOf: LedChannelsOf,
  first?: number,
): number[] | null {
  const pd = p.panelDevices[panelDeviceId];
  const n = ledChannelsOf(deviceId);
  if (!pd) return null;
  const others = otherSpans(p, deviceId, panelDeviceId, ledChannelsOf);
  const twin = others.find((s) => s.length === n && s[0] === first);
  if (twin) return [...twin];
  const taken = new Set(others.flat());
  const count = pd.channels ?? Math.max(first ?? 1, ...taken, 0) + n;
  const free = Array.from({ length: count }, (_, i) => i + 1).filter((c) => !taken.has(c));
  const start = first ?? free[0];
  if (start === undefined || !free.includes(start)) return null;
  const span = [start, ...free.filter((c) => c > start), ...free.filter((c) => c < start)];
  return span.length >= n ? span.slice(0, n) : null;
}

/**
 * Druhý výstup dvojice univerzálního aktoru. V žaluziovém režimu tvoří jeden kanál sousední
 * výstupy A/B, C/D… (MDT AKU); žaluzie smí být zapsaná na kterémkoli z nich.
 */
export const pairedOutput = (channel: number) => (channel % 2 === 1 ? channel + 1 : channel - 1);

/** Obsazenost vývodů a kanálů přístroje („Port view“). */
export function outputUsage(
  p: Project,
  panelDeviceId: Id,
  /** Druh prvku podle katalogu; bez něj se dvojice výstupů žaluzií nepoznají. */
  categoryOf: CategoryOf = () => null,
  ledChannelsOf: LedChannelsOf = () => 1,
): OutputUse[] {
  const pd = p.panelDevices[panelDeviceId];
  if (!pd) return [];
  const index = childrenIndex(p);
  const n = terminalCount(pd);
  const direct = (channel: number) => index.get(terminalKey({ panelDeviceId, channel })) ?? [];
  const blindAt = (channel: number) => direct(channel).some((id) => categoryOf(id) === 'blind');
  const out: OutputUse[] = [];
  const ledOwner = (channel: number) => {
    if (pd.channelType !== 'ledCv') return null;
    for (const c of Object.values(p.connections))
      if (
        c.to.kind === 'panelDevice' &&
        c.to.panelDeviceId === panelDeviceId &&
        ledSpan(c.to, ledChannelsOf(c.deviceId)).indexOf(channel) > 0
      )
        return c.to.channel;
    return null;
  };
  for (let ch = 1; ch <= n; ch++) {
    const t = { panelDeviceId, channel: ch };
    out.push({
      channel: ch,
      name: pd.kind === 'knxActuator' ? channelName(ch) : String(ch),
      direct: direct(ch),
      devices: circuitDevices(p, t, index),
      controllers: Object.values(p.controlLinks)
        .filter(
          (l) =>
            l.target.kind === 'channel' &&
            l.target.panelDeviceId === panelDeviceId &&
            l.target.channel === ch,
        )
        .map((l) => l.controllerId),
      pair:
        pd.channelType === 'universal' && (blindAt(ch) || blindAt(pairedOutput(ch)))
          ? pairedOutput(ch)
          : null,
      led: ledOwner(ch),
    });
  }
  return out;
}

/** Počet obsazených vývodů / kanálů ze všech („3/8“). */
export function occupancy(
  p: Project,
  panelDeviceId: Id,
  categoryOf?: CategoryOf,
  ledChannelsOf?: LedChannelsOf,
): { used: number; total: number } {
  const usage = outputUsage(p, panelDeviceId, categoryOf, ledChannelsOf);
  return {
    used: usage.filter(
      (u) => u.direct.length > 0 || u.controllers.length > 0 || u.pair !== null || u.led !== null,
    ).length,
    total: usage.length,
  };
}

/** Obsazenost celého rozvaděče přes všechny přístroje s vývody. */
export function panelOccupancy(
  p: Project,
  panelId: Id,
  categoryOf?: CategoryOf,
  ledChannelsOf?: LedChannelsOf,
): { used: number; total: number } {
  let used = 0;
  let total = 0;
  for (const pd of Object.values(p.panelDevices)) {
    if (pd.panelId !== panelId) continue;
    const o = occupancy(p, pd.id, categoryOf, ledChannelsOf);
    used += o.used;
    total += o.total;
  }
  return { used, total };
}

/** Rozvaděč, do kterého prvek vede (nebo null). */
export function panelOfDevice(p: Project, deviceId: Id): Panel | null {
  const t = traceToPanel(p, deviceId).terminal;
  const pd = t ? p.panelDevices[t.panelDeviceId] : undefined;
  return pd ? (p.panels[pd.panelId] ?? null) : null;
}

/** Rozvaděč zobrazený daným prvkem v půdorysu. */
export function panelByDevice(p: Project, deviceId: Id): Panel | null {
  return Object.values(p.panels).find((x) => x.deviceId === deviceId) ?? null;
}

/**
 * Přívod podružného rozvaděče: nadřazený rozvaděč a vývod, ze kterého vede (null = nezadaný).
 * Hlavní rozvaděč přívod z projektu nemá.
 */
export function panelFeeder(
  p: Project,
  deviceId: Id,
): { panel: Panel; parent: Panel; terminal: Terminal | null } | null {
  const panel = panelByDevice(p, deviceId);
  const parent = panel?.fedFrom ? p.panels[panel.fedFrom] : undefined;
  if (!panel || !parent) return null;
  const { feedDeviceId } = panel;
  const known = feedDeviceId !== null && p.panelDevices[feedDeviceId] !== undefined;
  return { panel, parent, terminal: known ? { panelDeviceId: feedDeviceId, channel: 1 } : null };
}

/** Vývod, ze kterého jde kabel prvku: obvod prvku, u rozvaděče jeho přívod. */
export const cableTerminal = (p: Project, deviceId: Id): Terminal | null =>
  traceToPanel(p, deviceId).terminal ?? panelFeeder(p, deviceId)?.terminal ?? null;

/** Přístroje rozvaděče: chrániče a pod každým jeho přístroje, pak ostatní (seřazeno podle označení). */
export function panelTree(
  p: Project,
  panelId: Id,
): { rcd: PanelDevice | null; devices: PanelDevice[] }[] {
  const all = Object.values(p.panelDevices)
    .filter((d) => d.panelId === panelId)
    .sort((a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }));
  const groups = all
    .filter((d) => d.kind === 'rcd')
    .map((rcd) => ({ rcd, devices: all.filter((d) => d.rcdId === rcd.id) }));
  const rest = all.filter(
    (d) => d.kind !== 'rcd' && (d.rcdId === null || !p.panelDevices[d.rcdId]),
  );
  return rest.length > 0 || groups.length === 0
    ? [...groups, { rcd: null, devices: rest }]
    : groups;
}

// ---------------------------------------------------------------- vhodnost cíle

export type ConnectRefusal =
  /** prvek nemá silové připojení (KNX sběrnice, rozvaděč) */
  | 'notPowered'
  /** chránič ani binární vstup nemá vývod */
  | 'noOutput'
  /** druh kanálu aktoru neodpovídá prvku (motor žaluzie jen na žaluziový kanál…) */
  | 'channelType'
  /** žaluzie na univerzálním aktoru: druhý výstup dvojice chybí */
  | 'pairMissing'
  /** výstup nebo jeho dvojice patří jinému prvku (žaluzie potřebuje oba) */
  | 'pairTaken'
  /** cílový prvek nemá silové připojení */
  | 'targetNotPowered'
  /** LED pásek nebo ovladač na malé napětí potřebuje zdroj, ne síťový obvod */
  | 'ledSource'
  /** barevný nebo digitální pásek potřebuje za zdrojem ovladač */
  | 'ledController'
  /** ovladač nebo další pásek nemá stejné barevné kanály / řízení */
  | 'ledChannels'
  /** napětí pásku a zdroje se liší */
  | 'ledVoltage'
  /** pásek potřebuje víc kanálů vedle sebe, než jich na aktoru zbývá */
  | 'ledSpanMissing'
  /** dvě barvy pásku na jednom kanálu */
  | 'ledSpanSame'
  /** kanál potřebný pro barvy pásku patří jinému prvku */
  | 'ledSpanTaken'
  /** kontakt patří jen na binární vstup */
  | 'inputOnly'
  /** všechny vstupy modulu v krabici jsou obsazené */
  | 'inputsFull'
  /** cyklus */
  | 'cycle';

/** Má položka silové přípojné místo? */
export function isPowered(item: CatalogItem | null): boolean {
  if (!item || item.category === 'panel') return false;
  return item.ports.some((port) => port.type === 'power');
}

/** Bezpotenciálový kontakt (okenní kontakt, tlačítko zvonku): vede na vstup, ne na silový obvod. */
export function isContact(item: CatalogItem | null): boolean {
  if (!item || isPowered(item)) return false;
  return item.category === 'ezsContact' || item.ports.some((port) => port.type === 'signal');
}

/** Prvek na malé napětí za LED zdrojem (pásek 5–24 V, LED ovladač): síťové napětí na něj nesmí. */
export function isExtraLowVoltage(item: CatalogItem | null): boolean {
  return !!item && !isPowered(item) && item.ports.some((port) => port.type === 'elv');
}

/** KNX modul do krabice se vstupy pro kontakty (tlačítkové rozhraní). */
export function isInputModule(item: CatalogItem | null): boolean {
  return item?.category === 'knxModule' && !isPowered(item) && (item.knx?.channels ?? 0) > 0;
}

/** Kanály s relé, které jen spínají silový obvod. */
const RELAY_CHANNELS: ActuatorChannelType[] = ['switch', 'switchCurrent', 'universal'];

/** Funkce vazby podle druhu kanálu aktoru (žaluzie, stmívání, jinak spínání). */
export function channelFunction(type: ActuatorChannelType | null | undefined): ControlFunction {
  switch (type) {
    case 'blind':
    case 'blindDc':
      return 'blind';
    case 'dimmer':
    case 'dim110':
    case 'ledCv':
    case 'ledCc':
    case 'dali':
      return 'dim';
    default:
      return 'switch';
  }
}

/** Které druhy kanálů aktoru prvek snese (spínání zásuvek, stmívání svítidel, žaluzie…). */
export function suitableChannelTypes(item: CatalogItem): ActuatorChannelType[] {
  switch (item.category) {
    case 'blind':
      return ['blind', 'universal', 'blindDc'];
    case 'luminaire':
      if (item.led?.role === 'supply') return [...RELAY_CHANNELS, 'dimmer'];
      return item.code === 'GEN-SV-LED'
        ? ['ledCv', ...RELAY_CHANNELS, 'dimmer', 'dim110', 'ledCc']
        : item.code === 'GEN-SV-DALI'
          ? ['dali', ...RELAY_CHANNELS]
          : [...RELAY_CHANNELS, 'dimmer', 'dim110', 'ledCc'];
    case 'fixedOutlet':
      // kabelový vývod nemá určený spotřebič: může to být i hlavice, fan-coil nebo pohon ventilu
      return item.code === 'GEN-VYVOD'
        ? [...RELAY_CHANNELS, 'heating', 'fanCoil', 'analog']
        : [...RELAY_CHANNELS];
    case 'socket':
    case 'other':
      return [...RELAY_CHANNELS];
    default:
      return [];
  }
}

/** Smí se prvek připojit na přístroj (vývod / kanál)? Pravidlo pro okno „Připojit k“ i automatiku. */
export function connectToPanelDeviceRule(
  item: CatalogItem | null,
  pd: Pick<PanelDevice, 'kind' | 'channelType'>,
): { ok: true } | { ok: false; reason: ConnectRefusal } {
  if (isContact(item))
    return pd.kind === 'knxBinaryInput' ? { ok: true } : { ok: false, reason: 'inputOnly' };
  if (isExtraLowVoltage(item)) {
    if (item!.led?.role !== 'strip' || pd.kind !== 'knxActuator')
      return { ok: false, reason: 'ledSource' };
    if (item!.led.digital) return { ok: false, reason: 'ledController' };
    return pd.channelType === 'ledCv' || pd.channelType === null
      ? { ok: true }
      : { ok: false, reason: 'channelType' };
  }
  if (!isPowered(item)) return { ok: false, reason: 'notPowered' };
  if (NO_OUTPUT_KINDS.includes(pd.kind)) return { ok: false, reason: 'noOutput' };
  if (pd.kind === 'knxActuator') {
    if (pd.channelType === null) return { ok: true };
    if (!suitableChannelTypes(item!).includes(pd.channelType))
      return { ok: false, reason: 'channelType' };
  }
  return { ok: true };
}

/**
 * Dvojice výstupů univerzálního aktoru: žaluzie potřebuje oba výstupy volné, jiný prvek nesmí na
 * výstup, který už používá žaluzie. Více žaluzií na témže výstupu je souběh a projde.
 */
export function outputPairRule(
  p: Project,
  deviceId: Id,
  t: Terminal & { more?: number[] },
  categoryOf: CategoryOf,
  ledChannelsOf: LedChannelsOf = () => 1,
): { ok: true } | { ok: false; reason: ConnectRefusal } {
  const pd = p.panelDevices[t.panelDeviceId];
  if (pd?.kind === 'knxActuator' && pd.channelType === 'ledCv') {
    const n = ledChannelsOf(deviceId);
    const span = ledSpan(t, n);
    if (new Set(span).size < n) return { ok: false, reason: 'ledSpanSame' };
    if (pd.channels !== null && span.some((c) => c > pd.channels!))
      return { ok: false, reason: 'ledSpanMissing' };
    for (const other of otherSpans(p, deviceId, pd.id, ledChannelsOf)) {
      // stejné pásky na stejných kanálech svítí souběžně
      if (other.join() === span.join()) continue;
      if (other.some((c) => span.includes(c))) return { ok: false, reason: 'ledSpanTaken' };
    }
    return { ok: true };
  }
  if (pd?.kind !== 'knxActuator' || pd.channelType !== 'universal') return { ok: true };
  const pair = pairedOutput(t.channel);
  const at = (channel: number) =>
    Object.values(p.connections)
      .filter(
        (c) =>
          c.deviceId !== deviceId &&
          c.to.kind === 'panelDevice' &&
          c.to.panelDeviceId === pd.id &&
          c.to.channel === channel,
      )
      .map((c) => categoryOf(c.deviceId) === 'blind');
  const own = at(t.channel);
  const other = at(pair);
  if (categoryOf(deviceId) !== 'blind')
    return [...own, ...other].includes(true) ? { ok: false, reason: 'pairTaken' } : { ok: true };
  if (pd.channels !== null && pair > pd.channels) return { ok: false, reason: 'pairMissing' };
  return other.length > 0 || own.includes(false)
    ? { ok: false, reason: 'pairTaken' }
    : { ok: true };
}

/** LED na malé napětí: zdroj → ovladač → pásek → další stejný pásek; jednobarevný i přímo za zdroj. */
function ledBehindRule(
  item: CatalogItem,
  target: CatalogItem | null,
): { ok: true } | { ok: false; reason: ConnectRefusal } {
  const own = item.led;
  const up = target?.led;
  if (!own || !up || up.role === 'outlet' || up.voltageV === 230)
    return { ok: false, reason: 'ledSource' };
  if (own.voltageV !== null && up.voltageV !== null && own.voltageV !== up.voltageV)
    return { ok: false, reason: 'ledVoltage' };
  if (own.role === 'controller')
    return up.role === 'supply' ? { ok: true } : { ok: false, reason: 'ledSource' };
  if (up.role === 'supply')
    return own.digital || own.channels !== 1
      ? { ok: false, reason: 'ledController' }
      : { ok: true };
  const fits =
    own.digital === up.digital &&
    (own.digital ||
      (up.role === 'strip' ? up.channels === own.channels : (up.channels ?? 0) >= own.channels!));
  return fits ? { ok: true } : { ok: false, reason: 'ledChannels' };
}

/** Smí se prvek připojit za jiný prvek (průběžný obvod)? */
export function connectToDeviceRule(
  item: CatalogItem | null,
  target: CatalogItem | null,
): { ok: true } | { ok: false; reason: ConnectRefusal } {
  // kontakty lze řadit za sebe; řetěz končí na vstupu
  if (isContact(item))
    return isContact(target) || isInputModule(target)
      ? { ok: true }
      : { ok: false, reason: 'inputOnly' };
  if (isExtraLowVoltage(item)) return ledBehindRule(item!, target);
  if (!isPowered(item)) return { ok: false, reason: 'notPowered' };
  if (!isPowered(target)) return { ok: false, reason: 'targetNotPowered' };
  return { ok: true };
}
