import type { CatalogItem, RoomTemplate } from '@ed/catalog';
import {
  DEFAULT_KNX_SCHEME,
  GA_AREAS,
  GA_ROLES,
  KNX_BUS_KINDS,
  type BusMemberRef,
  type Command,
  type ControlFunction,
  type ControlTarget,
  type GaRole,
  type Id,
  type IdGenerator,
  type KeyBinding,
  type KnxScheme,
  type Project,
  CommandError,
  SCENE_DPT,
  centralMiddle,
  gaAreaOf,
  gaFunctionOf,
} from '@ed/core';
import { addControlLink } from './connection-commands';
import { type KnxElement, type KnxIndex, type KnxSkipped, knxIndex } from './knx-elements';
import {
  type RoomMatch,
  type RoomRequest,
  type TemplateConflict,
  matchRooms,
} from './knx-templates';
import { deviceInfos, isKnxDevice } from './proposal';
import {
  addBusLine,
  parseGroupAddress,
  setBusMember,
  setGroupAddress,
  setKnxScheme,
} from './wiring-commands';

/**
 * Návrh KNX: skupinové adresy z osazených přístrojů, vazby kláves ze šablon místností a fyzické
 * adresy. Čistá funkce; výsledek jsou položky, které uživatel jednotlivě vyřadí a zbytek potvrdí
 * jako jednu dávku. Existující adresy ani vazby nemění, jen doplňuje chybějící.
 */

type Infos = ReturnType<typeof deviceInfos>;

export type KnxPlanItem = {
  /** Stálý klíč položky (vyřazení z návrhu). */
  key: string;
  /** Klíč položky, bez které tato nejde provést. */
  requires?: string;
  roomId: Id | null;
  commands: Command[];
} & (
  | {
      kind: 'groupAddress';
      /** Zástupný prvek; null = centrální povel nebo sada scén. */
      deviceId: Id | null;
      role: GaRole | 'scene';
      address: string;
      name: string;
      dpt: string;
      verify: boolean;
    }
  | {
      kind: 'controlLink';
      controllerId: Id;
      /** Zástupný prvek ovládané funkce. */
      deviceId: Id;
      target: ControlTarget;
      function: ControlFunction;
      binding: KeyBinding | null;
    }
  | { kind: 'busLine'; address: string }
  | { kind: 'busMember'; member: BusMemberRef; address: string }
);

export interface KnxPlan {
  items: KnxPlanItem[];
  /** Uložení výchozího schématu; provede se jen s aspoň jednou skupinovou adresou. */
  setup: Command[];
  rooms: RoomMatch[];
  conflicts: TemplateConflict[];
  skipped: KnxSkipped[];
}

export interface KnxPlanRequest {
  /** Šablony použité v místnostech. */
  rooms?: RoomRequest[];
  /** Skupinové adresy: všech funkcí, jen funkcí spárovaných se šablonou, nebo žádné. */
  groupAddresses: 'all' | 'matched' | 'none';
  /** Doplnit fyzické adresy přístrojům, které ji nemají. */
  busAddresses?: boolean;
}

export interface KnxPlanOptions {
  itemOf: (code: string) => CatalogItem | null;
  ids: IdGenerator;
  templates: readonly RoomTemplate[];
}

/** V hlavní skupině nebo na linii už není volné místo. */
export class KnxRangeError extends CommandError {
  override readonly name = 'KnxRangeError';
}

export const knxSchemeOf = (p: Pick<Project, 'knxScheme'>): KnxScheme =>
  p.knxScheme ?? DEFAULT_KNX_SCHEME;

/** Pořadí podskupin: od 1, nula až nakonec (0/0/0 je vyhrazená). */
const subOrder = (main: number): number[] => {
  const out = Array.from({ length: 255 }, (_, i) => i + 1);
  return main === 0 ? out : [...out, 0];
};

const compareText = (a: string, b: string) => a.localeCompare(b, 'cs', { numeric: true });

/** Funkce v pořadí oblast → podlaží → místnost → poloha, vždy stejně pro stejný projekt. */
function sortElements(elements: readonly KnxElement[], infos: Infos): KnxElement[] {
  const rank = (e: KnxElement) => {
    const i = infos.get(e.deviceId)!;
    return { area: GA_AREAS.indexOf(e.kind), i };
  };
  return [...elements].sort((x, y) => {
    const a = rank(x);
    const b = rank(y);
    return (
      a.area - b.area ||
      a.i.floorIndex - b.i.floorIndex ||
      Number(a.i.roomId === null) - Number(b.i.roomId === null) ||
      compareText(a.i.roomNumber, b.i.roomNumber) ||
      a.i.y - b.i.y ||
      a.i.x - b.i.x ||
      (x.key < y.key ? -1 : 1)
    );
  });
}

/** Skupinové adresy, které funkcím chybějí. `only` = klíče funkcí; bez něj všechny. */
export function planGroupAddresses(
  p: Project,
  opts: Pick<KnxPlanOptions, 'itemOf' | 'ids'>,
  only?: ReadonlySet<string>,
  index: KnxIndex = knxIndex(p, opts.itemOf),
): KnxPlanItem[] {
  const scheme = knxSchemeOf(p);
  const infos = deviceInfos(p, opts.itemOf);
  const roleAt = (role: GaRole) =>
    `${scheme.areas[gaAreaOf(role)].main}/${scheme.roles[role].middle}`;
  const used = new Set(Object.values(p.groupAddresses).map((g) => g.address));
  const columns = new Map(
    GA_AREAS.map((area) => [area, GA_ROLES.filter((r) => gaAreaOf(r) === area).map(roleAt)]),
  );
  // barva světla je v jiné hlavní skupině, číslo má mít stejné
  const free = (e: KnxElement, sub: number) =>
    [...columns.get(e.kind)!, ...e.roles.map((r) => roleAt(r.role))].every(
      (group) => !used.has(`${group}/${sub}`),
    );

  // pojmenování: „101 Zádveří – LED pásek 2 – spínání“; pořadí jen u víc stejných prvků
  const roomText = (e: KnxElement) => {
    const i = infos.get(e.deviceId)!;
    return i.roomId ? [i.roomNumber, p.rooms[i.roomId]!.name].filter(Boolean).join(' ') : '';
  };
  const baseText = (e: KnxElement) => {
    const { device, item } = infos.get(e.deviceId)!;
    const own = device.label.trim() || item?.name || device.catalogCode;
    return [roomText(e), own].filter(Boolean).join(' – ');
  };
  const stems = new Map<string, string>();
  const takenStems = new Set<string>();
  for (const e of index.elements)
    for (const [role, g] of index.addressesOf(e)) {
      if (role === 'scene') continue;
      const end = ` – ${scheme.roles[role].name}`;
      if (!g.name.endsWith(end)) continue;
      const stem = g.name.slice(0, -end.length);
      takenStems.add(stem);
      if (!stems.has(e.key)) stems.set(e.key, stem);
    }
  const sameBase = new Map<string, number>();
  for (const e of index.elements) sameBase.set(baseText(e), (sameBase.get(baseText(e)) ?? 0) + 1);
  const stemOf = (e: KnxElement): string => {
    const known = stems.get(e.key);
    if (known) return known;
    const base = baseText(e);
    let stem = base;
    if (sameBase.get(base)! > 1 || takenStems.has(base)) {
      let n = takenStems.has(base) ? 2 : 1;
      while (takenStems.has(`${base} ${n}`)) n++;
      stem = `${base} ${n}`;
    }
    takenStems.add(stem);
    stems.set(e.key, stem);
    return stem;
  };

  const out: KnxPlanItem[] = [];
  for (const e of sortElements(index.elements, infos)) {
    // pořadí názvů se drží i u funkcí, které se teď nenavrhují
    const stem = stemOf(e);
    if (only && !only.has(e.key)) continue;
    const have = index.addressesOf(e);
    const missing = e.roles.filter((r) => !have.has(r.role));
    if (missing.length === 0) continue;
    const area = scheme.areas[e.kind];
    const fits = (sub: number) => missing.every((r) => !used.has(`${roleAt(r.role)}/${sub}`));
    // doplnění funkce, která už adresy má: stejná podskupina, je-li ve zbylých rolích volná
    let sub: number | undefined;
    for (const [role, g] of have) {
      const a = role === 'scene' ? null : parseGroupAddress(g.address);
      if (a && `${a[0]}/${a[1]}` === roleAt(role as GaRole) && fits(a[2])) {
        sub = a[2];
        break;
      }
    }
    sub ??= subOrder(area.main).find((n) => free(e, n));
    if (sub === undefined)
      throw new KnxRangeError(
        `Hlavní skupina ${area.main} (${area.name}) je plná: pro „${stem}“ už není volná podskupina 0–255. Uvolněte adresy nebo upravte schéma.`,
      );
    for (const { role, verify } of missing) {
      const address = `${roleAt(role)}/${sub}`;
      used.add(address);
      const { dpt, name: roleName } = scheme.roles[role];
      const name = `${stem} – ${roleName}`;
      out.push({
        kind: 'groupAddress',
        key: `ga:${e.key}#${role}`,
        roomId: infos.get(e.deviceId)!.roomId,
        deviceId: e.deviceId,
        role,
        address,
        name,
        dpt,
        verify,
        commands: [
          setGroupAddress({
            id: opts.ids.next(),
            origin: 'auto',
            target: e.target,
            function: gaFunctionOf(role),
            role,
            address,
            name,
            dpt,
            ...(verify ? { verify: true as const } : {}),
          }),
        ],
      });
    }
  }
  if (!only) out.push(...centralAddresses(p, scheme, used, opts.ids));
  return out;
}

/** Adresy centrálních povelů a scén, které je nemají, ve vyhrazené hlavní skupině. */
function centralAddresses(
  p: Project,
  scheme: KnxScheme,
  used: Set<string>,
  ids: IdGenerator,
): KnxPlanItem[] {
  const have = new Set(
    Object.values(p.groupAddresses).flatMap((g) =>
      g.target.kind === 'function' ? [g.target.functionId] : [],
    ),
  );
  const out: KnxPlanItem[] = [];
  const main = scheme.central.main;
  const missing = Object.values(p.knxFunctions)
    .flatMap((f) => (f.kind === 'central' || f.kind === 'scenes' ? [f] : []))
    .filter((f) => !have.has(f.id))
    .sort((a, b) => compareText(a.name, b.name) || (a.id < b.id ? -1 : 1));
  for (const f of missing) {
    const role = f.kind === 'central' ? f.role : 'scene';
    const group = `${main}/${centralMiddle(role)}`;
    const sub = subOrder(main).find((n) => !used.has(`${group}/${n}`));
    if (sub === undefined)
      throw new KnxRangeError(`Střední skupina ${group} centrálních funkcí je plná.`);
    const address = `${group}/${sub}`;
    used.add(address);
    const dpt = role === 'scene' ? SCENE_DPT : scheme.roles[role].dpt;
    out.push({
      kind: 'groupAddress',
      key: `ga:f:${f.id}`,
      roomId: f.scope.kind === 'room' ? f.scope.roomId : null,
      deviceId: null,
      role,
      address,
      name: f.name,
      dpt,
      verify: false,
      commands: [
        setGroupAddress({
          id: ids.next(),
          origin: 'auto',
          target: { kind: 'function', functionId: f.id },
          function: role === 'scene' ? 'scene' : gaFunctionOf(role),
          ...(role === 'scene' ? {} : { role }),
          address,
          name: f.name,
          dpt,
        }),
      ],
    });
  }
  return out;
}

const refKey = (m: BusMemberRef) => (m.kind === 'device' ? m.deviceId : m.panelDeviceId);

/**
 * Fyzické adresy přístrojům bez adresy: první volný index linie. Přístroj patří na linii svého
 * rozvaděče; rozvaděč bez vlastní linie i zdroje KNX se připojí na nejbližší existující. Novou
 * linii založí jen projektu bez linií nebo rozvaděči s vlastním zdrojem.
 */
export function planBusAddresses(
  p: Project,
  opts: Pick<KnxPlanOptions, 'itemOf' | 'ids'>,
): KnxPlanItem[] {
  const addressed = new Set(Object.values(p.busMembers).map((m) => refKey(m.member)));
  const infos = deviceInfos(p, opts.itemOf);
  const at = (panelId: Id) => infos.get(p.panels[panelId]!.deviceId);
  const nearest = <T extends { panelId: Id | null }>(
    from: Id,
    list: readonly T[],
  ): T | undefined => {
    const a = infos.get(from);
    const score = (x: T) => {
      const b = x.panelId ? at(x.panelId) : undefined;
      if (!a || !b) return Infinity;
      return Math.abs(a.floorIndex - b.floorIndex) * 1e9 + Math.hypot(a.x - b.x, a.y - b.y);
    };
    return list.reduce<T | undefined>(
      (best, x) => (!best || score(x) < score(best) ? x : best),
      undefined,
    );
  };

  const lines = Object.values(p.busLines)
    .map((l) => ({ id: l.id, panelId: l.panelId, area: l.area, line: l.line, key: '' }))
    .sort((a, b) => a.area - b.area || a.line - b.line);
  const taken = new Map<Id, Set<number>>(lines.map((l) => [l.id, new Set<number>()]));
  for (const m of Object.values(p.busMembers)) taken.get(m.lineId)?.add(m.index);
  const out: KnxPlanItem[] = [];
  const newLine = (panelId: Id) => {
    let n = 1;
    while (lines.some((l) => l.area === 1 && l.line === n)) n++;
    if (n > 15) throw new KnxRangeError('V oblasti 1 už není volná linie 1–15.');
    const id = opts.ids.next();
    const line = { id, panelId, area: 1, line: n, key: `line:1.${n}` };
    lines.push(line);
    taken.set(id, new Set());
    out.push({
      kind: 'busLine',
      key: line.key,
      roomId: null,
      address: `1.${n}`,
      commands: [addBusLine({ id, area: 1, line: n, panelId, origin: 'auto' })],
    });
    return line;
  };
  const hasPsu = (panelId: Id) =>
    Object.values(p.panelDevices).some((d) => d.panelId === panelId && d.kind === 'knxPsu');
  const lineOfPanel = (panelId: Id) =>
    lines.find((l) => l.panelId === panelId) ??
    (lines.length === 0 || hasPsu(panelId)
      ? newLine(panelId)
      : (nearest(p.panels[panelId]!.deviceId, lines) ?? lines[0]!));
  const assign = (member: BusMemberRef, line: (typeof lines)[number], roomId: Id | null) => {
    const set = taken.get(line.id)!;
    let index = 1;
    while (set.has(index)) index++;
    if (index > 255)
      throw new KnxRangeError(
        `Linie ${line.area}.${line.line} je plná (1–255). Založte další linii.`,
      );
    set.add(index);
    out.push({
      kind: 'busMember',
      key: `pa:${refKey(member)}`,
      ...(line.key ? { requires: line.key } : {}),
      roomId,
      member,
      address: `${line.area}.${line.line}.${index}`,
      commands: [
        setBusMember({ id: opts.ids.next(), member, lineId: line.id, index, origin: 'auto' }),
      ],
    });
  };

  const inPanels = Object.values(p.panelDevices)
    .filter((d) => KNX_BUS_KINDS.includes(d.kind) && !addressed.has(d.id))
    .sort(
      (a, b) =>
        compareText(p.panels[a.panelId]?.label ?? '', p.panels[b.panelId]?.label ?? '') ||
        compareText(a.label, b.label) ||
        (a.id < b.id ? -1 : 1),
    );
  for (const d of inPanels)
    assign({ kind: 'panelDevice', panelDeviceId: d.id }, lineOfPanel(d.panelId), null);
  const inRooms = [...infos.values()]
    .filter((i) => isKnxDevice(i.item) && !addressed.has(i.id))
    .sort(
      (a, b) =>
        a.floorIndex - b.floorIndex ||
        compareText(a.roomNumber, b.roomNumber) ||
        a.y - b.y ||
        a.x - b.x ||
        (a.id < b.id ? -1 : 1),
    );
  const panels = Object.values(p.panels).map((x) => ({ id: x.id, panelId: x.id }));
  for (const i of inRooms) {
    const panel = lines.length === 0 ? nearest(i.id, panels) : undefined;
    const line = nearest(i.id, lines) ?? (panel ? newLine(panel.id) : undefined);
    if (line) assign({ kind: 'device', deviceId: i.id }, line, i.roomId);
  }
  return out;
}

export function planKnx(p: Project, request: KnxPlanRequest, opts: KnxPlanOptions): KnxPlan {
  const index = knxIndex(p, opts.itemOf);
  const matched = matchRooms(p, request.rooms ?? [], index, opts);
  const items: KnxPlanItem[] = matched.links.map((l) => ({
    kind: 'controlLink',
    key: `link:${l.controllerId}:${l.binding ? `${l.binding.key}${l.binding.long ? 'L' : 'S'}` : l.element.key}`,
    roomId: l.roomId,
    controllerId: l.controllerId,
    deviceId: l.element.deviceId,
    target: l.element.target,
    function: l.function,
    binding: l.binding,
    commands: [
      addControlLink({
        id: opts.ids.next(),
        origin: 'auto',
        controllerId: l.controllerId,
        target: l.element.target,
        function: l.function,
        ...(l.binding ? { binding: l.binding } : {}),
      }),
    ],
  }));
  if (request.groupAddresses !== 'none')
    items.push(
      ...planGroupAddresses(
        p,
        opts,
        request.groupAddresses === 'matched' ? matched.elementKeys : undefined,
        index,
      ),
    );
  if (request.busAddresses) items.push(...planBusAddresses(p, opts));
  return {
    items,
    setup:
      p.knxScheme && p.groupAddressScheme === 'roles'
        ? []
        : [setKnxScheme({ scheme: knxSchemeOf(p) })],
    rooms: matched.rooms,
    conflicts: matched.conflicts,
    skipped: index.skipped,
  };
}

/** Položky, které zbudou po vyřazení (i těch, jež na vyřazených závisejí). */
export function selectedKnxItems(
  plan: Pick<KnxPlan, 'items'>,
  excluded: ReadonlySet<string> = new Set(),
): KnxPlanItem[] {
  return plan.items.filter(
    (i) => !excluded.has(i.key) && !(i.requires !== undefined && excluded.has(i.requires)),
  );
}

/** Příkazy vybraných položek v pořadí provedení; prázdné = není co měnit. */
export function knxPlanCommands(
  plan: Pick<KnxPlan, 'items' | 'setup'>,
  excluded?: ReadonlySet<string>,
): Command[] {
  const items = selectedKnxItems(plan, excluded);
  return [
    ...(items.some((i) => i.kind === 'groupAddress') ? plan.setup : []),
    ...items.flatMap((i) => i.commands),
  ];
}
