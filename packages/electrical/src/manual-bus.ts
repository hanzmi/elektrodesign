import type { CatalogItem } from '@ed/catalog';
import type { Command, Id, IdGenerator, Project } from '@ed/core';
import { panelByDevice } from './connections';
import { isKnxDevice } from './proposal';
import { busLineChain } from './routing/specs';
import { addBusLine, setBusLineOrder, setBusMember, updateBusLine } from './wiring-commands';
import { cableOf, setCableFree, setCableEntry } from './cable-commands';

export const busMemberAt = (p: Project, id: Id) =>
  Object.values(p.busMembers).find((m) => m.member.kind === 'device' && m.member.deviceId === id);

/** Vloží přístroj za vybraný bod řetězu. Pořadí ostatních účastníků zůstane stejné. */
export function planBusLink(
  p: Project,
  id: Id,
  prev: Id,
  itemOf: (code: string) => CatalogItem | null,
  ids: IdGenerator,
  chosen?: Id,
): { commands: Command[] } | { error: string } {
  const device = p.devices[id],
    before = p.devices[prev];
  const panel = panelByDevice(p, prev);
  if (
    !device ||
    !before ||
    id === prev ||
    !isKnxDevice(itemOf(device.catalogCode)) ||
    (!panel && !isKnxDevice(itemOf(before.catalogCode)))
  )
    return { error: 'Vyberte jiný přístroj KNX nebo rozvaděč.' };
  const source = busMemberAt(p, id),
    target = busMemberAt(p, prev);
  if (source && target && source.lineId !== target.lineId)
    return { error: 'Přístroje patří do různých linií KNX.' };
  const lines = Object.values(p.busLines);
  const matches = panel ? lines.filter((l) => l.panelId === panel.id) : [];
  if (panel && !source && !chosen && matches.length > 1)
    return { error: 'Rozvaděč má více linií. Vyberte linii v seznamu.' };
  const lineId = source?.lineId ?? target?.lineId ?? chosen ?? matches[0]?.id ?? ids.next();
  const line = p.busLines[lineId];
  if (chosen && (!line || chosen !== lineId || !panel || line.panelId !== panel.id))
    return { error: 'Vyberte odpovídající linii KNX.' };
  if (panel && line?.panelId && line.panelId !== panel.id)
    return { error: 'Linie patří jinému rozvaděči.' };
  const commands: Command[] = [];
  if (!line) {
    let n = 1;
    while (lines.some((l) => l.area === 1 && l.line === n)) n++;
    if (n > 15) return { error: 'V oblasti 1 není další volná linie.' };
    commands.push(addBusLine({ id: lineId, area: 1, line: n, panelId: panel?.id ?? null }));
  } else if (panel && !line.panelId)
    commands.push(updateBusLine({ id: lineId, panelId: panel.id }));
  const old = line ? busLineChain(p, lineId) : { chain: [], start: null };
  const order = old.chain.filter((x) => x !== id);
  if (!panel && !order.includes(prev)) order.push(prev);
  order.splice(panel ? 0 : order.indexOf(prev) + 1, 0, id);
  const occupied = new Set(
    Object.values(p.busMembers)
      .filter((m) => m.lineId === lineId)
      .map((m) => m.index),
  );
  for (const x of order) {
    const member = busMemberAt(p, x);
    if (member && x !== id && x !== prev) continue;
    let index = member?.index ?? 1;
    if (!member) while (occupied.has(index)) index++;
    if (index > 255) return { error: 'Na linii už není volná fyzická adresa.' };
    occupied.add(index);
    if (!member || member.origin === 'auto')
      commands.push(setBusMember({ lineId, index, member: { kind: 'device', deviceId: x } }));
  }
  commands.push(setBusLineOrder({ lineId, order }));
  for (const [i, x] of order.entries()) {
    const oldIndex = old.chain.indexOf(x);
    const from = oldIndex < 0 ? null : oldIndex === 0 ? old.start : old.chain[oldIndex - 1];
    const to = i === 0 ? (panel?.deviceId ?? old.start) : order[i - 1];
    const cable = cableOf(p, x, 'bus');
    if (
      from !== to &&
      (cable?.locked || cable?.frozen || cable?.bends.length || cable?.viaRoutes.length)
    )
      return {
        error:
          'Změna by přesměrovala zamčený nebo ručně tvarovaný kabel KNX. Nejdřív upravte jeho vedení.',
      };
    if (!to || from === to || p.devices[x]!.floorId !== p.devices[to]!.floorId) continue;
    if (!cable?.free) commands.push(setCableFree({ deviceId: x, kind: 'bus', free: true }));
    if (!cable?.entry) {
      const a = p.devices[x]!,
        b = p.devices[to]!;
      const entry =
        a.mounting === 'ceiling' || b.mounting === 'ceiling'
          ? 'ceilingConduit'
          : (a.cableEntry ?? b.cableEntry ?? 'floorConduit');
      commands.push(setCableEntry({ deviceId: x, kind: 'bus', entry }));
    }
  }
  return { commands };
}
