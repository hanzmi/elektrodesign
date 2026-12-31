import type { CatalogItem } from '@ed/catalog';
import {
  ACTION_ROLE,
  FUNCTION_ROLE,
  type ActuatorChannelType,
  type ControlLink,
  type ControlTarget,
  type GaArea,
  type GaRole,
  type GroupAddress,
  type Id,
  type Project,
  canAutomationModify,
  gaAreaOf,
  gaFunctionOf,
  gaRoleOf,
} from '@ed/core';
import {
  channelFunction,
  isInputModule,
  ledChannelCount,
  ledSpan,
  pairedOutput,
  traceToPanel,
} from './connections';
import { isKnxDevice } from './proposal';

/**
 * Funkce KNX odvozené z osazených a zapojených přístrojů: jedno světlo (i vícekanálový LED pásek),
 * žaluzie, okenní kontakt nebo pohybové čidlo = jedna funkce s jednou sadou skupinových adres.
 */

type ItemOf = (code: string) => CatalogItem | null;

export interface KnxRoleUse {
  role: GaRole;
  /** Objekt nemusí mít každý přístroj; katalog to u obecných položek neví. */
  verify: boolean;
}

export interface KnxElement {
  /** Stálý klíč: `ch:<aktor>:<kanál>` nebo `d:<prvek>`. */
  key: string;
  /** Barva světla je jen role navíc, samostatný druh funkce to není. */
  kind: Exclude<GaArea, 'colour'>;
  /** Cíl, na který se ukládají adresy a vazby (u pásku kanál jeho první barvy). */
  target: Exclude<ControlTarget, { kind: 'function' }>;
  /** Všechny kanály aktoru, které funkce zabírá. */
  span: number[];
  /** Zástupný prvek (název, místnost). */
  deviceId: Id;
  /** Všechny prvky funkce (souběžná svítidla, kontakty na jednom vstupu). */
  deviceIds: Id[];
  roles: KnxRoleUse[];
  /** Pásek s nastavitelnou bílou na dvou kanálech. */
  cct: boolean;
}

export type KnxSkipReason =
  /** Světlo nebo žaluzie není na KNX aktoru. */
  | 'notOnActuator'
  /** Kontakt není na binárním vstupu. */
  | 'notOnInput'
  /** Na kanálu aktoru je prvek, pro který schéma nemá oblast (zásuvka, vývod). */
  | 'noArea'
  /** Barevný pásek není na stmívacích kanálech; založí se jen spínání. */
  | 'colour';

export interface KnxSkipped {
  deviceId: Id;
  reason: KnxSkipReason;
}

export interface KnxIndex {
  elements: KnxElement[];
  skipped: KnxSkipped[];
  /** Funkce, které cíl patří (kterýkoli kanál pásku, kterýkoli prvek funkce). */
  elementOf(target: ControlTarget): KnxElement | undefined;
  /** Je na kanálu aktoru něco připojeného (i další barva pásku nebo dvojice výstupů)? */
  channelUsed(panelDeviceId: Id, channel: number): boolean;
  /** Skupinové adresy funkce podle role. */
  addressesOf(element: KnxElement): Map<GaRole | 'scene', GroupAddress>;
  /** Adresa, na kterou vazba vysílá. */
  addressFor(link: Pick<ControlLink, 'target' | 'function' | 'binding'>): GroupAddress | undefined;
  /** Kam se adresa vazby zapíše: u existující na její místo, jinak na hlavní cíl funkce. */
  addressSlot(
    link: Pick<ControlLink, 'target' | 'function' | 'binding'>,
  ): Pick<GroupAddress, 'target' | 'function' | 'role'>;
}

/** Role, na kterou vazba vysílá: podle povelu klávesy, jinak podle funkce. */
export const linkRole = (l: Pick<ControlLink, 'function' | 'binding'>): GaRole | 'scene' =>
  l.binding ? ACTION_ROLE[l.binding.action] : FUNCTION_ROLE[l.function];

/** Čidlo pohybu nebo přítomnosti (katalog je rozlišuje značkou). */
export const isMotionSensor = (item: CatalogItem | null): boolean =>
  item?.category === 'knxSensor' && ['knxMotion', 'knxPresence'].includes(item.symbol ?? '');

const isColour = (role: GaRole): boolean => gaAreaOf(role) === 'colour';

/** Role světla podle druhu kanálu a počtu barev, které pásek na aktoru opravdu zabírá. */
function lightRoles(type: ActuatorChannelType | null, colours: number): KnxRoleUse[] {
  // bez druhu kanálu se neví, co aktor umí: jen spínání, a i to ověřit
  const out: KnxRoleUse[] = [{ role: 'light.switch', verify: type === null }];
  const dims = channelFunction(type) === 'dim';
  if (dims) out.push({ role: 'light.dim', verify: false }, { role: 'light.value', verify: true });
  out.push({ role: 'light.switchStatus', verify: true });
  if (dims) out.push({ role: 'light.valueStatus', verify: true });
  // 2 = teplá a studená bílá, 3 = RGB, 4 = RGBW, 5 = RGB a obě bílé
  if (colours === 2 || (dims && colours === 5))
    out.push({ role: 'light.cct', verify: true }, { role: 'light.cctStatus', verify: true });
  if (dims && (colours === 3 || colours === 5))
    out.push({ role: 'colour.rgb', verify: true }, { role: 'colour.rgbStatus', verify: true });
  if (dims && colours === 4)
    out.push({ role: 'colour.rgbw', verify: true }, { role: 'colour.rgbwStatus', verify: true });
  return out;
}

const blindRoles = (known: boolean): KnxRoleUse[] => [
  { role: 'blind.move', verify: !known },
  { role: 'blind.step', verify: !known },
  { role: 'blind.position', verify: true },
  { role: 'blind.slat', verify: true },
  { role: 'blind.positionStatus', verify: true },
  { role: 'blind.slatStatus', verify: true },
];

export function knxIndex(p: Project, itemOf: ItemOf): KnxIndex {
  const itemOfDevice = (id: Id) => itemOf(p.devices[id]?.catalogCode ?? '');
  const elements = new Map<string, KnxElement>();
  const skipped: KnxSkipped[] = [];
  /** Obsazený kanál → první kanál připojení, které ho zabírá. */
  const heads = new Map<string, number>();
  const spans = new Map<string, number[]>();
  for (const c of Object.values(p.connections)) {
    if (c.to.kind !== 'panelDevice') continue;
    const pd = p.panelDevices[c.to.panelDeviceId];
    if (pd?.kind !== 'knxActuator') continue;
    const item = itemOfDevice(c.deviceId);
    const span =
      item?.category === 'blind' && pd.channelType === 'universal'
        ? [c.to.channel, pairedOutput(c.to.channel)]
        : ledSpan(c.to, c.to.more ? c.to.more.length + 1 : ledChannelCount(item));
    const key = `${pd.id}:${c.to.channel}`;
    if (span.length > (spans.get(key)?.length ?? 0)) spans.set(key, span);
    for (const ch of span)
      if (!heads.has(`${pd.id}:${ch}`)) heads.set(`${pd.id}:${ch}`, c.to.channel);
  }

  const add = (id: Id, e: Omit<KnxElement, 'deviceId' | 'deviceIds'>, preferred: boolean) => {
    const known = elements.get(e.key);
    if (!known) {
      elements.set(e.key, { ...e, deviceId: id, deviceIds: [id] });
      return;
    }
    known.deviceIds.push(id);
    // pásek za síťovým zdrojem popisuje funkci líp než zdroj
    if (preferred && itemOfDevice(known.deviceId)?.led?.role === 'supply') known.deviceId = id;
  };
  /** První prvek řetězu za KNX modulem v krabici, který `fits`; jinak null. */
  const behindModule = (path: Id[], fits: (item: CatalogItem | null) => boolean): Id | null => {
    const at = path.findIndex((id) => fits(itemOfDevice(id)));
    return at > 0 ? path[at - 1]! : null;
  };

  const inputHeads = new Map<string, Id>();
  const devices = Object.values(p.devices).sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const d of devices) {
    const item = itemOf(d.catalogCode);
    if (!item) continue;
    if (isMotionSensor(item)) {
      add(
        d.id,
        {
          key: `d:${d.id}`,
          kind: 'motion',
          target: { kind: 'device', deviceId: d.id },
          span: [],
          roles: [{ role: 'motion.state', verify: false }],
          cct: false,
        },
        false,
      );
      continue;
    }
    const light = item.category === 'luminaire' && item.led?.role !== 'controller';
    const blind = item.category === 'blind';
    const contact = item.category === 'windowContact';
    const { path, terminal } = traceToPanel(p, d.id);
    const pd = terminal ? p.panelDevices[terminal.panelDeviceId] : undefined;
    if (contact) {
      // souběžné kontakty na jednom vstupu dávají jediný stav
      const input = pd?.kind === 'knxBinaryInput' ? `${pd.id}:${terminal!.channel}` : null;
      const head = input
        ? (inputHeads.get(input) ?? path[path.length - 1]!)
        : behindModule(path, isInputModule);
      if (input && head) inputHeads.set(input, head);
      if (!head) {
        skipped.push({ deviceId: d.id, reason: 'notOnInput' });
        continue;
      }
      add(
        d.id,
        {
          key: `d:${head}`,
          kind: 'contact',
          target: { kind: 'device', deviceId: head },
          span: [],
          roles: [{ role: 'contact.state', verify: false }],
          cct: false,
        },
        false,
      );
      continue;
    }
    if (!light && !blind) {
      if (pd?.kind === 'knxActuator') skipped.push({ deviceId: d.id, reason: 'noArea' });
      continue;
    }
    const channels = ledChannelCount(item);
    let headKey = '';
    const common = (type: ActuatorChannelType | null, colours: number) => ({
      kind: blind ? ('blind' as const) : ('light' as const),
      roles: blind ? blindRoles(type !== null) : lightRoles(type, colours),
      cct: colours === 2,
    });
    if (terminal && pd?.kind === 'knxActuator') {
      const span = spans.get(`${pd.id}:${terminal.channel}`) ?? [terminal.channel];
      headKey = `ch:${pd.id}:${terminal.channel}`;
      add(
        d.id,
        {
          key: headKey,
          target: { kind: 'channel', panelDeviceId: pd.id, channel: terminal.channel },
          span,
          ...common(pd.channelType, light && span.length === channels ? channels : 1),
        },
        item.led?.role === 'strip',
      );
    } else {
      const head = behindModule(
        path,
        (x) => x?.category === 'knxModule' && isKnxDevice(x) && !isInputModule(x),
      );
      if (!head) {
        skipped.push({ deviceId: d.id, reason: 'notOnActuator' });
        continue;
      }
      add(
        d.id,
        {
          key: `d:${head}`,
          target: { kind: 'device', deviceId: head },
          span: [],
          ...common(null, 1),
        },
        item.led?.role === 'strip',
      );
    }
    if (light && channels > 2 && !elements.get(headKey)?.roles.some((r) => isColour(r.role)))
      skipped.push({ deviceId: d.id, reason: 'colour' });
  }

  const byDevice = new Map<Id, KnxElement>();
  for (const e of elements.values()) for (const id of e.deviceIds) byDevice.set(id, e);
  const elementOf = (t: ControlTarget) =>
    t.kind === 'function'
      ? undefined
      : t.kind === 'device'
        ? byDevice.get(t.deviceId)
        : elements.get(
            `ch:${t.panelDeviceId}:${heads.get(`${t.panelDeviceId}:${t.channel}`) ?? t.channel}`,
          );
  const grouped = new Map<string, Map<GaRole | 'scene', GroupAddress>>();
  const loose = new Map<string, GroupAddress>();
  const looseKey = (t: ControlTarget, role: string) =>
    `${t.kind === 'device' ? t.deviceId : t.kind === 'function' ? t.functionId : `${t.panelDeviceId}:${t.channel}`}#${role}`;
  for (const g of Object.values(p.groupAddresses)) {
    const role = gaRoleOf(g);
    const e = elementOf(g.target);
    if (!e) {
      loose.set(looseKey(g.target, role), g);
      continue;
    }
    const map = grouped.get(e.key) ?? new Map<GaRole | 'scene', GroupAddress>();
    // adresa přímo na hlavním cíli má přednost před adresou z vedlejšího kanálu
    if (!map.has(role) || looseKey(g.target, role) === looseKey(e.target, role)) map.set(role, g);
    grouped.set(e.key, map);
  }
  const addressFor: KnxIndex['addressFor'] = (l) => {
    const role = linkRole(l);
    const e = elementOf(l.target);
    return e ? grouped.get(e.key)?.get(role) : loose.get(looseKey(l.target, role));
  };
  return {
    elements: [...elements.values()],
    skipped,
    elementOf,
    channelUsed: (id, ch) => heads.has(`${id}:${ch}`),
    addressesOf: (e) => grouped.get(e.key) ?? new Map(),
    addressFor,
    addressSlot: (l) => {
      const g = addressFor(l);
      if (g) return { target: g.target, function: g.function, ...(g.role ? { role: g.role } : {}) };
      const role = linkRole(l);
      return {
        target: elementOf(l.target)?.target ?? l.target,
        function: role === 'scene' ? 'scene' : gaFunctionOf(role),
        ...(role === 'scene' ? {} : { role }),
      };
    },
  };
}

/** Má vazba co ovládat? Kanál musí na aktoru být a něco na něm musí viset. */
export function controlTargetExists(
  p: Project,
  t: ControlTarget,
  index: Pick<KnxIndex, 'channelUsed'>,
): boolean {
  if (t.kind === 'device') return !!p.devices[t.deviceId];
  if (t.kind === 'function') return !!p.knxFunctions[t.functionId];
  const pd = p.panelDevices[t.panelDeviceId];
  return (
    pd?.kind === 'knxActuator' &&
    (pd.channels === null || t.channel <= pd.channels) &&
    index.channelUsed(pd.id, t.channel)
  );
}

/**
 * Vazby na kanál, na kterém nic není, které smí odebrat automatika: navržené, nezamčené a bez
 * přiřazené klávesy. Zůstávají po přepojení prvku na jiný kanál.
 */
export function idleControlLinks(
  p: Project,
  itemOf: ItemOf,
  index: Pick<KnxIndex, 'channelUsed'> = knxIndex(p, itemOf),
): ControlLink[] {
  return Object.values(p.controlLinks).filter(
    (l) =>
      l.target.kind === 'channel' &&
      !l.binding &&
      canAutomationModify(l) &&
      !controlTargetExists(p, l.target, index),
  );
}
