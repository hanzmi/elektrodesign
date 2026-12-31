import { searchTerms, searchText, type CatalogItem } from '@ed/catalog';
import type { Id, PanelDeviceKind, Project, RackDeviceKind, UnitKind } from '@ed/core';
import { resolveDevice, resolveFloorRooms, roomChoices, roomFinder } from '@ed/geometry';
import { circuitLabels } from './connections';
import { type MarkedPart, markOfPiece, markedParts } from './foundation-search';
import type { FoundationPart } from './project-bom';
import { SEARCH_KINDS, type SearchKind } from './search-kinds';

export interface SearchObject {
  kind: SearchKind;
  /** U kabelu ID prvku, ke kterému vede. */
  id: Id;
  label: string;
  /** Druh přístroje, výrobek nebo název adresy. */
  detail: string;
  floorId: Id | null;
  room: string;
  /** Konec ID, jen když by jinak dva výsledky vypadaly stejně. */
  tail: string;
  /** Kam vede značka základů nebo uzemnění. */
  part?: FoundationPart;
}
export interface SearchIndex {
  objects: SearchObject[];
  /** Upravené texty ve stejném pořadí jako `objects`. */
  texts: { label: string; all: string }[];
}
/** České názvy druhů; bez nich se hledá podle klíčů modelu. */
export interface SearchNames {
  unnamed: string;
  panelDevice: (kind: PanelDeviceKind) => string;
  rackDevice: (kind: RackDeviceKind) => string;
  unit: (kind: UnitKind) => string;
  wall: string;
  opening: string;
  cable: string;
  foundation: (what: MarkedPart['what']) => string;
  /** Jiná slova pro kategorii katalogu, která se nevypisují („lampa“ u svítidla). */
  category?: (category: CatalogItem['category']) => string;
}

/** Objekty otevřeného projektu pro hledání. Deník, doklady ani výdaje neobsahuje. */
export function searchIndex(
  p: Project,
  itemOf: (code: string) => CatalogItem | null | undefined,
  names: SearchNames,
): SearchIndex {
  const objects: SearchObject[] = [];
  const texts: SearchIndex['texts'] = [];
  /** `words`: kód výrobku a další slova, která se nevypisují. null = najde se jen podle ID. */
  const add = (o: Omit<SearchObject, 'tail'>, words: string | null = '') => {
    objects.push({ ...o, tail: '' });
    const floor = o.floorId ? (p.floors[o.floorId]?.name ?? '') : '';
    texts.push({
      label: searchText(o.label),
      all: words === null ? '' : searchText([o.label, o.detail, o.room, floor, words].join(' ')),
    });
  };
  const roomName = new Map<Id, string>();
  for (const floorId of p.floorOrder)
    for (const r of roomChoices(p, names.unnamed, floorId)) {
      roomName.set(r.id, r.label);
      add({ kind: 'room', id: r.id, label: r.label, detail: '', floorId, room: '' });
    }
  const find = roomFinder(p);
  const roomOf = (deviceId: Id) => roomName.get(find(deviceId) ?? ('' as Id)) ?? '';
  const at = (deviceId: Id) => ({
    floorId: p.devices[deviceId]?.floorId ?? null,
    room: roomOf(deviceId),
  });

  for (const x of Object.values(p.panels))
    add({ kind: 'panel', id: x.id, label: x.label || '?', detail: '', ...at(x.deviceId) });
  for (const d of Object.values(p.panelDevices)) {
    const panel = p.panels[d.panelId];
    if (!panel) continue;
    const rating = d.ratedCurrentA ? `${d.characteristic ?? ''}${d.ratedCurrentA} A` : '';
    add(
      {
        kind: 'circuit',
        id: d.id,
        label: `${panel.label || '?'}/${d.label || '?'}`,
        detail: [names.panelDevice(d.kind), rating].filter(Boolean).join(' '),
        ...at(panel.deviceId),
      },
      d.modelCode ?? '',
    );
  }
  for (const x of Object.values(p.racks))
    add({ kind: 'rack', id: x.id, label: x.label || '?', detail: '', ...at(x.deviceId) });
  for (const d of Object.values(p.rackDevices)) {
    const rack = p.racks[d.rackId];
    if (!rack) continue;
    add(
      {
        kind: 'rackDevice',
        id: d.id,
        label: `${rack.label || '?'}/${d.label || '?'}`,
        detail: names.rackDevice(d.kind),
        ...at(rack.deviceId),
      },
      d.modelCode ?? '',
    );
  }
  const labels = circuitLabels(p, (id) => itemOf(p.devices[id]!.catalogCode)?.category ?? null);
  for (const d of Object.values(p.devices)) {
    const item = itemOf(d.catalogCode);
    const name = item?.name ?? d.catalogCode;
    const label = labels.get(d.id) ?? '';
    const place = at(d.id);
    // vlastní označení prvku je to, co člověk zná; výrobek zůstane v podrobnostech
    add(
      {
        kind: 'device',
        id: d.id,
        label: d.label || name,
        detail: [d.label && name, label].filter(Boolean).join(' · '),
        ...place,
      },
      [d.catalogCode, item && names.category?.(item.category)].filter(Boolean).join(' '),
    );
    if (label)
      add({ kind: 'cable', id: d.id, label, detail: `${names.cable} · ${name}`, ...place });
  }
  for (const u of Object.values(p.units)) {
    const kind = names.unit(u.kind);
    add({
      kind: 'unit',
      id: u.id,
      label: u.name || kind,
      detail: u.name ? kind : '',
      floorId: u.floorId,
      room: '',
    });
  }
  for (const g of Object.values(p.groupAddresses))
    add({ kind: 'address', id: g.id, label: g.address, detail: g.name, floorId: null, room: '' });
  // stěny a otvory jméno nemají, najdou se jen podle ID
  for (const w of Object.values(p.walls))
    add(
      { kind: 'wall', id: w.id, label: names.wall, detail: '', floorId: w.floorId, room: '' },
      null,
    );
  for (const o of Object.values(p.openings)) {
    const wall = p.walls[o.wallId];
    if (!wall) continue;
    add(
      {
        kind: 'opening',
        id: o.id,
        label: names.opening,
        detail: '',
        floorId: wall.floorId,
        room: '',
      },
      null,
    );
  }
  for (const { id, mark, name, what, floorId, part } of markedParts(p))
    add({
      ...{ kind: 'foundation', id, label: mark, floorId, room: '', part },
      detail: [names.foundation(what), name].filter(Boolean).join(' · '),
    });

  // stejně vypadající výsledky odliší konec ID
  const same = new Map<string, SearchObject[]>();
  for (const o of objects) {
    const key = [o.kind, o.label, o.detail, o.floorId, o.room].join('\n');
    same.set(key, [...(same.get(key) ?? []), o]);
  }
  for (const list of same.values())
    if (list.length > 1) for (const o of list) o.tail = o.id.slice(-4);
  return { objects, texts };
}

const { compare } = new Intl.Collator('cs', { numeric: true });

/** Jak dobře `label` odpovídá dotazu; menší je lepší. */
export function searchRank(label: string, query: string): number {
  if (label === query || label.endsWith('/' + query)) return 0;
  if (label.startsWith(query)) return 1;
  if (label.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(query))) return 2;
  return 3;
}

/** Nejkratší začátek ID, podle kterého se hledá. */
const ID_MIN = 6;

/** Objekty se všemi slovy dotazu, nebo s ID, které dotazem začíná; nejlepší první. */
export function findObjects(index: SearchIndex, query: string): SearchObject[] {
  const whole = markOfPiece(query);
  const found = matches(index, query);
  if (found.length || !whole) return found;
  return matches(index, whole).filter(
    (o) => o.kind === 'foundation' && searchText(o.label) === searchText(whole),
  );
}
function matches({ objects, texts }: SearchIndex, query: string): SearchObject[] {
  const q = searchText(query.trim());
  const terms = searchTerms(query);
  if (!terms.length) return [];
  const byId = q.length >= ID_MIN && !/\s/.test(q);
  const hits: { o: SearchObject; rank: number }[] = [];
  objects.forEach((o, i) => {
    const { label, all } = texts[i]!;
    if (byId && o.id.toLowerCase().startsWith(q)) hits.push({ o, rank: 0 });
    else if (all && terms.every((x) => all.includes(x)))
      hits.push({ o, rank: searchRank(label, q) });
  });
  const kind = (o: SearchObject) => SEARCH_KINDS.indexOf(o.kind);
  return hits
    .sort((a, b) => a.rank - b.rank || kind(a.o) - kind(b.o) || compare(a.o.label, b.o.label))
    .map((h) => h.o);
}

/** Body objektu ve výkresu pro přiblížení; prázdné, když polohu nemá. */
export function objectPoints(
  p: Project,
  kind: 'room' | 'wall' | 'opening' | 'device' | 'unit',
  id: Id,
): { x: number; y: number }[] {
  const xy = (v: { x: number; y: number } | null | undefined) => (v ? [{ x: v.x, y: v.y }] : []);
  if (kind === 'room') {
    const room = p.rooms[id];
    const found = room && resolveFloorRooms(p, room.floorId).rooms.find((r) => r.id === id);
    return found?.polygon ?? [];
  }
  if (kind === 'device') {
    const d = p.devices[id];
    return xy(d && resolveDevice(p, d)?.pose);
  }
  if (kind === 'unit') return xy(p.units[id]);
  const wall = p.walls[kind === 'opening' ? (p.openings[id]?.wallId ?? id) : id];
  return wall ? [wall.startNode, wall.endNode].flatMap((n) => xy(p.wallNodes[n])) : [];
}
