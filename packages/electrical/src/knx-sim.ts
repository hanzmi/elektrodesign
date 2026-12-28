import type { CatalogItem } from '@ed/catalog';
import {
  type ControlLink,
  type GaRole,
  type Id,
  type KeyAction,
  type Project,
  gaRoleOf,
} from '@ed/core';
import { type KnxElement, type KnxIndex, isMotionSensor, knxIndex, linkRole } from './knx-elements';
import { knxFunctionReport } from './knx-functions';

/**
 * Simulace ovládání KNX nad návrhem: povel → skupinová adresa → aktor → spotřebič. Nic neukládá
 * a nemluví s žádným zařízením. Co návrh neví (křivky, doby přejezdu), je v `KNX_SIM_ASSUMPTIONS`.
 */

/** Krok relativního stmívání při jednom stisku; DPT 3.007 ho umí přenést (100 / 2²). */
export const SIM_DIM_STEP = 25;

export const KNX_SIM_ASSUMPTIONS = [
  /** Na začátku jsou světla zhasnutá a poloha žaluzií neznámá. */
  'start',
  /** Jeden stisk stmívání změní jas o 25 %, rozsvítí a nikdy nezhasne. */
  'dimStep',
  /** Zapnutí rozsvítí stmívané světlo na 100 %. */
  'switchFull',
  /** Žaluzie dojede na doraz až po události „uplynul čas“; zastavená uprostřed polohu nezná. */
  'travel',
  /** Aktor posílá stav hned po změně, když má stavovou adresu. */
  'status',
] as const;

export interface KnxSimElement {
  on: boolean;
  /** Jas v %, u nestmívaného světla null. */
  level: number | null;
  cct: number | null;
  colour: string | null;
  moving: 'up' | 'down' | null;
  /** 0 = nahoře, 100 = dole, null = neznámá. */
  position: number | null;
  slat: number | null;
  /** Sekundy do zpožděného vypnutí. */
  offIn: number | null;
}

export interface KnxSimState {
  /** Stav funkcí podle klíče `KnxElement.key`. */
  elements: Record<string, KnxSimElement>;
  /** Stav, který si o světle myslí klávesa s povelem přepnout (podle vazby). */
  known: Record<Id, boolean>;
  /** Čidla pohybu, která po uplynutí času pošlou vypnutí. */
  sensors: Id[];
}

export type KnxSimEvent =
  | { kind: 'press'; linkId: Id }
  | { kind: 'sensor'; deviceId: Id; on: boolean }
  | { kind: 'schedule'; functionId: Id }
  /** Uplynuly všechny doby: přejezdy žaluzií a zpožděná vypnutí. */
  | { kind: 'elapse' };

export type KnxSimIssue =
  /** Vazba nemá skupinovou adresu, povel nikam nedojde. */
  | 'noAddress'
  /** Na adrese nikdo neposlouchá. */
  | 'noReceiver'
  /** Klávesa přepíná bez stavové adresy, o změně odjinud se nedozví. */
  | 'noStatus'
  /** Klávesa měla jiný stav než světlo, stisk proto nic nezměnil. */
  | 'stale'
  /** Hodnoty scény v návrhu nejsou. */
  | 'sceneUndefined'
  /** Čidlo nemá žádnou vazbu. */
  | 'noLink'
  /** Událost odkazuje na něco, co v návrhu není nebo ovládat nejde. */
  | 'unknown';

export interface KnxSimEffect {
  key: string;
  deviceIds: Id[];
  target: KnxElement['target'];
  before: KnxSimElement;
  after: KnxSimElement;
}

export interface KnxSimTelegram {
  /** Kdo vysílá: tlačítko, čidlo, časový program (null) nebo aktor se stavem. */
  sourceId: Id | null;
  status: boolean;
  address: string;
  role: GaRole | 'scene';
  value: number | string;
  effects: KnxSimEffect[];
}

export interface KnxSimStep {
  event: KnxSimEvent;
  telegrams: KnxSimTelegram[];
  issues: KnxSimIssue[];
}

export interface KnxSimulator {
  index: KnxIndex;
  /** Klávesy a čidla, která jde v simulaci použít. */
  links: ControlLink[];
  start(): KnxSimState;
  /** Vrátí nový stav, původní nechá být. */
  step(state: KnxSimState, event: KnxSimEvent): { state: KnxSimState; step: KnxSimStep };
}

const VALUE: Partial<Record<KeyAction, number>> = {
  on: 1,
  off: 0,
  brighter: SIM_DIM_STEP,
  darker: -SIM_DIM_STEP,
  up: 0,
  down: 1,
  stepUp: 0,
  stepDown: 1,
};

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export interface KnxSimOptions {
  itemOf: (code: string) => CatalogItem | null;
  /** Prvky, jejichž aktor stav neposílá (zkouška chybějící zpětné vazby). */
  withoutStatus?: readonly Id[] | undefined;
}

export function knxSimulator(p: Project, opts: KnxSimOptions): KnxSimulator {
  const { itemOf } = opts;
  const index = knxIndex(p, itemOf);
  const byKey = new Map(index.elements.map((e) => [e.key, e]));
  const functions = new Map(knxFunctionReport(p, itemOf, index).map((r) => [r.id, r]));
  const isKnx = (id: Id) =>
    itemOf(p.devices[id]?.catalogCode ?? '')?.category.startsWith('knx') === true;
  const links = Object.values(p.controlLinks)
    .filter((l) => isKnx(l.controllerId))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const mute = new Set(
    index.elements
      .filter((e) => e.deviceIds.some((d) => opts.withoutStatus?.includes(d)))
      .map((e) => e.key),
  );
  const has = (e: KnxElement, role: GaRole) => e.roles.some((r) => r.role === role);
  const statusOf = (e: KnxElement, role: GaRole): string | null =>
    mute.has(e.key) ? null : (index.addressesOf(e).get(role)?.address ?? null);
  const toggles = links.filter((l) => l.binding?.action === 'toggle');

  /** Prvky, které na adrese poslouchají. */
  const listeners = new Map<string, KnxElement[]>();
  const listen = (address: string, e: KnxElement) => {
    const list = listeners.get(address) ?? [];
    if (!list.includes(e)) listeners.set(address, [...list, e]);
  };
  const setOf = new Map<string, Id>();
  for (const e of index.elements)
    for (const [role, g] of index.addressesOf(e))
      if (!role.endsWith('Status') && role !== 'motion.state' && role !== 'contact.state')
        listen(g.address, e);
  for (const r of functions.values()) {
    if (r.address === null) continue;
    for (const e of r.members) listen(r.address, e);
    if (r.function.kind === 'scenes') setOf.set(r.address, r.id);
  }
  const roleAt = new Map(Object.values(p.groupAddresses).map((g) => [g.address, gaRoleOf(g)]));

  const start = (): KnxSimState => ({
    elements: Object.fromEntries(
      index.elements
        .filter((e) => e.kind === 'light' || e.kind === 'blind')
        .map((e) => [
          e.key,
          {
            on: false,
            level: has(e, 'light.value') ? 0 : null,
            cct: null,
            colour: null,
            moving: null,
            position: null,
            slat: null,
            offIn: null,
          },
        ]),
    ),
    known: Object.fromEntries(toggles.map((l) => [l.id, false])),
    sensors: [],
  });

  /** Nový stav prvku po hodnotě dané role; null = prvek roli nemá. */
  const apply = (
    e: KnxElement,
    s: KnxSimElement,
    role: GaRole,
    value: number | string,
  ): KnxSimElement | null => {
    if (!has(e, role)) return null;
    const n = Number(value);
    const light = (on: boolean, level = s.level): KnxSimElement => {
      const delay = [...functions.values()].find(
        (r) => r.function.kind === 'offDelay' && r.members[0] === e,
      )?.function;
      return {
        ...s,
        on,
        level,
        offIn: on && delay?.kind === 'offDelay' ? delay.seconds : null,
      };
    };
    switch (role) {
      case 'light.switch':
        return light(n !== 0, s.level === null ? null : n === 0 ? 0 : s.level || 100);
      case 'light.value':
        return light(n > 0, n);
      case 'light.dim': {
        // ztlumení zhasnuté světlo nerozsvítí ani nezhasne
        if (n < 0 && !s.on) return s;
        return light(true, clamp((s.level ?? 0) + n, 1, 100));
      }
      case 'light.cct':
        return { ...s, cct: n };
      case 'colour.rgb':
      case 'colour.rgbw':
        return { ...light(!/^#0+$/.test(String(value))), colour: String(value) };
      case 'blind.move':
        return { ...s, moving: n === 0 ? 'up' : 'down', position: null };
      case 'blind.step':
        // za jízdy krok zastaví, jinak jen pootočí lamely o neznámý úhel
        return s.moving ? { ...s, moving: null, position: null } : { ...s, slat: null };
      case 'blind.position':
        return { ...s, moving: null, position: n };
      case 'blind.slat':
        return { ...s, slat: n };
      default:
        return null;
    }
  };

  const step: KnxSimulator['step'] = (from, event) => {
    const state = structuredClone(from);
    const telegrams: KnxSimTelegram[] = [];
    const issues = new Set<KnxSimIssue>();

    /** Zapíše nový stav a pošle stavové telegramy; tlačítka si ho zapamatují. */
    const change = (e: KnxElement, after: KnxSimElement): KnxSimTelegram[] => {
      const before = state.elements[e.key]!;
      state.elements[e.key] = after;
      const out: KnxSimTelegram[] = [];
      const send = (role: GaRole, was: number | string | null, now: number | string | null) => {
        if (now === null || was === now) return;
        const address = statusOf(e, role);
        if (address === null) return;
        out.push({ sourceId: e.deviceId, status: true, address, role, value: now, effects: [] });
        if (role === 'light.switchStatus')
          for (const l of toggles)
            if (index.elementOf(l.target) === e) state.known[l.id] = now === 1;
      };
      send('light.switchStatus', Number(before.on), Number(after.on));
      send('light.valueStatus', before.level, after.level);
      send('light.cctStatus', before.cct, after.cct);
      const colour = has(e, 'colour.rgbw') ? 'colour.rgbwStatus' : 'colour.rgbStatus';
      send(colour, before.colour, after.colour);
      send('blind.positionStatus', before.position, after.position);
      send('blind.slatStatus', before.slat, after.slat);
      return out;
    };

    const transmit = (sourceId: Id | null, address: string, value: number | string) => {
      const role = roleAt.get(address)!;
      const effects: KnxSimEffect[] = [];
      const statuses: KnxSimTelegram[] = [];
      const set = functions.get(setOf.get(address)!)?.function;
      const scene =
        set?.kind === 'scenes' ? set.scenes.find((s) => s.number === Number(value)) : undefined;
      if (role === 'scene' && !scene) issues.add('sceneUndefined');
      // klávesa slyší i cizí povel na adrese, na kterou sama vysílá
      if (role === 'light.switch')
        for (const l of toggles)
          if (index.addressFor(l)?.address === address) state.known[l.id] = Number(value) === 1;
      for (const e of listeners.get(address) ?? []) {
        const before = state.elements[e.key];
        if (!before) continue;
        let after: KnxSimElement | null = null;
        if (role !== 'scene') after = apply(e, before, role, value);
        else
          for (const x of scene?.states ?? [])
            if (e.deviceIds.includes(x.deviceId))
              after = apply(e, after ?? before, x.role, x.value) ?? after;
        if (!after) continue;
        effects.push({ key: e.key, deviceIds: e.deviceIds, target: e.target, before, after });
        statuses.push(...change(e, after));
      }
      if (effects.length === 0 && (role !== 'scene' || scene)) issues.add('noReceiver');
      telegrams.push({ sourceId, status: false, address, role, value, effects }, ...statuses);
    };

    const fromLink = (l: ControlLink, forced?: number) => {
      const address = index.addressFor(l)?.address;
      if (!address) {
        issues.add('noAddress');
        return;
      }
      if (forced !== undefined) {
        transmit(l.controllerId, address, forced);
        return;
      }
      const b = l.binding;
      if (!b) {
        issues.add('unknown');
        return;
      }
      if (b.action !== 'toggle') {
        transmit(l.controllerId, address, b.action === 'scene' ? (b.scene ?? 1) : VALUE[b.action]!);
        return;
      }
      const e = index.elementOf(l.target);
      if (!e || statusOf(e, 'light.switchStatus') === null) issues.add('noStatus');
      const next = !state.known[l.id];
      const real = e && state.elements[e.key]?.on;
      transmit(l.controllerId, address, next ? 1 : 0);
      if (real === next) issues.add('stale');
    };

    if (event.kind === 'press') {
      const l = links.find((x) => x.id === event.linkId);
      if (l) fromLink(l);
      else issues.add('unknown');
    } else if (event.kind === 'sensor') {
      const own = links.filter((l) => l.controllerId === event.deviceId);
      if (!isMotionSensor(itemOf(p.devices[event.deviceId]?.catalogCode ?? '')))
        issues.add('unknown');
      else if (own.length === 0) issues.add('noLink');
      else {
        for (const l of own)
          if (l.binding) fromLink(l);
          else if (linkRole(l) === 'light.switch') fromLink(l, event.on ? 1 : 0);
          else issues.add('unknown');
        const holds = [...functions.values()].some(
          (r) => r.function.kind === 'offDelay' && r.function.deviceId === event.deviceId,
        );
        state.sensors = state.sensors.filter((id) => id !== event.deviceId);
        if (event.on && holds) state.sensors.push(event.deviceId);
      }
    } else if (event.kind === 'schedule') {
      const f = p.knxFunctions[event.functionId];
      const address = f?.kind === 'schedule' ? functions.get(f.functionId)?.address : undefined;
      if (f?.kind !== 'schedule') issues.add('unknown');
      else if (!address) issues.add('noAddress');
      else transmit(null, address, f.value);
    } else {
      // napřed doběhnou čidla, jejich vypnutí ruší i zpoždění světla
      for (const id of state.sensors.splice(0))
        for (const l of links)
          if (l.controllerId === id && !l.binding && linkRole(l) === 'light.switch') fromLink(l, 0);
      for (const [key, s] of Object.entries(state.elements)) {
        const e = byKey.get(key);
        if (!e) continue;
        if (s.moving)
          telegrams.push(
            ...change(e, { ...s, moving: null, position: s.moving === 'up' ? 0 : 100 }),
          );
        else if (s.offIn !== null)
          telegrams.push(...change(e, { ...s, on: false, level: s.level && 0, offIn: null }));
      }
    }
    return { state, step: { event, telegrams, issues: [...issues] } };
  };

  return { index, links, start, step };
}

/** Přehraje události od výchozího stavu. */
export function simulateKnx(
  p: Project,
  events: readonly KnxSimEvent[],
  opts: KnxSimOptions,
): { state: KnxSimState; steps: KnxSimStep[] } {
  const sim = knxSimulator(p, opts);
  let state = sim.start();
  const steps = events.map((event) => {
    const r = sim.step(state, event);
    state = r.state;
    return r.step;
  });
  return { state, steps };
}
