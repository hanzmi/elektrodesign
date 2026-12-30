import type { CatalogItem } from '@ed/catalog';
import {
  type Command,
  type ControlFunction,
  type ControlLink,
  type KeyBinding,
  type Id,
  type Project,
  connectionOfDevice,
} from '@ed/core';
import {
  addControlLink,
  connectDevice,
  setControlLinkOutput,
  wouldCreateCycle,
} from './connection-commands';
import {
  type ConnectRefusal,
  childrenIndex,
  connectToDeviceRule,
  isExtraLowVoltage,
  isInputModule,
  isPowered,
  ledChannelCount,
  ledSpan,
  traceToPanel,
} from './connections';

/**
 * Svorky klasických spínačů podle řazení (SPEC Modul 3: „vodiče podle řazení“):
 * 5 = dva výstupy, každý spíná svou skupinu svítidel; 6 = dvojice svorek k dalšímu spínači
 * (schodišťové zapojení); 7 = dvě dvojice, vkládá se mezi spínače řazení 6.
 */
export type SwitchWiring = 'series' | 'staircase' | 'cross';
export type SwitchOutput = 1 | 2;

type ItemOf = (code: string) => CatalogItem | null;

export type SwitchRefusal =
  | ConnectRefusal
  /** svorky vedou jen mezi spínači řazení 6 a 7 */
  | 'notStaircase'
  /** všechny dvojice svorek jsou obsazené */
  | 'travellerFull'
  /** spínače už propojené jsou */
  | 'travellerExists'
  /** oba spínače mají vlastní přívod */
  | 'bothConnected'
  /** prvek se už takto ovládá */
  | 'linkExists';

export type SwitchPlan = { ok: true; commands: Command[] } | { ok: false; reason: SwitchRefusal };

export function switchWiring(item: CatalogItem | null): SwitchWiring | null {
  if (item?.category !== 'switch' || item.electrical?.circuitKind === 'blind') return null;
  switch (item.symbol) {
    case 'switch5':
      return 'series';
    case 'switch6':
    case 'switch6Ip44':
      return 'staircase';
    case 'switch7':
      return 'cross';
    default:
      return null;
  }
}

/** Kolik dalších spínačů jde na svorky připojit. */
const PAIRS: Record<SwitchWiring, number> = { series: 0, staircase: 1, cross: 2 };

const wiringOf = (p: Project, itemOf: ItemOf, id: Id) => {
  const d = p.devices[id];
  return d ? switchWiring(itemOf(d.catalogCode)) : null;
};

/** Spínače propojené svorkami s daným: nejdřív směrem k rozvaděči, pak dál. */
export function travellerNeighbours(p: Project, id: Id): Id[] {
  const own = connectionOfDevice(p, id);
  const out: Id[] = own?.traveller && own.to.kind === 'device' ? [own.to.deviceId] : [];
  for (const c of Object.values(p.connections))
    if (c.traveller && c.to.kind === 'device' && c.to.deviceId === id) out.push(c.deviceId);
  return out;
}

/** Celá schodišťová skupina spínače (včetně něj). */
export function staircaseGroup(p: Project, id: Id): Id[] {
  const out: Id[] = [id];
  for (let i = 0; i < out.length; i++)
    for (const n of travellerNeighbours(p, out[i]!)) if (!out.includes(n)) out.push(n);
  return out;
}

const deviceLinks = (p: Project, controllers: readonly Id[]) =>
  Object.values(p.controlLinks).filter(
    (l): l is ControlLink & { target: { kind: 'device'; deviceId: Id } } =>
      l.target.kind === 'device' && controllers.includes(l.controllerId),
  );

export interface SwitchTerminal {
  id: 'output1' | 'output2' | 'travellerA' | 'travellerB';
  kind: 'output' | 'traveller';
  output: SwitchOutput | null;
  /** Ramena značky, na jejichž koncích svorky leží. */
  arms: number[];
  /** Připojené prvky: svítidla výstupu, nebo sousední spínač. */
  devices: Id[];
}

export function switchTerminals(p: Project, item: CatalogItem | null, id: Id): SwitchTerminal[] {
  const wiring = switchWiring(item);
  if (!wiring) return [];
  if (wiring === 'series')
    return ([1, 2] as const).map((output) => ({
      id: output === 1 ? 'output1' : 'output2',
      kind: 'output',
      output,
      arms: [output - 1],
      devices: deviceLinks(p, [id])
        .filter((l) => l.output === output)
        .map((l) => l.target.deviceId),
    }));
  const near = travellerNeighbours(p, id);
  return Array.from({ length: PAIRS[wiring] }, (_, i): SwitchTerminal => ({
    id: i === 0 ? 'travellerA' : 'travellerB',
    kind: 'traveller',
    output: null,
    arms: [i * 2, i * 2 + 1],
    devices: near[i] ? [near[i]] : [],
  }));
}

/** První výstup řazení 5 bez svítidla; jsou-li obsazené oba, výstup určí uživatel. */
function freeOutput(p: Project, item: CatalogItem | null, id: Id): SwitchOutput | null {
  return switchTerminals(p, item, id).find((x) => x.output && !x.devices.length)?.output ?? null;
}

/** Vazby všech spínačů skupiny na svítidlo, které ještě chybí. */
function groupLinks(
  p: Project,
  itemOf: ItemOf,
  controllers: readonly Id[],
  targetId: Id,
  fn: ControlFunction,
  output: SwitchOutput | null,
): Command[] {
  const target = itemOf(p.devices[targetId]!.catalogCode);
  return controllers.flatMap((controllerId): Command[] => {
    const own = deviceLinks(p, [controllerId]).filter((l) => l.target.deviceId === targetId);
    if (own.length && (!output || own.some((l) => l.output === output))) return [];
    // svítidlo s pětižilovým vývodem smí být na obou výstupech, jinak se vazba přeřadí
    const move = own.find((l) => !l.output) ?? (target?.symbol === 'lightOutlet5' ? null : own[0]);
    if (move && output) return [setControlLinkOutput({ id: move.id, output })];
    return [
      addControlLink({
        controllerId,
        target: { kind: 'device', deviceId: targetId },
        function: fn,
        output,
      }),
    ];
  });
}

/** Napětí LED prvků, které by připojení spojilo: od cíle ke zdroji a všechno za připojovaným prvkem. */
export function ledVoltages(p: Project, itemOf: ItemOf, deviceId: Id, targetId: Id): Set<number> {
  const out = new Set<number>();
  const add = (id: Id) => {
    const led = itemOf(p.devices[id]?.catalogCode ?? '')?.led;
    if (led?.voltageV) out.add(led.voltageV);
    return led;
  };
  for (const id of traceToPanel(p, targetId).path) if (add(id)?.role === 'supply') break;
  const index = childrenIndex(p);
  const seen = new Set<Id>();
  const walk = (id: Id) => {
    if (seen.has(id)) return;
    seen.add(id);
    add(id);
    (index.get(id) ?? []).forEach(walk);
  };
  walk(deviceId);
  return out;
}

/**
 * Připojení prvku za jiný prvek. Svítidlo za spínačem dostane rovnou i ovládací vazbu
 * (klasické světlo), u schodišťové skupiny od všech jejích spínačů.
 */
export function planConnectBehind(
  p: Project,
  itemOf: ItemOf,
  deviceId: Id,
  targetId: Id,
): SwitchPlan {
  const src = itemOf(p.devices[deviceId]!.catalogCode);
  const dst = itemOf(p.devices[targetId]!.catalogCode);
  const rule = connectToDeviceRule(src, dst);
  if (!rule.ok) return rule;
  if (dst && isInputModule(dst)) {
    const used = Object.values(p.connections).filter(
      (c) => c.to.kind === 'device' && c.to.deviceId === targetId && c.deviceId !== deviceId,
    ).length;
    if (used >= dst.knx!.channels!) return { ok: false, reason: 'inputsFull' };
  }
  if (isExtraLowVoltage(src) && ledVoltages(p, itemOf, deviceId, targetId).size > 1)
    return { ok: false, reason: 'ledVoltage' };
  const commands: Command[] = [
    connectDevice({ deviceId, to: { kind: 'device', deviceId: targetId } }),
  ];
  if (dst?.category === 'switch' && src?.category === 'luminaire') {
    const linked = deviceLinks(p, [targetId]).some((l) => l.target.deviceId === deviceId);
    commands.push(
      ...groupLinks(
        p,
        itemOf,
        staircaseGroup(p, targetId),
        deviceId,
        'switch',
        linked ? null : freeOutput(p, dst, targetId),
      ),
    );
  }
  return { ok: true, commands };
}

/**
 * Nový ovládaný prvek. Nepřipojené svítidlo se za klasický spínač rovnou i připojí, aby mezi
 * nimi byl vodič; svítidlo s vlastním připojením dostane jen vazbu.
 */
export function planControl(
  p: Project,
  itemOf: ItemOf,
  controllerId: Id,
  targetId: Id,
  fn: ControlFunction,
  output: SwitchOutput | null = null,
  binding?: KeyBinding,
): SwitchPlan {
  if (binding)
    return {
      ok: true,
      commands: [
        addControlLink({
          controllerId,
          target: { kind: 'device', deviceId: targetId },
          function: fn,
          binding,
        }),
      ],
    };
  const ctrl = itemOf(p.devices[controllerId]!.catalogCode);
  const target = itemOf(p.devices[targetId]!.catalogCode);
  const commands = groupLinks(p, itemOf, staircaseGroup(p, controllerId), targetId, fn, output);
  const to = { kind: 'device', deviceId: controllerId } as const;
  if (
    ctrl?.category === 'switch' &&
    isPowered(ctrl) &&
    target?.category === 'luminaire' &&
    isPowered(target) &&
    !connectionOfDevice(p, targetId) &&
    !wouldCreateCycle(p, targetId, to)
  )
    commands.unshift(connectDevice({ deviceId: targetId, to }));
  return commands.length ? { ok: true, commands } : { ok: false, reason: 'linkExists' };
}

/**
 * Propojení svorek dvou spínačů řazení 6 a 7. Spínač bez přívodu se připojí za druhý a obě
 * skupiny pak ovládají stejná svítidla.
 */
export function planTraveller(p: Project, itemOf: ItemOf, a: Id, b: Id): SwitchPlan {
  const wa = wiringOf(p, itemOf, a);
  const wb = wiringOf(p, itemOf, b);
  if (!wa || !wb || !PAIRS[wa] || !PAIRS[wb] || a === b)
    return { ok: false, reason: 'notStaircase' };
  const na = travellerNeighbours(p, a);
  if (na.includes(b)) return { ok: false, reason: 'travellerExists' };
  if (na.length >= PAIRS[wa] || travellerNeighbours(p, b).length >= PAIRS[wb])
    return { ok: false, reason: 'travellerFull' };
  const ga = staircaseGroup(p, a);
  if (ga.includes(b)) return { ok: false, reason: 'cycle' };
  const ca = connectionOfDevice(p, a);
  const cb = connectionOfDevice(p, b);
  const behind = (c: typeof ca, id: Id) => c?.to.kind === 'device' && c.to.deviceId === id;
  let from: Id;
  let to: Id;
  if (behind(ca, b)) [from, to] = [a, b];
  else if (behind(cb, a) || !cb) [from, to] = [b, a];
  else if (!ca) [from, to] = [a, b];
  else return { ok: false, reason: 'bothConnected' };
  const target = { kind: 'device', deviceId: to } as const;
  if (wouldCreateCycle(p, from, target)) return { ok: false, reason: 'cycle' };
  const group = [...ga, ...staircaseGroup(p, b)];
  const lights = new Map(deviceLinks(p, group).map((l) => [l.target.deviceId, l.function]));
  return {
    ok: true,
    commands: [
      connectDevice({ deviceId: from, to: target, traveller: true }),
      ...[...lights].flatMap(([id, fn]) => groupLinks(p, itemOf, group, id, fn, null)),
    ],
  };
}

/** Ovladače a svítidla, mezi nimiž už vede silový vodič (přímo nebo přes svorky skupiny). */
export function isWiredToController(p: Project, controllerId: Id, targetId: Id): boolean {
  const c = connectionOfDevice(p, targetId);
  return c?.to.kind === 'device' && staircaseGroup(p, controllerId).includes(c.to.deviceId);
}

// Doplňujeme pouze volné začátky větví, nikdy nepřepisujeme přívod.
export function planStripLinks(p: Project, itemOf: ItemOf, ids: readonly Id[]) {
  const links: { deviceId: Id; to: { kind: 'device'; deviceId: Id } }[] = [];
  const roots = new Set<Id>();
  let powered: Id | undefined;
  const fail = (error: string) => ({ links: [], error, powered: false });
  for (const id of ids) {
    const d = p.devices[id];
    if (!d || itemOf(d.catalogCode)?.led?.role !== 'strip') return fail('Neznámý LED pásek ' + id);
    const t = traceToPanel(p, id);
    if (t.cycle) return fail('V zapojení pásků je smyčka.');
    const root = t.path[t.path.length - 1]!;
    if (t.terminal || !ids.includes(root)) {
      if (powered && !traceToPanel(p, powered).path.includes(root))
        return fail('Pásky mají různé přívody. Zapojení upravte ručně.');
      powered ??= id;
    } else roots.add(root);
  }
  const anchor = powered ?? [...roots][0];
  if (anchor)
    for (const deviceId of roots) {
      if (deviceId === anchor) continue;
      if (p.devices[anchor]!.locked || p.devices[deviceId]!.locked)
        return fail('Pásek je zamčený.');
      const plan = planConnectBehind(p, itemOf, deviceId, anchor);
      if (!plan.ok) return fail('Pásky nelze propojit. Zkontrolujte napětí a počet kanálů.');
      links.push({ deviceId, to: { kind: 'device', deviceId: anchor } });
    }
  return { links, error: '', powered: !!powered && !!traceToPanel(p, powered).terminal };
}

export interface StripFeed {
  id: Id;
  /** Prvek, za který je úsek zapojený. */
  behind: Id | null;
  /** Skutečný kanál, který úsek řídí nebo napájí; null = přívod chybí. */
  to:
    | { kind: 'panel'; panelDeviceId: Id; channels: number[] }
    | { kind: 'controller' | 'supply'; deviceId: Id }
    | null;
}

const feedKey = (f: StripFeed) =>
  f.to && (f.to.kind === 'panel' ? `${f.to.panelDeviceId}/${f.to.channels}` : f.to.deviceId);

function stripFeed(p: Project, itemOf: ItemOf, id: Id): StripFeed {
  const { path, terminal } = traceToPanel(p, id);
  const own = connectionOfDevice(p, id)?.to;
  const behind = own?.kind === 'device' ? own.deviceId : null;
  const role = (x: Id) => itemOf(p.devices[x]?.catalogCode ?? '')?.led?.role;
  for (const kind of ['controller', 'supply'] as const) {
    const deviceId = path.find((x) => role(x) === kind);
    if (deviceId) return { id, behind, to: { kind, deviceId } };
  }
  const to = terminal && connectionOfDevice(p, path.at(-1)!)?.to;
  if (to?.kind !== 'panelDevice') return { id, behind, to: null };
  const channels = ledSpan(to, ledChannelCount(itemOf(p.devices[id]!.catalogCode)));
  return { id, behind, to: { kind: 'panel', panelDeviceId: to.panelDeviceId, channels } };
}

/** Skutečné přívody úseků jednoho světla: společný kanál, chybějící přívod a střet kanálů. */
export function stripFeeds(p: Project, itemOf: ItemOf, ids: readonly Id[]) {
  const isStrip = (id: Id) => itemOf(p.devices[id]?.catalogCode ?? '')?.led?.role === 'strip';
  const feeds = ids.filter(isStrip).map((id) => stripFeed(p, itemOf, id));
  const keys = new Set(feeds.map(feedKey));
  const missing = keys.delete(null);
  const state: 'none' | 'missing' | 'conflict' | 'shared' =
    keys.size > 1 ? 'conflict' : keys.size === 0 ? 'none' : missing ? 'missing' : 'shared';
  const rest = Object.keys(p.devices)
    .filter((id) => !ids.includes(id as Id) && isStrip(id as Id))
    .map((id) => stripFeed(p, itemOf, id as Id));
  return {
    feeds,
    state,
    /** Pásky mimo skupinu na stejném kanálu; svítí s ní. */
    others: rest.filter((f) => keys.has(feedKey(f))).map((f) => f.id),
    /** Pásky mimo skupinu, které zabírají jen část jejích kanálů. */
    overlaps: rest
      .filter(
        (f) =>
          !keys.has(feedKey(f)) &&
          feeds.some(
            (g) =>
              g.to?.kind === 'panel' &&
              f.to?.kind === 'panel' &&
              g.to.panelDeviceId === f.to.panelDeviceId &&
              g.to.channels.some((c) => f.to?.kind === 'panel' && f.to.channels.includes(c)),
          ),
      )
      .map((f) => f.id),
  };
}
