import type { CatalogItem } from '@ed/catalog';
import {
  KNX_BUS_KINDS,
  type ActuatorChannelType,
  type BusMemberRef,
  type Command,
  type CommandContext,
  type ConnectionTarget,
  type ControlFunction,
  type ControlLink,
  type ControlTarget,
  type Device,
  type Id,
  type IdGenerator,
  type InstallMode,
  type PanelDevice,
  type PanelDeviceKind,
  type Phase,
  type Project,
  canAutomationModify,
  connectionOfDevice,
  execute,
} from '@ed/core';
import { pointInPolygon, resolveDevice, resolveFloorRooms } from '@ed/geometry';
import { type RulesProfile, ruleParam } from '@ed/rules';
import {
  addControlLink,
  addPanelDevice,
  connectDevice,
  disconnectDevice,
  removeControlLink,
  removePanelDevice,
  updatePanelDevice,
} from './connection-commands';
import {
  channelFunction,
  childrenIndex,
  circuitDevices,
  connectToDeviceRule,
  connectToPanelDeviceRule,
  isExtraLowVoltage,
  isPowered,
  ledChannelCount,
  ledSpan,
  suitableChannelTypes,
  terminalLabel,
  traceToPanel,
} from './connections';
import { actuatorLedVoltage, devicePowerW, ledStripPowerW } from './led';
import { socketLoad } from './socket-load';
import { directSupply, isLedActuator, channelBreaker } from './panel/supply';
import { assemblyGroups } from './assembly-bridges';
import { nextPanelDeviceLabel } from './labels';
import {
  addBusLine,
  circuitAt,
  groupAddressOf,
  parseGroupAddress,
  removeGroupAddress,
  setBusMember,
  setCircuitPhase,
  setGroupAddress,
} from './wiring-commands';
import { twoOptOpenPath } from './two-opt';
import { proposeProtection } from './protection-proposal';
import { idleControlLinks } from './knx-elements';
import { KnxRangeError, planGroupAddresses } from './knx-plan';

/**
 * Návrh zapojení (M3b, SPEC Modul 3 „Automatické přiřazení do obvodů“) – obdoba „Auto-draw
 * cables“ z UniFi, ale jen jako návrh s rozdíly. Čistá funkce: z projektu spočítá příkazy pro
 * automatiku; ruční a zamčené entity jen obchází (a `execute` s `actor: 'automation'` to hlídá).
 *
 * Postup: prvky → rozvaděč a místnost → skupiny podle druhu obvodu a pravidel profilu → řetěz
 * (nejbližší soused) → volný vývod / kanál, chybí-li, nový přístroj → ovládací vazby → fáze →
 * KNX linie → skupinové adresy. Opakované spuštění je stabilní: stávající automatické přiřazení
 * se drží, dokud platí.
 */

export interface ProposalOptions {
  itemOf: (code: string) => CatalogItem | null;
  profile: RulesProfile;
  ids: IdGenerator;
  /** Název funkce do názvu skupinové adresy (UI předá text z i18n); výchozí česky. */
  functionName?: (f: ControlFunction) => string;
  /**
   * Zapojit jen tyto prvky. Ostatní připojení, vazby, přístroje, fáze i adresy zůstanou, jak
   * jsou; přibudou jen chybějící přístroje, fáze nových obvodů a vazby KNX tlačítek na nově
   * připojené prvky. Zmizí jen automatické vazby na kanály, na kterých nic není.
   */
  only?: ReadonlySet<Id>;
  /** Doplnit pouze chybějící účastníky KNX pro návrh tras. */
  busOnly?: boolean;
  fillAddresses?: boolean;
  /** Jištění doplní volající sám (návrh tras až podle hotových tras). */
  skipProtection?: boolean;
}

export type ProposalChange =
  | { kind: 'connect'; deviceId: Id; to: ConnectionTarget; from: ConnectionTarget | null }
  | {
      kind: 'addPanelDevice';
      id: Id;
      panelId: Id;
      label: string;
      pdKind: PanelDeviceKind;
      channelType: ActuatorChannelType | null;
      channels: number | null;
    }
  /** napájení přístroje v rozvaděči (LED aktor ze zdroje 12/24 V) */
  | { kind: 'supply'; panelDeviceId: Id; supplyId: Id }
  | { kind: 'removePanelDevice'; id: Id; label: string }
  /** hodnoty jističe nebo chrániče a chránič nad jističem; nový stav je v náhledu */
  | { kind: 'protection'; panelDeviceId: Id }
  | { kind: 'addControlLink'; controllerId: Id; target: ControlTarget; function: ControlFunction }
  | { kind: 'removeControlLink'; id: Id; controllerId: Id; target: ControlTarget }
  | { kind: 'phase'; panelDeviceId: Id; phase: Phase; from: Phase | null }
  | { kind: 'addBusLine'; id: Id; area: number; line: number; panelId: Id }
  | {
      kind: 'busMember';
      member: BusMemberRef;
      lineId: Id;
      index: number;
      from: { lineId: Id; index: number } | null;
    }
  | {
      kind: 'groupAddress';
      target: ControlTarget;
      function: ControlFunction;
      address: string;
      name: string;
      from: string | null;
    }
  | { kind: 'removeGroupAddress'; id: Id; address: string };

export type ProposalWarningCode =
  | 'noPanel'
  | 'noPanelForFloor'
  | 'maxOutletsMissing'
  | 'powerUnknown'
  | 'actuatorChannelsUnknown'
  /** nový zdroj 12/24 V bez výkonu */
  | 'dcPowerUnknown'
  /** nový zdroj 12/24 V, pásky nemají spotřebu ani délku */
  | 'dcLoadUnknown'
  /** pásek, který nemá v místnosti zdroj ani ovladač a nepatří na LED aktor */
  | 'noLedSource'
  | 'noRoom'
  | 'noSwitch'
  /** výchozí jištění ještě nikdo nepotvrdil */
  | 'protectionMissing'
  /** prvek bez počtu fází */
  | 'protectionPhases'
  /** výchozí jistič je menší než proud spotřebičů */
  | 'protectionLoad'
  /** výchozí jistič je větší než dovolený proud kabelu */
  | 'protectionCable'
  /** hlavní skupina nemá volnou podskupinu */
  | 'groupRangeFull';

export interface ProposalWarning {
  code: ProposalWarningCode;
  params: Record<string, string | number>;
}

export interface Proposal {
  /** Příkazy pro automatiku v pořadí provedení (jeden dávkový krok historie). */
  commands: Command[];
  changes: ProposalChange[];
  warnings: ProposalWarning[];
  /** Stav po přijetí návrhu (náhled na plátně). */
  preview: Project;
}

const FUNCTION_CS: Record<ControlFunction, string> = {
  switch: 'spínání',
  dim: 'stmívání',
  blind: 'žaluzie',
  scene: 'scéna',
};

/** Hlavní skupina podle funkce (schéma funkce/podlaží/pořadí, M3b Q16). */
const FUNCTION_GROUP: Record<ControlFunction, number> = { switch: 1, dim: 2, blind: 3, scene: 4 };

type Kind = 'socket' | 'lighting' | 'blind' | 'own';
const KIND_ORDER: Kind[] = ['socket', 'lighting', 'blind', 'own'];

interface Info {
  id: Id;
  device: Device;
  item: CatalogItem | null;
  x: number;
  y: number;
  floorIndex: number;
  roomId: Id | null;
  roomNumber: string;
  roomName: string;
  roomType: string | null;
}

const sameTarget = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);
const byLabel = (a: { label: string }, b: { label: string }) =>
  a.label.localeCompare(b.label, 'cs', { numeric: true });
const byNumber = (a: string, b: string) =>
  a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'cs', { numeric: true });

function distToPolygon(p: { x: number; y: number }, poly: readonly { x: number; y: number }[]) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t =
      len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
}

/** Poloha, podlaží a místnost každého prvku (prvek na líci stěny se posune o kousek do místnosti). */
export function deviceInfos(p: Project, itemOf: ProposalOptions['itemOf']): Map<Id, Info> {
  const out = new Map<Id, Info>();
  const roomsByFloor = new Map<Id, { id: Id; polygon: { x: number; y: number }[] }[]>();
  for (const floorId of p.floorOrder) {
    roomsByFloor.set(
      floorId,
      resolveFloorRooms(p, floorId)
        .rooms.filter((r) => r.polygon)
        .map((r) => ({ id: r.id, polygon: r.polygon! })),
    );
  }
  for (const device of Object.values(p.devices)) {
    const res = resolveDevice(p, device);
    const pose = res?.pose ?? { x: 0, y: 0, rotationDeg: 0 };
    const rad = (pose.rotationDeg * Math.PI) / 180;
    const probe = { x: pose.x + 50 * Math.cos(rad), y: pose.y + 50 * Math.sin(rad) };
    const rooms = roomsByFloor.get(device.floorId) ?? [];
    let room = rooms.find((r) => pointInPolygon(probe, r.polygon));
    if (!room) {
      let best = 600;
      for (const r of rooms) {
        const dd = distToPolygon(pose, r.polygon);
        if (dd < best) {
          best = dd;
          room = r;
        }
      }
    }
    const rm = room ? p.rooms[room.id] : undefined;
    out.set(device.id, {
      id: device.id,
      device,
      item: itemOf(device.catalogCode),
      x: pose.x,
      y: pose.y,
      floorIndex: Math.max(0, p.floorOrder.indexOf(device.floorId)),
      roomId: rm?.id ?? null,
      roomNumber: rm?.number ?? '',
      roomName: rm?.name || rm?.number || '',
      roomType: rm?.type ?? null,
    });
  }
  return out;
}

/** Místnost, která má podle pravidel vždy vlastní obvody (koupelna, venek). */
export const needsOwnCircuit = (
  p: Project,
  profile: ProposalOptions['profile'],
  type: string | null,
): boolean =>
  (type === 'bathroom' &&
    ruleParam(profile, p.rulesOverrides, 'CIRCUIT.OWN_BATHROOM', 'required') === true) ||
  (type === 'outdoor' &&
    ruleParam(profile, p.rulesOverrides, 'CIRCUIT.OWN_OUTDOOR', 'required') === true);

const deviceOrder = (a: Info, b: Info) =>
  a.floorIndex - b.floorIndex ||
  byNumber(a.roomNumber, b.roomNumber) ||
  a.y - b.y ||
  a.x - b.x ||
  (a.id < b.id ? -1 : 1);

export const isKnxDevice = (item: CatalogItem | null) =>
  !!item && item.ports.some((port) => port.type === 'knx');

/** Prvek jde na kanál aktoru (KNX / hybrid: svítidla a žaluzie), jinak na jistič. */
function wantsActuator(info: Info, mode: InstallMode): boolean {
  const m = info.device.installMode ?? mode;
  if (m === 'classic') return false;
  return info.item?.category === 'luminaire' || info.item?.category === 'blind';
}

export function circuitKindOf(item: CatalogItem): Kind {
  const e = item.electrical;
  if (item.category === 'socket400' || e?.circuitKind === 'threePhase') return 'own';
  if (item.category === 'fixedOutlet' || e?.circuitKind === 'fixed') return 'own';
  if (e?.ownCircuit === true) return 'own';
  if (e?.circuitKind === 'blind' || item.category === 'blind') return 'blind';
  if (e?.circuitKind === 'lighting' || item.category === 'luminaire' || item.category === 'switch')
    return 'lighting';
  return 'socket';
}

/** Kanál, který prvek na aktoru dostane: žaluzie, LED CV, DALI, jinak spínací. */
function preferredChannelType(item: CatalogItem): ActuatorChannelType {
  const s = suitableChannelTypes(item);
  return s[0] ?? 'switch';
}

function functionForChannel(
  type: ActuatorChannelType | null,
  item: CatalogItem | null,
): ControlFunction {
  return item?.category === 'blind' ? 'blind' : channelFunction(type);
}

const LED_CV = { kind: 'knxActuator', channelType: 'ledCv' } as const;

/** Napětí LED pásku na malé napětí; null = jiný prvek. */
function itemVolts(p: Project, itemOf: ProposalOptions['itemOf'], id: Id): number | null {
  const item = itemOf(p.devices[id]?.catalogCode ?? '');
  return item?.led?.role === 'strip' && isExtraLowVoltage(item) ? item.led.voltageV : null;
}

/**
 * LED ovladače a pásky podle zdrojů, které uživatel dal do místnosti: ovladač za nejbližší zdroj,
 * pásek za nejbližší vhodný ovladač, jednobarevný i přímo za zdroj. `rest` = pásky bez zdroje
 * v místnosti.
 */
function ledPlan(
  p: Project,
  infos: Map<Id, Info>,
  isFree: (id: Id) => boolean,
  itemOf: ProposalOptions['itemOf'],
): { behind: Map<Id, Id>; rest: Info[] } {
  const behind = new Map<Id, Id>();
  const rest: Info[] = [];
  const all = [...infos.values()].filter((i) => i.item?.led).sort(deviceOrder);
  const role = (i: Info) => i.item!.led!.role;
  const near = (i: Info, fits: (s: Info) => boolean) =>
    all
      .filter(
        (s) =>
          s.device.floorId === i.device.floorId &&
          s.roomId === i.roomId &&
          connectToDeviceRule(i.item, s.item).ok &&
          fits(s),
      )
      .sort((a, b) => dist(a, i) - dist(b, i))[0];
  const free = all.filter((i) => isExtraLowVoltage(i.item) && isFree(i.id));
  for (const i of free.filter((x) => role(x) === 'controller')) {
    const s = near(i, (x) => role(x) === 'supply');
    if (s) behind.set(i.id, s.id);
  }
  /** Napětí, které ovladač dostává od svého zdroje. */
  const fed = (c: Info): number | null => {
    const to = connectionOfDevice(p, c.id)?.to;
    const up = behind.get(c.id) ?? (to?.kind === 'device' ? to.deviceId : null);
    return itemOf((up && p.devices[up]?.catalogCode) || '')?.led?.voltageV ?? null;
  };
  for (const i of free.filter((x) => role(x) === 'strip')) {
    const s =
      near(i, (x) => role(x) === 'controller' && fed(x) === i.item!.led!.voltageV) ??
      near(i, (x) => role(x) === 'supply');
    if (s) behind.set(i.id, s.id);
    else rest.push(i);
  }
  return { behind, rest };
}

/** Hlava řetězu: spínač se svítidly (váha = počet svítidel), nebo samostatný prvek (váha 1). */
interface Head {
  id: Id;
  attached: Id[];
  weight: number;
}

interface Group {
  panelId: Id;
  kind: Kind;
  heads: Head[];
  /** Pořadí skupiny (druh, podlaží, místnost). */
  order: string;
}

export function proposeWiring(project: Project, opts: ProposalOptions): Proposal {
  const warnings: ProposalWarning[] = [];
  const warn = (code: ProposalWarningCode, params: Record<string, string | number> = {}) => {
    if (!warnings.some((w) => w.code === code && sameTarget(w.params, params)))
      warnings.push({ code, params });
  };
  const ctx: CommandContext = { ids: opts.ids, actor: 'automation' };
  const commands: Command[] = [];
  const changes: ProposalChange[] = [];
  let state = project;
  const run = (cmd: Command) => {
    state = execute(state, cmd, ctx).state;
    commands.push(cmd);
  };

  /** Jištění se počítá až podle hotového zapojení a fází. */
  const protect = (only?: ReadonlySet<Id>) => {
    if (opts.skipProtection) return;
    const { itemOf, profile, ids } = opts;
    const plan = proposeProtection(state, { itemOf, profile, ids, ...(only ? { only } : {}) });
    commands.push(...plan.commands);
    changes.push(...plan.changes);
    warnings.push(...plan.warnings);
    state = plan.preview;
  };

  const panels = Object.values(project.panels).sort(byLabel);
  if (panels.length === 0) {
    warn('noPanel');
    return { commands: [], changes: [], warnings, preview: project };
  }

  const infos = deviceInfos(project, opts.itemOf);
  const panelDeviceIds = new Set(panels.map((x) => x.deviceId));
  const panelPos = new Map(panels.map((x) => [x.id, infos.get(x.deviceId)!]));

  /** Rozvaděč pro prvek: napájí jeho podlaží, nejbližší (Q12). */
  const panelFor = (info: Info): Id | null => {
    const serving = panels.filter(
      (x) => x.floorIds === null || x.floorIds.includes(info.device.floorId),
    );
    if (serving.length === 0) {
      warn('noPanelForFloor', { floor: project.floors[info.device.floorId]?.name ?? '' });
      return null;
    }
    const score = (id: Id) => {
      const at = panelPos.get(id)!;
      return (at.device.floorId === info.device.floorId ? 0 : 1e9) + dist(at, info);
    };
    return serving.reduce((a, b) => (score(b.id) < score(a.id) ? b : a)).id;
  };
  if (opts.busOnly) {
    busStage(state, infos, panelFor, opts, run, changes, () => state);
    if (opts.fillAddresses) groupAddressStage(state, infos, opts, run, changes, () => state, warn);
    return { commands, changes, warnings, preview: state };
  }

  // ---------------------------------------------------------------- 1. kdo se přepočítá
  const isFree = (deviceId: Id) => {
    if (opts.only && !opts.only.has(deviceId)) return false;
    const c = connectionOfDevice(project, deviceId);
    return !c || canAutomationModify(c);
  };
  // zásuvky v rámečku: připojuje se jen vedoucí člen, ostatní propojka na něj (v krabici)
  const bridged = new Map<Id, Id>();
  for (const g of assemblyGroups(project, opts.itemOf))
    for (const m of g.memberIds) if (isFree(m)) bridged.set(m, g.leadId);
  const candidates = [...infos.values()]
    .filter(
      (i) => !panelDeviceIds.has(i.id) && isPowered(i.item) && isFree(i.id) && !bridged.has(i.id),
    )
    .sort(deviceOrder);
  const noRoom = candidates.filter((i) => i.roomId === null).length;
  if (noRoom > 0) warn('noRoom', { count: noRoom });

  const panelOf = new Map<Id, Id>();
  for (const i of candidates) {
    const pn = panelFor(i);
    if (pn) panelOf.set(i.id, pn);
  }
  const placed = candidates.filter((i) => panelOf.has(i.id));

  // LED pásky na malé napětí: zdroj nebo ovladač v místnosti, jinak kanály LED aktoru
  const led = ledPlan(project, infos, isFree, opts.itemOf);
  const ledOnActuator: Info[] = [];
  let ledLoose = 0;
  for (const i of led.rest) {
    const pn = connectToPanelDeviceRule(i.item, LED_CV).ok && panelFor(i);
    const mode = i.device.installMode ?? project.installMode;
    // i v klasické instalaci, když uživatel LED aktor do rozvaděče sám přidal
    const own = Object.values(project.panelDevices).some(
      (d) =>
        d.panelId === pn &&
        d.kind === LED_CV.kind &&
        d.channelType === LED_CV.channelType &&
        !canAutomationModify(d),
    );
    if (pn && (mode !== 'classic' || (i.device.installMode === null && own))) {
      panelOf.set(i.id, pn);
      ledOnActuator.push(i);
    } else if (!connectionOfDevice(project, i.id)) ledLoose += 1;
  }
  if (ledLoose > 0) warn('noLedSource', { count: ledLoose });
  const ledFree = new Set([...led.behind.keys(), ...ledOnActuator.map((i) => i.id)]);

  // obsazené vývody: pevná připojení, napájení aktorů, pevné vazby na kanál
  const occupied = new Set<string>();
  const tkey = (pdId: Id, ch: number) => `${pdId}#${ch}`;
  for (const c of Object.values(project.connections))
    if (!isFree(c.deviceId) && c.to.kind === 'panelDevice')
      occupied.add(tkey(c.to.panelDeviceId, c.to.channel));
  // barvy LED pásku zabírají další kanály
  for (const c of Object.values(project.connections)) {
    const d = project.devices[c.deviceId];
    const n = ledChannelCount(d ? opts.itemOf(d.catalogCode) : null);
    if (c.to.kind === 'panelDevice' && n > 1 && !ledFree.has(c.deviceId))
      for (const ch of ledSpan(c.to, n)) occupied.add(tkey(c.to.panelDeviceId, ch));
  }
  for (const pd of Object.values(project.panelDevices))
    if (pd.supplyId) occupied.add(tkey(pd.supplyId, 1));
  // vývod, ze kterého je napájený podružný rozvaděč
  for (const x of Object.values(project.panels))
    if (x.feedDeviceId) occupied.add(tkey(x.feedDeviceId, 1));
  for (const l of Object.values(project.controlLinks))
    if (!canAutomationModify(l) && l.target.kind === 'channel') {
      const t = l.target;
      const dev = Object.values(project.connections).find(
        (c) =>
          c.to.kind === 'panelDevice' &&
          c.to.panelDeviceId === t.panelDeviceId &&
          c.to.channel === t.channel,
      );
      if (!dev || !isFree(dev.deviceId)) occupied.add(tkey(t.panelDeviceId, t.channel));
    }
  /** Stávající automatický vývod prvku (pro stabilitu opakovaného návrhu). */
  const currentTerminal = (id: Id) => {
    const c = connectionOfDevice(project, id);
    if (!c || !isFree(id)) return null;
    return traceToPanel(project, id).terminal;
  };

  // nové přístroje vznikají v pracovním seznamu (zapíšou se příkazem)
  const newDevices: PanelDevice[] = [];
  const allPanelDevices = () => [...Object.values(project.panelDevices), ...newDevices];
  const createDevice = (
    panelId: Id,
    kind: PanelDeviceKind,
    channelType: ActuatorChannelType | null,
    channels: number | null,
  ): PanelDevice => {
    const taken = newDevices.filter((d) => d.panelId === panelId).map((d) => d.label);
    const pd: PanelDevice = {
      id: opts.ids.next(),
      origin: 'auto',
      locked: false,
      panelId,
      label: nextPanelDeviceLabel(project, panelId, kind, taken),
      kind,
      characteristic: null,
      ratedCurrentA: null,
      poles: null,
      residualMa: null,
      rcdType: null,
      rcdId: null,
      channelType,
      channels,
      supplyId: null,
      busCurrentMa: null,
      phases: null,
      modules: null,
      slot: null,
      description: null,
      breakingKa: null,
      feederCable: null,
      note: null,
      confidence: null,
      reason: null,
      review: null,
    };
    newDevices.push(pd);
    return pd;
  };

  const desired = new Map<Id, ConnectionTarget>();
  for (const [m, lead] of bridged) desired.set(m, { kind: 'device', deviceId: lead });
  for (const [id, source] of led.behind) desired.set(id, { kind: 'device', deviceId: source });
  const desiredLinks: { controllerId: Id; target: ControlTarget; function: ControlFunction }[] = [];

  // ---------------------------------------------------------------- 2. KNX: kanály aktorů (hvězda)
  const actuatorDevices = placed.filter((i) => i.item && wantsActuator(i, project.installMode));
  const claimed = new Set<string>();
  const freeChannel = (pd: PanelDevice): number | null => {
    const n = pd.channels;
    for (let ch = 1; n === null || ch <= n; ch++)
      if (!occupied.has(tkey(pd.id, ch)) && !claimed.has(tkey(pd.id, ch))) return ch;
    return null;
  };
  // LED aktor napájí jeden zdroj, proto na něj patří jen pásky stejného napětí
  const ledVolts = new Map<Id, number>();
  for (const pd of Object.values(project.panelDevices)) {
    if (!isLedActuator(pd)) continue;
    const fixed = Object.values(project.connections).some(
      (c) =>
        c.to.kind === 'panelDevice' &&
        c.to.panelDeviceId === pd.id &&
        itemVolts(project, opts.itemOf, c.deviceId) !== null &&
        !ledFree.has(c.deviceId),
    );
    const supplied =
      pd.supplyId || !canAutomationModify(pd) ? directSupply(project, pd)?.dcVoltageV : null;
    const v = supplied ?? (fixed ? actuatorLedVoltage(project, opts.itemOf, pd.id) : null);
    if (v) ledVolts.set(pd.id, v);
  }
  const ledFits = (pd: PanelDevice, i: Info) =>
    pd.kind === LED_CV.kind &&
    pd.channelType === LED_CV.channelType &&
    pd.panelId === panelOf.get(i.id) &&
    (ledVolts.get(pd.id) ?? i.item!.led!.voltageV) === i.item!.led!.voltageV;
  const takeLed = (pd: PanelDevice, i: Info, span: number[], to?: ConnectionTarget) => {
    for (const ch of span) claimed.add(tkey(pd.id, ch));
    ledVolts.set(pd.id, i.item!.led!.voltageV!);
    const [channel, ...more] = span;
    desired.set(
      i.id,
      to ?? {
        kind: 'panelDevice',
        panelDeviceId: pd.id,
        channel: channel!,
        ...(more.length > 0 ? { more } : {}),
      },
    );
  };
  const pendingLed: Info[] = [];
  for (const i of ledOnActuator) {
    const to = connectionOfDevice(project, i.id)?.to;
    const pd = to?.kind === 'panelDevice' ? project.panelDevices[to.panelDeviceId] : undefined;
    const span = to?.kind === 'panelDevice' ? ledSpan(to, ledChannelCount(i.item)) : [];
    const free =
      pd !== undefined &&
      span.every(
        (ch) =>
          !occupied.has(tkey(pd.id, ch)) &&
          !claimed.has(tkey(pd.id, ch)) &&
          (pd.channels === null || ch <= pd.channels),
      );
    if (pd && free && ledFits(pd, i)) takeLed(pd, i, span, to);
    else pendingLed.push(i);
  }
  // stávající přiřazení platí, je-li kanál vhodný a volný
  const pendingAct: Info[] = [];
  for (const i of actuatorDevices) {
    const want = preferredChannelType(i.item!);
    const cur = currentTerminal(i.id);
    const pd = cur ? allPanelDevices().find((d) => d.id === cur.panelDeviceId) : undefined;
    const direct = connectionOfDevice(project, i.id)?.to.kind === 'panelDevice';
    if (
      cur &&
      pd &&
      direct &&
      pd.kind === 'knxActuator' &&
      pd.panelId === panelOf.get(i.id) &&
      pd.channelType === want &&
      !occupied.has(tkey(pd.id, cur.channel)) &&
      !claimed.has(tkey(pd.id, cur.channel))
    ) {
      claimed.add(tkey(pd.id, cur.channel));
      desired.set(i.id, { kind: 'panelDevice', panelDeviceId: pd.id, channel: cur.channel });
    } else pendingAct.push(i);
  }
  for (const i of pendingAct) {
    const panelId = panelOf.get(i.id)!;
    const want = preferredChannelType(i.item!);
    let target: { pd: PanelDevice; ch: number } | null = null;
    for (const pd of allPanelDevices()
      .filter((d) => d.panelId === panelId && d.kind === 'knxActuator' && d.channelType === want)
      .filter((d) => d.channels !== null || d.origin === 'auto')
      .sort(byLabel)) {
      const ch = freeChannel(pd);
      if (ch !== null) {
        target = { pd, ch };
        break;
      }
    }
    if (!target) {
      const pattern = allPanelDevices()
        .filter((d) => d.kind === 'knxActuator' && d.channelType === want && d.channels !== null)
        .sort(byLabel)[0];
      const pd = createDevice(panelId, 'knxActuator', want, pattern?.channels ?? null);
      if (pd.channels === null) warn('actuatorChannelsUnknown', { label: pd.label });
      target = { pd, ch: freeChannel(pd)! };
    }
    claimed.add(tkey(target.pd.id, target.ch));
    desired.set(i.id, { kind: 'panelDevice', panelDeviceId: target.pd.id, channel: target.ch });
  }

  // LED pásky: kanál na každou barvu, zdroj 12/24 V podle napětí pásků
  const freeSpan = (pd: PanelDevice, n: number): number[] | null => {
    const span: number[] = [];
    for (let ch = 1; span.length < n && (pd.channels === null || ch <= pd.channels); ch++)
      if (!occupied.has(tkey(pd.id, ch)) && !claimed.has(tkey(pd.id, ch))) span.push(ch);
    return span.length === n ? span : null;
  };
  for (const i of pendingLed) {
    const n = ledChannelCount(i.item);
    const actuators = allPanelDevices()
      .filter((d) => d.kind === LED_CV.kind && d.channelType === LED_CV.channelType)
      .sort(byLabel);
    let pd = actuators.find(
      (d) =>
        (d.channels !== null || d.origin === 'auto') && ledFits(d, i) && freeSpan(d, n) !== null,
    );
    if (!pd) {
      const pattern = actuators.find((d) => d.channels !== null && d.channels >= n);
      pd = createDevice(
        panelOf.get(i.id)!,
        LED_CV.kind,
        LED_CV.channelType,
        pattern?.channels ?? null,
      );
      if (pd.channels === null) warn('actuatorChannelsUnknown', { label: pd.label });
    }
    takeLed(pd, i, freeSpan(pd, n)!);
  }
  const ledActuatorIds = new Set(
    ledOnActuator.map((i) => (desired.get(i.id) as { panelDeviceId: Id }).panelDeviceId),
  );
  const supplyChanges: { panelDeviceId: Id; supplyId: Id }[] = [];
  const setSupply = (pd: PanelDevice, supplyId: Id) => {
    if (newDevices.includes(pd)) pd.supplyId = supplyId;
    else supplyChanges.push({ panelDeviceId: pd.id, supplyId });
  };
  for (const pd of allPanelDevices().filter((d) => ledActuatorIds.has(d.id))) {
    if (pd.supplyId) continue;
    const volts = ledVolts.get(pd.id)!;
    const supplies = allPanelDevices().filter(
      (d) => d.panelId === pd.panelId && d.kind === 'dcSupply',
    );
    let supply = supplies.filter((d) => d.dcVoltageV === volts).sort(byLabel)[0];
    if (!supply) {
      // zdroj bez zadaného napětí může být ten pravý – doplní ho uživatel
      if (supplies.some((d) => !d.dcVoltageV)) continue;
      supply = createDevice(pd.panelId, 'dcSupply', null, null);
      supply.dcVoltageV = volts;
    }
    if (canAutomationModify(pd)) setSupply(pd, supply.id);
  }
  for (const s of newDevices.filter((d) => d.kind === 'dcSupply')) {
    const watts = ledOnActuator
      .filter((i) => panelOf.get(i.id) === s.panelId && i.item!.led!.voltageV === s.dcVoltageV)
      .reduce((sum, i) => sum + (ledStripPowerW(project, opts.itemOf, i.id) ?? 0), 0);
    warn(watts > 0 ? 'dcPowerUnknown' : 'dcLoadUnknown', {
      label: s.label,
      ...(watts > 0 ? { watts: Math.ceil(watts) } : {}),
    });
  }

  // ---------------------------------------------------------------- 3. klasika: skupiny a řetězy
  const classic = placed.filter((i) => !actuatorDevices.includes(i));
  const maxOf = (kind: 'socket' | 'lighting') => {
    const v = ruleParam(
      opts.profile,
      project.rulesOverrides,
      kind === 'socket' ? 'CIRCUIT.MAX_OUTLETS_SOCKET' : 'CIRCUIT.MAX_OUTLETS_LIGHTING',
      'maxOutlets',
    );
    return typeof v === 'number' && v > 0 ? v : null;
  };
  const ownRoom = (type: string | null) => needsOwnCircuit(project, opts.profile, type);

  // spínače, ke kterým se svítidla a motory věší (i pevně zapojené, není-li to cyklus)
  const switchesIn = (roomId: Id | null, panelId: Id, kind: 'lighting' | 'blind', forId: Id) =>
    [...infos.values()].filter((s) => {
      if (s.roomId !== roomId || s.item?.category !== 'switch') return false;
      if (circuitKindOf(s.item) !== kind || s.device.floorId !== infos.get(forId)!.device.floorId)
        return false;
      if (panelOf.has(s.id)) return panelOf.get(s.id) === panelId && !actuatorDevices.includes(s);
      return !isFree(s.id) && !traceToPanel(project, s.id).path.includes(forId);
    });

  const groups: Group[] = [];
  const roomBuckets = new Map<string, { panelId: Id; kind: Kind; infos: Info[] }>();
  for (const i of classic) {
    const kind = circuitKindOf(i.item!);
    const panelId = panelOf.get(i.id)!;
    if (kind === 'own') {
      groups.push({
        panelId,
        kind,
        heads: [{ id: i.id, attached: [], weight: 1 }],
        order: `3|${String(i.floorIndex).padStart(3, '0')}|${i.roomNumber}|${i.id}`,
      });
      continue;
    }
    // Běžné zásuvky jedné místnosti patří k sobě i na hranici dosahu dvou rozvaděčů.
    const scope = kind === 'socket' && i.roomId ? '' : panelId;
    const key = `${scope}|${kind}|${i.device.floorId}|${i.roomId ?? '-'}`;
    const b = roomBuckets.get(key) ?? { panelId, kind, infos: [] };
    b.infos.push(i);
    roomBuckets.set(key, b);
  }

  for (const b of roomBuckets.values()) {
    if (b.kind !== 'socket' || b.infos.every((i) => panelOf.get(i.id) === b.panelId)) continue;
    const mean = (axis: 'x' | 'y') => b.infos.reduce((n, i) => n + i[axis], 0) / b.infos.length;
    b.panelId = panelFor({ ...b.infos[0]!, x: mean('x'), y: mean('y') }) ?? b.panelId;
  }

  /** Hlavy místnosti: spínače se svítidly / motory, samostatné prvky. */
  const headsOf = (b: { panelId: Id; kind: Kind; infos: Info[] }): Head[] => {
    if (b.kind === 'socket') return b.infos.map((i) => ({ id: i.id, attached: [], weight: 1 }));
    const kind = b.kind as 'lighting' | 'blind';
    const heads = new Map<Id, Head>();
    const loose: Head[] = [];
    for (const i of b.infos.filter((x) => x.item?.category === 'switch'))
      heads.set(i.id, { id: i.id, attached: [], weight: 0 });
    for (const i of b.infos.filter((x) => x.item?.category !== 'switch')) {
      const controlled = i.item?.category === 'luminaire' || i.item?.category === 'blind';
      const sw = controlled
        ? switchesIn(i.roomId, b.panelId, kind, i.id).sort((a, c) => dist(a, i) - dist(c, i))[0]
        : undefined;
      if (!sw) {
        if (controlled) warn('noSwitch', { room: i.roomName });
        loose.push({ id: i.id, attached: [], weight: 1 });
        continue;
      }
      const h = heads.get(sw.id);
      if (h) {
        h.attached.push(i.id);
        h.weight += 1;
      } else {
        // pevně zapojený spínač mimo přepočet: svítidlo se k němu jen připojí
        desired.set(i.id, { kind: 'device', deviceId: sw.id });
        desiredLinks.push({
          controllerId: sw.id,
          target: { kind: 'device', deviceId: i.id },
          function: kind === 'blind' ? 'blind' : 'switch',
        });
      }
    }
    for (const h of heads.values())
      for (const a of h.attached)
        desiredLinks.push({
          controllerId: h.id,
          target: { kind: 'device', deviceId: a },
          function: kind === 'blind' ? 'blind' : 'switch',
        });
    return [...heads.values(), ...loose];
  };

  // rozdělení podle max. počtu vývodů; koupelna a venek zvlášť, je-li pravidlo zapnuté
  const bucketList = [...roomBuckets.values()].sort((a, b) => {
    const ia = a.infos[0]!;
    const ib = b.infos[0]!;
    return (
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
      ia.floorIndex - ib.floorIndex ||
      byNumber(ia.roomNumber, ib.roomNumber)
    );
  });
  const missingMax = new Set<string>();
  let open: Group | null = null;
  let openKey = '';
  for (const b of bucketList) {
    const first = b.infos[0]!;
    const heads = headsOf(b);
    const max = b.kind === 'socket' || b.kind === 'lighting' ? maxOf(b.kind) : null;
    if ((b.kind === 'socket' || b.kind === 'lighting') && max === null) missingMax.add(b.kind);
    const order = `${KIND_ORDER.indexOf(b.kind)}|${String(first.floorIndex).padStart(3, '0')}|${first.roomNumber}`;
    const mergeKey = `${b.panelId}|${b.kind}|${first.device.floorId}`;
    const newGroup = (hs: Head[]): Group => ({
      panelId: b.panelId,
      kind: b.kind,
      heads: hs,
      order,
    });
    if (max === null) {
      groups.push(newGroup(heads));
      open = null;
      continue;
    }
    const weight = heads.reduce((s, h) => s + Math.max(1, h.weight), 0);
    if (b.kind === 'socket' || ownRoom(first.roomType)) {
      let cur: Head[] = [];
      let w = 0;
      for (const h of heads) {
        const hw = Math.max(1, h.weight);
        if (w + hw > max && cur.length > 0) {
          groups.push(newGroup(cur));
          cur = [];
          w = 0;
        }
        cur.push(h);
        w += hw;
      }
      if (cur.length > 0) groups.push(newGroup(cur));
      continue;
    }
    const openWeight = open ? open.heads.reduce((s, h) => s + Math.max(1, h.weight), 0) : 0;
    if (open && openKey === mergeKey && openWeight + weight <= max) {
      open.heads.push(...heads);
      continue;
    }
    let cur: Head[] = [];
    let w = 0;
    for (const h of heads) {
      const hw = Math.max(1, h.weight);
      if (w + hw > max && cur.length > 0) {
        groups.push(newGroup(cur));
        cur = [];
        w = 0;
      }
      cur.push(h);
      w += hw;
    }
    open = newGroup(cur);
    openKey = mergeKey;
    groups.push(open);
  }
  for (const kind of ['socket', 'lighting'] as const)
    if (missingMax.has(kind))
      warn('maxOutletsMissing', {
        kind,
        ruleId: kind === 'socket' ? 'CIRCUIT.MAX_OUTLETS_SOCKET' : 'CIRCUIT.MAX_OUTLETS_LIGHTING',
      });

  // řetěz: od hlavy nejbližší rozvaděči, pak vždy nejbližší soused a zlepšení 2-opt
  const chainOf = (g: Group): Head[] => {
    const left = [...g.heads];
    const out: Head[] = [];
    let at: { x: number; y: number } = panelPos.get(g.panelId)!;
    while (left.length > 0) {
      let bi = 0;
      for (let k = 1; k < left.length; k++) {
        const a = infos.get(left[k]!.id)!;
        const b = infos.get(left[bi]!.id)!;
        const da = dist(a, at);
        const db = dist(b, at);
        if (da < db - 1e-6 || (Math.abs(da - db) <= 1e-6 && deviceOrder(a, b) < 0)) bi = k;
      }
      const h = left.splice(bi, 1)[0]!;
      out.push(h);
      at = infos.get(h.id)!;
    }
    // zlepšení 2-opt (M4b): bez křížení řetězu, kratší kabel
    const start = panelPos.get(g.panelId)!;
    return twoOptOpenPath(out, (a, b) =>
      dist(a === null ? start : infos.get(a.id)!, infos.get(b.id)!),
    );
  };

  groups.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
  const chains = groups.map((g) => ({ g, chain: chainOf(g) }));
  const breakerFree = (pd: PanelDevice) =>
    (pd.kind === 'breaker' || pd.kind === 'rcbo') &&
    !occupied.has(tkey(pd.id, 1)) &&
    !claimed.has(tkey(pd.id, 1));
  const terminalFor = new Map<Group, Id>();
  // stabilita: skupina si nechá jistič, na kterém je její první prvek
  for (const { g, chain } of chains) {
    const cur = currentTerminal(chain[0]!.id);
    const pd = cur ? allPanelDevices().find((d) => d.id === cur.panelDeviceId) : undefined;
    if (pd && pd.panelId === g.panelId && breakerFree(pd)) {
      claimed.add(tkey(pd.id, 1));
      terminalFor.set(g, pd.id);
    }
  }
  for (const { g } of chains) {
    if (terminalFor.has(g)) continue;
    const pd =
      allPanelDevices()
        .filter((d) => d.panelId === g.panelId && breakerFree(d))
        .sort(byLabel)[0] ?? createDevice(g.panelId, 'breaker', null, null);
    claimed.add(tkey(pd.id, 1));
    terminalFor.set(g, pd.id);
  }
  // navržený zdroj 12/24 V má vlastní jistič (ruční zdroj zapojí uživatel)
  for (const s of (opts.only ? newDevices : allPanelDevices()).filter(
    (d) => d.kind === 'dcSupply' && !d.supplyId && canAutomationModify(d),
  )) {
    const pd =
      allPanelDevices()
        .filter((d) => d.panelId === s.panelId && breakerFree(d))
        .sort(byLabel)[0] ?? createDevice(s.panelId, 'breaker', null, null);
    claimed.add(tkey(pd.id, 1));
    setSupply(s, pd.id);
  }
  for (const { g, chain } of chains) {
    let prev: ConnectionTarget = {
      kind: 'panelDevice',
      panelDeviceId: terminalFor.get(g)!,
      channel: 1,
    };
    for (const h of chain) {
      desired.set(h.id, prev);
      for (const a of h.attached) desired.set(a, { kind: 'device', deviceId: h.id });
      prev = { kind: 'device', deviceId: h.id };
    }
  }

  // ---------------------------------------------------------------- 4. příkazy připojení
  // napájecí přístroj musí vzniknout dřív než ten, který napájí
  const creationRank = (pd: PanelDevice) => (!pd.supplyId ? 0 : pd.kind === 'dcSupply' ? 1 : 2);
  newDevices.sort((a, b) => creationRank(a) - creationRank(b));
  for (const pd of newDevices) {
    run(
      addPanelDevice({
        id: pd.id,
        panelId: pd.panelId,
        kind: pd.kind,
        label: pd.label,
        channelType: pd.channelType,
        channels: pd.channels,
        ...(pd.supplyId ? { supplyId: pd.supplyId } : {}),
        ...(pd.dcVoltageV ? { dcVoltageV: pd.dcVoltageV } : {}),
      }),
    );
    changes.push({
      kind: 'addPanelDevice',
      id: pd.id,
      panelId: pd.panelId,
      label: pd.label,
      pdKind: pd.kind,
      channelType: pd.channelType,
      channels: pd.channels,
    });
  }
  for (const s of supplyChanges) {
    run(updatePanelDevice({ id: s.panelDeviceId, supplyId: s.supplyId }));
    changes.push({ kind: 'supply', ...s });
  }
  const changed = [...desired.entries()].filter(
    ([id, to]) => !sameTarget(connectionOfDevice(project, id)?.to ?? null, to),
  );
  for (const [id] of changed)
    if (connectionOfDevice(state, id)) run(disconnectDevice({ deviceId: id }));
  // připojovat od rozvaděče ven, aby cíl vždy existoval
  const pendingConn = new Map(changed);
  while (pendingConn.size > 0) {
    let progressed = false;
    for (const [id, to] of pendingConn) {
      if (to.kind === 'device' && pendingConn.has(to.deviceId)) continue;
      run(connectDevice({ deviceId: id, to }));
      changes.push({
        kind: 'connect',
        deviceId: id,
        to,
        from: connectionOfDevice(project, id)?.to ?? null,
      });
      pendingConn.delete(id);
      progressed = true;
    }
    if (!progressed) break;
  }

  // KNX tlačítko ovládá kanály KNX prvků své místnosti
  const buttonLinks = (takes: (id: Id) => boolean) => {
    const out: typeof desiredLinks = [];
    for (const pb of [...infos.values()]
      .filter((i) => i.item?.category === 'knxPushbutton')
      .sort(deviceOrder)) {
      const seen = new Set<string>();
      for (const i of [...infos.values()]
        .filter((x) => x.roomId !== null && x.roomId === pb.roomId && takes(x.id))
        .sort(deviceOrder)) {
        const c = connectionOfDevice(state, i.id);
        if (!c || c.to.kind !== 'panelDevice') continue;
        const pd = state.panelDevices[c.to.panelDeviceId];
        if (pd?.kind !== 'knxActuator') continue;
        const k = tkey(pd.id, c.to.channel);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({
          controllerId: pb.id,
          target: { kind: 'channel', panelDeviceId: pd.id, channel: c.to.channel },
          function: functionForChannel(pd.channelType, i.item),
        });
      }
    }
    return out;
  };
  const unlink = (l: ControlLink) => {
    run(removeControlLink({ id: l.id }));
    changes.push({
      kind: 'removeControlLink',
      id: l.id,
      controllerId: l.controllerId,
      target: l.target,
    });
  };

  if (opts.only) {
    // vazby jen přibudou: nově připojené svítidlo ovládá spínač, za kterým je, a KNX tlačítko
    // místnosti; automatická vazba na kanál, který po přepojení zůstal prázdný, zmizí
    const moved = new Set(changed.map(([id]) => id));
    for (const l of [...desiredLinks, ...buttonLinks((id) => moved.has(id))]) {
      const exists = Object.values(state.controlLinks).some(
        (x) => x.controllerId === l.controllerId && sameTarget(x.target, l.target),
      );
      if (exists) continue;
      run(addControlLink(l));
      changes.push({ kind: 'addControlLink', ...l });
    }
    if (moved.size) for (const l of idleControlLinks(state, opts.itemOf)) unlink(l);
    phaseStage(state, infos, opts, run, changes, warn);
    protect(new Set(newDevices.map((d) => d.id)));
    return { commands, changes, warnings, preview: state };
  }

  // ---------------------------------------------------------------- 5. ovládací vazby
  desiredLinks.push(...buttonLinks(() => true));
  const linkKey = (l: { controllerId: Id; target: ControlTarget }) =>
    `${l.controllerId}|${JSON.stringify(l.target)}`;
  const want = new Map(desiredLinks.map((l) => [linkKey(l), l]));
  const recomputed = new Set(candidates.map((i) => i.id));
  for (const l of Object.values(state.controlLinks)) {
    // vazbu na centrální funkci nebo scénu návrh zapojení nezná a nemaže
    if (!canAutomationModify(l) || want.has(linkKey(l)) || l.target.kind === 'function') continue;
    const ctrl = infos.get(l.controllerId);
    const touches =
      ctrl?.item?.category === 'knxPushbutton' ||
      recomputed.has(l.controllerId) ||
      (l.target.kind === 'device' && recomputed.has(l.target.deviceId));
    if (touches) unlink(l);
  }
  for (const l of want.values()) {
    if (Object.values(state.controlLinks).some((x) => linkKey(x) === linkKey(l))) continue;
    run(addControlLink({ controllerId: l.controllerId, target: l.target, function: l.function }));
    changes.push({ kind: 'addControlLink', ...l });
  }

  // nepotřebné automatické přístroje z dřívějšího návrhu
  const removeUnused = (pd: PanelDevice): boolean => {
    if (!canAutomationModify(pd) || pd.kind === 'rcd' || pd.kind === 'spd') return false;
    const used =
      Object.values(state.connections).some(
        (c) => c.to.kind === 'panelDevice' && c.to.panelDeviceId === pd.id,
      ) ||
      Object.values(state.controlLinks).some(
        (l) => l.target.kind === 'channel' && l.target.panelDeviceId === pd.id,
      ) ||
      Object.values(state.panelDevices).some(
        (o) => o.supplyId === pd.id || o.rcdId === pd.id || directSupply(state, o)?.id === pd.id,
      );
    const pinned =
      Object.values(state.circuits).some(
        (c) => c.panelDeviceId === pd.id && !canAutomationModify(c),
      ) ||
      Object.values(state.busMembers).some(
        (m) =>
          m.member.kind === 'panelDevice' &&
          m.member.panelDeviceId === pd.id &&
          !canAutomationModify(m),
      ) ||
      Object.values(state.groupAddresses).some(
        (g) =>
          g.target.kind === 'channel' &&
          g.target.panelDeviceId === pd.id &&
          !canAutomationModify(g),
      );
    if (used || pinned) return false;
    run(removePanelDevice({ id: pd.id }));
    changes.push({ kind: 'removePanelDevice', id: pd.id, label: pd.label });
    return true;
  };
  // odebraný aktor uvolní svůj zdroj a ten svůj jistič
  while (Object.values(state.panelDevices).sort(byLabel).some(removeUnused));

  // ---------------------------------------------------------------- 6. fáze
  phaseStage(state, infos, opts, run, changes, warn);
  // ---------------------------------------------------------------- jištění
  protect();
  // ---------------------------------------------------------------- 7. KNX linie
  busStage(state, infos, panelFor, opts, run, changes, () => state);
  // ---------------------------------------------------------------- 8. skupinové adresy
  groupAddressStage(state, infos, opts, run, changes, () => state, warn);

  return { commands, changes, warnings, preview: state };
}

// ---------------------------------------------------------------- fáze

type Run = (cmd: Command) => void;

/** Kanály aktoru, na kterých něco je (aktor nemusí mít zadaný počet kanálů). */
const usedOutputs = (p: Project, a: PanelDevice): number[] => [
  ...new Set(
    Object.values(p.connections).flatMap((c) =>
      c.to.kind === 'panelDevice' && c.to.panelDeviceId === a.id ? [c.to.channel] : [],
    ),
  ),
];

/** Odhad zatížení obvodu jističe (součet příkonů, u zásuvek s typem soudobý; neznámý = 0 W). */
export function breakerLoad(
  p: Project,
  pd: PanelDevice,
  itemOf: ProposalOptions['itemOf'],
  index = childrenIndex(p),
): { watts: number; unknown: number; devices: Id[]; threePhase: boolean } {
  const devices = [...circuitDevices(p, { panelDeviceId: pd.id, channel: 1 }, index)];
  for (const a of Object.values(p.panelDevices))
    if (a.kind === 'knxActuator')
      for (const ch of usedOutputs(p, a))
        if (channelBreaker(p, a, ch)?.id === pd.id)
          devices.push(...circuitDevices(p, { panelDeviceId: a.id, channel: ch }, index));
  let watts = 0;
  let unknown = 0;
  let threePhase = pd.poles === 3;
  for (const id of devices) {
    const d = p.devices[id];
    const item = d ? itemOf(d.catalogCode) : null;
    const typed = socketLoad(p, itemOf, id);
    const w = typed ? typed.watts * typed.demandFactor : devicePowerW(p, itemOf, id);
    if (w !== null) watts += w;
    else unknown += 1;
    if (item?.electrical?.phases === 3) threePhase = true;
  }
  return { watts, unknown, devices, threePhase };
}

function phaseStage(
  state: Project,
  _infos: Map<Id, Info>,
  opts: ProposalOptions,
  run: Run,
  changes: ProposalChange[],
  warn: (code: ProposalWarningCode, params?: Record<string, string | number>) => void,
): void {
  const index = childrenIndex(state);
  const byPanel = new Map<Id, PanelDevice[]>();
  for (const pd of Object.values(state.panelDevices))
    if (pd.kind === 'breaker' || pd.kind === 'rcbo')
      byPanel.set(pd.panelId, [...(byPanel.get(pd.panelId) ?? []), pd]);
  let unknown = 0;
  for (const [, list] of [...byPanel.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const load = { L1: 0, L2: 0, L3: 0 };
    const count = { L1: 0, L2: 0, L3: 0 };
    const add = (ph: Phase, w: number) => {
      if (ph === '3f') for (const k of ['L1', 'L2', 'L3'] as const) load[k] += w / 3;
      else {
        load[ph] += w;
        count[ph] += 1;
      }
    };
    const todo: { pd: PanelDevice; watts: number; threePhase: boolean }[] = [];
    for (const pd of list.sort(byLabel)) {
      const l = breakerLoad(state, pd, opts.itemOf, index);
      if (l.devices.length === 0) continue;
      unknown += l.unknown;
      const c = circuitAt(state, pd.id, 1);
      // při zapojení jen některých prvků se fáze hotových obvodů nemění
      if (c && (!canAutomationModify(c) || (opts.only && c.phase))) {
        if (c.phase) add(c.phase, l.watts);
        continue;
      }
      todo.push({ pd, watts: l.watts, threePhase: l.threePhase });
    }
    todo.sort((a, b) => b.watts - a.watts || byLabel(a.pd, b.pd));
    for (const t of todo) {
      let ph: Phase;
      if (t.threePhase) ph = '3f';
      else {
        ph = (['L1', 'L2', 'L3'] as const).reduce((best, k) =>
          load[k] < load[best] - 1e-9 ||
          (Math.abs(load[k] - load[best]) <= 1e-9 && count[k] < count[best])
            ? k
            : best,
        );
      }
      add(ph, t.watts);
      const from = circuitAt(state, t.pd.id, 1)?.phase ?? null;
      if (from === ph) continue;
      run(setCircuitPhase({ panelDeviceId: t.pd.id, phase: ph }));
      changes.push({ kind: 'phase', panelDeviceId: t.pd.id, phase: ph, from });
    }
  }
  if (unknown > 0) warn('powerUnknown', { count: unknown });
}

// ---------------------------------------------------------------- KNX linie

function busStage(
  initial: Project,
  infos: Map<Id, Info>,
  panelFor: (i: Info) => Id | null,
  _opts: ProposalOptions,
  run: Run,
  changes: ProposalChange[],
  current: () => Project,
): void {
  const p0 = initial;
  const memberOf = (ref: BusMemberRef) =>
    Object.values(current().busMembers).find((m) => sameTarget(m.member, ref));
  // účastníci podle rozvaděče
  const wanted = new Map<Id, { ref: BusMemberRef; sortKey: string }[]>();
  const push = (panelId: Id, ref: BusMemberRef, sortKey: string) =>
    wanted.set(panelId, [...(wanted.get(panelId) ?? []), { ref, sortKey }]);
  for (const pd of Object.values(p0.panelDevices)
    .filter((d) => KNX_BUS_KINDS.includes(d.kind))
    .sort(byLabel))
    push(
      pd.panelId,
      { kind: 'panelDevice', panelDeviceId: pd.id },
      `0|${pd.label.padStart(8, '0')}`,
    );
  const devs = [...infos.values()].filter((i) => isKnxDevice(i.item)).sort(deviceOrder);
  devs.forEach((i, k) => {
    const pn = panelFor(i);
    if (pn) push(pn, { kind: 'device', deviceId: i.id }, `1|${String(k).padStart(6, '0')}`);
  });
  for (const [panelId, list] of [...wanted.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (_opts.busOnly && list.every(({ ref }) => memberOf(ref))) continue;
    list.sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1));
    // linie rozvaděče, nebo nová v oblasti 1
    let line = Object.values(current().busLines)
      .filter((l) => l.panelId === panelId)
      .sort((a, b) => a.area - b.area || a.line - b.line)[0];
    if (!line) {
      const used = new Set(
        Object.values(current().busLines)
          .filter((l) => l.area === 1)
          .map((l) => l.line),
      );
      let n = 1;
      while (used.has(n)) n++;
      const id = _opts.ids.next();
      run(addBusLine({ id, area: 1, line: n, panelId }));
      changes.push({ kind: 'addBusLine', id, area: 1, line: n, panelId });
      line = current().busLines[id]!;
    }
    const lineId = line.id;
    const taken = new Set<number>();
    const todo: BusMemberRef[] = [];
    // pevné a stávající automatické adresy v této linii platí
    for (const { ref } of list) {
      const m = memberOf(ref);
      if (m && (_opts.busOnly || !canAutomationModify(m))) continue;
      if (m && m.lineId === lineId && !taken.has(m.index) && m.index > 0) {
        const clash = Object.values(current().busMembers).some(
          (o) => o !== m && o.lineId === lineId && o.index === m.index && !canAutomationModify(o),
        );
        if (!clash) {
          taken.add(m.index);
          continue;
        }
      }
      todo.push(ref);
    }
    for (const m of Object.values(current().busMembers))
      if (m.lineId === lineId && (_opts.busOnly || !canAutomationModify(m))) taken.add(m.index);
    for (const ref of todo) {
      let idx = 1;
      while (taken.has(idx)) idx++;
      taken.add(idx);
      const m = memberOf(ref);
      run(setBusMember({ member: ref, lineId, index: idx }));
      changes.push({
        kind: 'busMember',
        member: ref,
        lineId,
        index: idx,
        from: m ? { lineId: m.lineId, index: m.index } : null,
      });
    }
  }
}

/** Jednotky segmentu TP1: 4 × M (TP1-64) + N (TP1-256); neznámý typ se počítá jako TP1-64. */
export function segmentUnits(
  c: { tp64: number; tp256: number; unknown: number },
  weightTp1_64: number,
): number {
  return weightTp1_64 * (c.tp64 + c.unknown) + c.tp256;
}

export type BusLineIssue =
  'tooManyDevices' | 'overCurrent' | 'supplyUnknown' | 'currentUnknown' | 'tp1Unknown';

export interface BusLineReport {
  lineId: Id;
  address: string;
  members: { ref: BusMemberRef; physical: string }[];
  units: number;
  budget: number | null;
  currentMa: number;
  unknownCurrent: number;
  supplyMa: number | null;
  issues: BusLineIssue[];
}

/** Kontrola KNX linií: počet zařízení (4 × M + N < 257) a odběr proti zdroji (SPEC Modul 3). */
export function busLineReport(
  p: Project,
  opts: Pick<ProposalOptions, 'itemOf' | 'profile'>,
): BusLineReport[] {
  const budgetV = ruleParam(opts.profile, p.rulesOverrides, 'KNX.TP1_SEGMENT', 'budget');
  const weightV = ruleParam(opts.profile, p.rulesOverrides, 'KNX.TP1_SEGMENT', 'weightTp1_64');
  const budget = typeof budgetV === 'number' ? budgetV : null;
  const weight = typeof weightV === 'number' ? weightV : 4;
  return Object.values(p.busLines)
    .sort((a, b) => a.area - b.area || a.line - b.line)
    .map((line) => {
      const members = Object.values(p.busMembers)
        .filter((m) => m.lineId === line.id)
        .sort((a, b) => a.index - b.index);
      const counts = { tp64: 0, tp256: 0, unknown: 0 };
      let currentMa = 0;
      let unknownCurrent = 0;
      for (const m of members) {
        let tp1: string | null = null;
        let ma: number | null;
        if (m.member.kind === 'device') {
          const d = p.devices[m.member.deviceId];
          const item = d ? opts.itemOf(d.catalogCode) : null;
          tp1 = item?.knx?.tp1 ?? null;
          ma = item?.knx?.busCurrentMa ?? null;
        } else ma = p.panelDevices[m.member.panelDeviceId]?.busCurrentMa ?? null;
        if (tp1 === '64') counts.tp64++;
        else if (tp1 === '256') counts.tp256++;
        else counts.unknown++;
        if (ma === null) unknownCurrent++;
        else currentMa += ma;
      }
      const units = segmentUnits(counts, weight);
      const issues: BusLineIssue[] = [];
      if (budget !== null && units > budget) issues.push('tooManyDevices');
      if (line.supplyMa === null) issues.push('supplyUnknown');
      else if (currentMa > line.supplyMa) issues.push('overCurrent');
      if (unknownCurrent > 0) issues.push('currentUnknown');
      if (counts.unknown > 0) issues.push('tp1Unknown');
      return {
        lineId: line.id,
        address: `${line.area}.${line.line}`,
        members: members.map((m) => ({
          ref: m.member,
          physical: `${line.area}.${line.line}.${m.index}`,
        })),
        units,
        budget,
        currentMa,
        unknownCurrent,
        supplyMa: line.supplyMa,
        issues,
      };
    });
}

// ---------------------------------------------------------------- skupinové adresy

/** Ovládací vazby, které patří na sběrnici (KNX ovladač nebo kanál aktoru). */
function busLinks(p: Project, itemOf: ProposalOptions['itemOf']) {
  return Object.values(p.controlLinks).filter((l) => {
    if (l.target.kind === 'channel') return true;
    const d = p.devices[l.controllerId];
    return isKnxDevice(d ? itemOf(d.catalogCode) : null);
  });
}

function groupAddressStage(
  initial: Project,
  infos: Map<Id, Info>,
  opts: ProposalOptions,
  run: Run,
  changes: ProposalChange[],
  current: () => Project,
  warn: (code: ProposalWarningCode, params?: Record<string, string | number>) => void,
): void {
  const p = initial;
  if (p.groupAddressScheme === 'roles') {
    // struktura oblast / role: adresy se jen doplňují, stejně jako v návrhu KNX
    try {
      for (const i of planGroupAddresses(p, opts)) {
        for (const cmd of i.commands) run(cmd);
        if (i.kind !== 'groupAddress') continue;
        const g = Object.values(current().groupAddresses).find((x) => x.address === i.address)!;
        changes.push({
          kind: 'groupAddress',
          target: g.target,
          function: g.function,
          address: g.address,
          name: g.name,
          from: null,
        });
      }
    } catch (e) {
      if (!(e instanceof KnxRangeError)) throw e;
      warn('groupRangeFull', { reason: e.message });
    }
    return;
  }
  const fnName = opts.functionName ?? ((f: ControlFunction) => FUNCTION_CS[f]);
  const keyOf = (t: ControlTarget, f: ControlFunction) => `${JSON.stringify(t)}#${f}`;
  const users = new Map<string, Id>();
  for (const c of Object.values(p.connections))
    if (c.to.kind === 'panelDevice' && !users.has(`${c.to.panelDeviceId}#${c.to.channel}`))
      users.set(`${c.to.panelDeviceId}#${c.to.channel}`, c.deviceId);
  const targetDevice = (t: ControlTarget) =>
    t.kind === 'device'
      ? t.deviceId
      : t.kind === 'channel'
        ? (users.get(`${t.panelDeviceId}#${t.channel}`) ?? null)
        : null;

  const wanted = new Map<
    string,
    { target: ControlTarget; function: ControlFunction; info: Info | null; controller: Info | null }
  >();
  for (const l of busLinks(p, opts.itemOf)) {
    const k = keyOf(l.target, l.function);
    if (wanted.has(k)) continue;
    const td = targetDevice(l.target);
    wanted.set(k, {
      target: l.target,
      function: l.function,
      info: td ? (infos.get(td) ?? null) : null,
      controller: infos.get(l.controllerId) ?? null,
    });
  }
  // zbytečné automatické adresy pryč
  for (const g of Object.values(current().groupAddresses))
    if (
      !opts.fillAddresses &&
      !g.role &&
      canAutomationModify(g) &&
      !wanted.has(keyOf(g.target, g.function))
    ) {
      run(removeGroupAddress({ id: g.id }));
      changes.push({ kind: 'removeGroupAddress', id: g.id, address: g.address });
    }

  const caption = (w: { target: ControlTarget; info: Info | null }) => {
    const name = w.info?.item?.name ?? '';
    if (w.target.kind === 'channel') {
      const t = terminalLabel(p, {
        panelDeviceId: w.target.panelDeviceId,
        channel: w.target.channel,
      });
      return name ? `${name} (${t})` : t;
    }
    return name || '?';
  };
  const where = (w: { info: Info | null; controller: Info | null }) => w.info ?? w.controller;
  const groupOf = (w: {
    function: ControlFunction;
    info: Info | null;
    controller: Info | null;
  }) => {
    const floor = Math.min(where(w)?.floorIndex ?? 0, 7);
    const fn = FUNCTION_GROUP[w.function];
    return p.groupAddressScheme === 'floorFunction' ? [floor, fn] : [fn, floor];
  };
  const list = [...wanted.values()].sort((a, b) => {
    const ia = where(a);
    const ib = where(b);
    if (ia && ib && deviceOrder(ia, ib) !== 0) return deviceOrder(ia, ib);
    const ka = keyOf(a.target, a.function);
    const kb = keyOf(b.target, b.function);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });

  const used = new Set<string>();
  for (const g of Object.values(current().groupAddresses))
    if (opts.fillAddresses || g.role || !canAutomationModify(g)) used.add(g.address);
  const todo: typeof list = [];
  // stávající automatická adresa platí, leží-li ve správné skupině
  for (const w of list) {
    const g = groupAddressOf(current(), w.target, w.function);
    if (g && (opts.fillAddresses || g.role || !canAutomationModify(g))) continue;
    const parsed = g ? parseGroupAddress(g.address) : null;
    const [main, middle] = groupOf(w);
    if (g && parsed && parsed[0] === main && parsed[1] === middle && !used.has(g.address)) {
      used.add(g.address);
      const name = [where(w)?.roomName, caption(w), fnName(w.function)].filter(Boolean).join(' – ');
      if (g.name !== name) {
        run(setGroupAddress({ target: w.target, function: w.function, address: g.address, name }));
        changes.push({
          kind: 'groupAddress',
          target: w.target,
          function: w.function,
          address: g.address,
          name,
          from: g.address,
        });
      }
      continue;
    }
    todo.push(w);
  }
  for (const w of todo) {
    const [main, middle] = groupOf(w);
    let sub = 1;
    while (used.has(`${main}/${middle}/${sub}`) && sub < 255) sub++;
    const address = `${main}/${middle}/${sub}`;
    used.add(address);
    const name = [where(w)?.roomName, caption(w), fnName(w.function)].filter(Boolean).join(' – ');
    const from = groupAddressOf(current(), w.target, w.function)?.address ?? null;
    // uvolnit adresu, kterou by kolizně držela jiná automatická adresa
    const holder = Object.values(current().groupAddresses).find(
      (g) => g.address === address && canAutomationModify(g),
    );
    if (holder && !sameTarget([holder.target, holder.function], [w.target, w.function])) {
      run(removeGroupAddress({ id: holder.id }));
      changes.push({ kind: 'removeGroupAddress', id: holder.id, address: holder.address });
    }
    run(setGroupAddress({ target: w.target, function: w.function, address, name }));
    changes.push({
      kind: 'groupAddress',
      target: w.target,
      function: w.function,
      address,
      name,
      from,
    });
  }
}
