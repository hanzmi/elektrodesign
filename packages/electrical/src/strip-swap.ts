import type { CatalogItem } from '@ed/catalog';
import { type Command, type Connection, type Device, type Id, type Project } from '@ed/core';
import { updateDevice } from '@ed/geometry';
import { connectDevice, disconnectDevice } from './connection-commands';
import {
  type ConnectRefusal,
  connectToDeviceRule,
  connectToPanelDeviceRule,
  ledChannelCount,
  outputPairRule,
  suggestLedSpan,
} from './connections';
import { type ItemOf, ledPreviewGroups, ledWattsPerM } from './led';
import { ledVoltages } from './switch-wiring';

/** Příkon, tok a barvy pásku podle typu z katalogu (`stripProfile`). */
export function stripSettings(item: CatalogItem, lengthM: number) {
  const { watts, lumens, cool } = item.stripProfile!;
  const w = watts + (cool?.watts ?? 0),
    lm = lumens + (cool?.lumens ?? 0);
  return {
    led: { lengthM, wattsPerM: w, ...(cool ? { colorWattsPerM: [watts, cool.watts] } : {}) },
    light: { watts: w, lumens: lm, beamDeg: 120, ...(cool ? { warmShare: lumens / lm } : {}) },
  };
}

/** Hodnoty pásku po výměně: délka zůstává; obecný typ bez údajů nechá i dosavadní příkon a tok. */
function settingsAfter(
  p: Project,
  itemOf: ItemOf,
  d: Device,
  item: CatalogItem,
): Pick<Device, 'led' | 'light'> {
  const lengthM = d.led?.lengthM ?? null;
  // montáž a napájení typem pásku nejsou dané
  const { feed, profile, connectors } = d.led ?? {};
  const kept = {
    ...(feed ? { feed } : {}),
    ...(profile ? { profile } : {}),
    ...(connectors ? { connectors } : {}),
  };
  if (item.stripProfile) {
    const { led, light } = stripSettings(item, lengthM ?? 1);
    const { up, diffuserPct } = d.light ?? {};
    return {
      led: { ...led, lengthM, ...kept },
      light: { ...light, ...(up ? { up } : {}), ...(diffuserPct ? { diffuserPct } : {}) },
    };
  }
  const n = ledChannelCount(item);
  const wattsPerM = ledWattsPerM(p, itemOf, d.id);
  const own = d.led?.colorWattsPerM;
  const sameColors = ledChannelCount(itemOf(d.catalogCode)) === n;
  const colorWattsPerM =
    n === 1
      ? undefined
      : sameColors
        ? own
        : wattsPerM === null
          ? undefined
          : Array.from({ length: n }, () => wattsPerM / n);
  const { warmShare, ...light } = d.light ?? {};
  return {
    led: { lengthM, wattsPerM, ...(colorWattsPerM ? { colorWattsPerM } : {}), ...kept },
    ...(d.light
      ? {
          light: {
            ...(light as NonNullable<Device['light']>),
            ...(sameColors && warmShare !== undefined ? { warmShare } : {}),
          },
        }
      : {}),
  };
}

export interface StripSwapPlan {
  commands: Command[];
  /** Připojení, která s novým páskem nejdou zachovat, a proč. */
  dropped: { deviceId: Id; reason: ConnectRefusal }[];
  /** Pásky, které na aktoru dostanou jiné kanály. */
  moved: Id[];
}

/**
 * Výměna použitých LED pásků za jiný typ z katalogu. Poloha, délka, skupina světla i vyhovující
 * zapojení zůstávají; zamčené pásky se nemění. Spojení, kterému nový pásek nevyhoví (napětí,
 * počet barev, obsazené kanály), se odpojí a plán ho vyjmenuje.
 */
export function planStripSwap(
  p: Project,
  itemOf: ItemOf,
  deviceIds: readonly Id[],
  code: string,
): StripSwapPlan {
  const plan: StripSwapPlan = { commands: [], dropped: [], moved: [] };
  const item = itemOf(code);
  if (item?.led?.role !== 'strip') return plan;
  const swapped = new Set(
    deviceIds.filter((id) => {
      const d = p.devices[id];
      return d && !d.locked && itemOf(d.catalogCode)?.led?.role === 'strip';
    }),
  );
  for (const id of swapped)
    plan.commands.push(
      updateDevice({ id, catalogCode: code, ...settingsAfter(p, itemOf, p.devices[id]!, item) }),
    );

  // stav po výměně; připojení k aktoru se do něj vracejí po jednom, aby si nepřekážela
  const next: Project = {
    ...p,
    devices: { ...p.devices },
    connections: { ...p.connections },
  };
  for (const id of swapped) next.devices[id] = { ...p.devices[id]!, catalogCode: code };
  const at = (x: Project, id: Id) => itemOf(x.devices[id]?.catalogCode ?? '');
  const channelsOf = (id: Id) => ledChannelCount(at(next, id));
  const drop = (c: Connection, reason: ConnectRefusal) => {
    delete next.connections[c.id];
    plan.dropped.push({ deviceId: c.deviceId, reason });
    plan.commands.push(disconnectDevice({ deviceId: c.deviceId }));
  };

  const links = Object.values(p.connections);
  // sousedé v řetězu: jen spojení, které bylo v pořádku a výměnou přestalo být
  const chain = links.flatMap((c) =>
    c.to.kind === 'device' && (swapped.has(c.deviceId) || swapped.has(c.to.deviceId))
      ? [{ c, target: c.to.deviceId }]
      : [],
  );
  for (const { c, target } of chain) {
    const rule = connectToDeviceRule(at(next, c.deviceId), at(next, target));
    if (!rule.ok && connectToDeviceRule(at(p, c.deviceId), at(p, target)).ok) drop(c, rule.reason);
  }
  // napětí zdroje i přes ovladač, který sám napětí nemá
  for (const { c, target } of chain)
    if (
      next.connections[c.id] &&
      ledVoltages(next, itemOf, c.deviceId, target).size > 1 &&
      ledVoltages(p, itemOf, c.deviceId, target).size <= 1
    )
      drop(c, 'ledVoltage');

  const direct = links.flatMap((c) =>
    c.to.kind === 'panelDevice' && swapped.has(c.deviceId) ? [{ c, to: c.to }] : [],
  );
  for (const { c } of direct) delete next.connections[c.id];
  for (const { c, to } of direct) {
    const pd = p.panelDevices[to.panelDeviceId];
    if (!pd) continue;
    const n = ledChannelCount(item);
    const sameCount = ledChannelCount(at(p, c.deviceId)) === n;
    const fits = connectToPanelDeviceRule(item, pd);
    if (!fits.ok && connectToPanelDeviceRule(at(p, c.deviceId), pd).ok) {
      drop(c, fits.reason);
      continue;
    }
    if (sameCount) {
      next.connections[c.id] = c;
      continue;
    }
    const check = (channel: number, more: number[]) =>
      outputPairRule(
        next,
        c.deviceId,
        { panelDeviceId: pd.id, channel, more },
        (id) => at(next, id)?.category ?? null,
        channelsOf,
      );
    let span = Array.from({ length: n }, (_, i) => to.channel + i);
    let rule = check(span[0]!, span.slice(1));
    if (!rule.ok) {
      const other = suggestLedSpan(next, c.deviceId, pd.id, channelsOf, to.channel);
      if (other && check(other[0]!, other.slice(1)).ok) {
        span = other;
        rule = { ok: true };
      }
    }
    if (!rule.ok) {
      drop(c, rule.reason);
      continue;
    }
    const target = {
      kind: 'panelDevice' as const,
      panelDeviceId: pd.id,
      channel: span[0]!,
      ...(n > 1 ? { more: span.slice(1) } : {}),
    };
    next.connections[c.id] = { ...c, to: target };
    plan.moved.push(c.deviceId);
    plan.commands.push(connectDevice({ deviceId: c.deviceId, to: target, origin: c.origin }));
  }
  return plan;
}

/** Pásky tvořící s daným páskem jedno světlo: společná skupina, výstup, nebo kabel mezi pásky. */
export function stripLightMembers(p: Project, itemOf: ItemOf, id: Id): Id[] {
  const strips = Object.values(p.devices)
    .filter((d) => itemOf(d.catalogCode)?.led?.role === 'strip')
    .map((d) => d.id);
  const { groups } = ledPreviewGroups(p, itemOf, strips);
  const isStrip = new Set(strips);
  const wired = Object.values(p.connections).flatMap((c) =>
    c.to.kind === 'device' && isStrip.has(c.deviceId) && isStrip.has(c.to.deviceId)
      ? [[c.deviceId, c.to.deviceId] as const]
      : [],
  );
  const out = new Set([id]);
  for (let size = 0; size !== out.size;) {
    size = out.size;
    const keys = new Set([...out].map((x) => groups.get(x)));
    for (const x of strips) if (keys.has(groups.get(x))) out.add(x);
    for (const [a, b] of wired) if (out.has(a) || out.has(b)) out.add(a).add(b);
  }
  return strips.filter((x) => out.has(x));
}

/** Co vyměnit: jen daný úsek, celé světlo, nebo všechny pásky stejného typu. */
export const STRIP_SWAP_SCOPES = ['one', 'light', 'type'] as const;
export type StripSwapScope = (typeof STRIP_SWAP_SCOPES)[number];

/** Pásky v jednotlivých rozsazích výměny; zamčené sousedy výměna vynechá. */
export function stripSwapScopes(p: Project, itemOf: ItemOf, id: Id): Record<StripSwapScope, Id[]> {
  const free = (ids: Id[]) => ids.filter((x) => !p.devices[x]!.locked);
  const code = p.devices[id]?.catalogCode;
  return {
    one: [id],
    light: free(stripLightMembers(p, itemOf, id)),
    type: free(
      Object.values(p.devices)
        .filter((d) => d.catalogCode === code)
        .map((d) => d.id),
    ),
  };
}
