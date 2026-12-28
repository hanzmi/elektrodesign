import {
  CommandError,
  type Floor,
  type Id,
  type Opening,
  type Passage,
  type Project,
  type Room,
  type Wall,
  type WallNode,
  defineCommand,
  isId,
} from '@ed/core';
import { z } from 'zod';
import { distance } from './vec2';

/** Stavba k výměně s jiným programem. Celé entity včetně stabilních ID. */
export interface BuildingData {
  floors: Floor[];
  wallNodes: WallNode[];
  walls: Wall[];
  openings: Opening[];
  rooms: Room[];
  passages: Passage[];
}
export const BUILDING_TABLES = [
  'floors',
  'wallNodes',
  'walls',
  'openings',
  'rooms',
  'passages',
] as const;
export type BuildingTable = (typeof BUILDING_TABLES)[number];
type Entity = BuildingData[BuildingTable][number];

/** Menší rozdíl vznikne zaokrouhlením v souboru. */
const TOLERANCE_MM = 0.5;
/** Jen údaje, které výměna přenáší; původ, zámek a kontrola návrhu zůstávají na projektu. */
const SKIP = new Set([
  'origin',
  'locked',
  'confidence',
  'reason',
  'review',
  'underlay',
  'approval',
]);
function equal(a: unknown, b: unknown, key = ''): boolean {
  if (typeof a === 'number' && typeof b === 'number')
    return Math.abs(a - b) <= (/Mm$|^[xy]$/.test(key) ? TOLERANCE_MM : 1e-3);
  if (a === b || (a ?? null) === (b ?? null)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) =>
    equal((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], k),
  );
}
const own = (e: Entity) =>
  Object.fromEntries(Object.entries(e).filter(([k]) => !SKIP.has(k))) as Partial<Entity>;

export interface BuildingChange {
  table: BuildingTable;
  id: Id;
  name: string;
  /** Zamčená entita se nepřevezme, dokud ji uživatel neodemkne. */
  state: 'new' | 'changed' | 'locked';
}
export interface BuildingDiff {
  changes: BuildingChange[];
  same: number;
  /** V projektu jsou, v souboru ne. Výměna nic nemaže. */
  missing: Omit<BuildingChange, 'state'>[];
}

const nameOf = (e: object) =>
  ['number' in e ? e.number : '', 'name' in e ? e.name : '', 'code' in e ? e.code : '']
    .filter(Boolean)
    .join(' ');
const byId = <T extends { id: Id }>(list: readonly T[]) => new Map(list.map((e) => [e.id, e]));

/** Zámek entity, nebo toho, na čem stojí: uzel zamčené stěny a otvor v ní. */
function lockedIn(p: Project, table: BuildingTable, id: Id): boolean {
  const e = p[table][id];
  if (!e) return false;
  if (e.locked) return true;
  if (table === 'openings') return !!p.walls[(e as Opening).wallId]?.locked;
  if (table === 'wallNodes')
    return Object.values(p.walls).some((w) => w.locked && (w.startNode === id || w.endNode === id));
  return false;
}

export function diffBuilding(p: Project, data: BuildingData): BuildingDiff {
  const out: BuildingDiff = { changes: [], same: 0, missing: [] };
  const floors = new Set(data.floors.map((f) => f.id));
  for (const table of BUILDING_TABLES) {
    const list = data[table] as Entity[];
    for (const e of list) {
      const old = p[table][e.id] as Entity | undefined;
      const row = { table, id: e.id, name: nameOf(e) };
      if (!old) out.changes.push({ ...row, state: 'new' });
      // porovnává jen to, co soubor nese; chybějící pole projektu zůstane
      else if (Object.entries(own(e)).every(([k, v]) => equal(old[k as keyof Entity], v, k)))
        out.same++;
      else out.changes.push({ ...row, state: lockedIn(p, table, e.id) ? 'locked' : 'changed' });
    }
    const ids = byId(list);
    for (const e of Object.values(p[table]) as Entity[]) {
      const floorId =
        'floorId' in e ? e.floorId : 'wallId' in e ? p.walls[e.wallId]?.floorId : e.id;
      if (!ids.has(e.id) && (table === 'floors' || floors.has(floorId!)))
        out.missing.push({ table, id: e.id, name: nameOf(e) });
    }
  }
  return out;
}

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const rows = z.array(z.looseObject({ id }));

/**
 * Převzetí stavby z jiného programu jako jeden krok. Přidá nové entity a změní nezamčené podle
 * souboru; nic nemaže. Původ existujících entit zůstává, nové jsou návrh ke kontrole.
 */
export const mergeBuilding = defineCommand<BuildingData>(
  'building.merge',
  (d, data) => {
    const p = d as Project;
    const diff = diffBuilding(p, data);
    const locked = diff.changes.filter((c) => c.state === 'locked');
    if (locked.length)
      throw new CommandError(
        `Zamčené prvky výměna nepřepíše: ${locked.map((c) => c.name || c.id).join(', ')}.`,
      );
    const changed = new Set(diff.changes.map((c) => c.id));
    for (const table of BUILDING_TABLES) {
      const target = d[table] as Record<Id, Entity>;
      for (const e of data[table] as Entity[]) {
        if (!changed.has(e.id)) continue;
        const old = target[e.id];
        if (old) Object.assign(old, structuredClone(own(e)));
        else target[e.id] = structuredClone({ ...e, locked: false });
        // posunutý nebo jinak velký prostup potřebuje nové schválení
        const next = target[e.id]!;
        if ('approval' in next) next.approval = null;
      }
    }
    for (const f of data.floors) if (!d.floorOrder.includes(f.id)) d.floorOrder.push(f.id);
    if (data.floors.some((f) => changed.has(f.id)))
      d.floorOrder.sort((a, b) => d.floors[a]!.elevationMm - d.floors[b]!.elevationMm);

    for (const e of [...data.wallNodes, ...data.walls, ...data.rooms, ...data.passages])
      if (!d.floors[e.floorId]) throw new CommandError('Prvek ze souboru nemá podlaží.');
    for (const w of data.walls) {
      const [a, b] = [d.wallNodes[w.startNode], d.wallNodes[w.endNode]];
      if (!a || !b || a.floorId !== w.floorId || b.floorId !== w.floorId)
        throw new CommandError('Stěna ze souboru odkazuje na neplatný uzel.');
      if (!(w.thicknessMm > 0) || !(w.heightMm > 0) || distance(a, b) < 1)
        throw new CommandError('Stěna ze souboru nemá kladné rozměry.');
    }
    for (const o of data.openings) {
      const w = d.walls[o.wallId];
      if (!w) throw new CommandError('Otvor ze souboru nemá stěnu.');
      const length = distance(d.wallNodes[w.startNode]!, d.wallNodes[w.endNode]!);
      if (!(o.widthMm > 0) || !(o.heightMm > 0) || o.offsetMm < 0 || o.offsetMm > length + 1)
        throw new CommandError('Otvor ze souboru leží mimo stěnu.');
    }
  },
  z.strictObject({
    floors: rows,
    wallNodes: rows,
    walls: rows,
    openings: rows,
    rooms: rows,
    passages: rows,
  }) as unknown as z.ZodType<BuildingData>,
);

/** Vybrané změny s tím, co potřebují: stěna s uzly a otvor se stěnou. */
export function pickBuilding(data: BuildingData, ids: ReadonlySet<Id>, p: Project): BuildingData {
  const want = new Set(ids);
  for (const o of data.openings) if (want.has(o.id) && !p.walls[o.wallId]) want.add(o.wallId);
  for (const w of data.walls)
    if (want.has(w.id)) for (const n of [w.startNode, w.endNode]) if (!p.wallNodes[n]) want.add(n);
  for (const e of [...data.wallNodes, ...data.walls, ...data.rooms, ...data.passages])
    if (want.has(e.id) && !p.floors[e.floorId]) want.add(e.floorId);
  const pick = <T extends { id: Id }>(list: T[]) => list.filter((e) => want.has(e.id));
  return {
    floors: pick(data.floors),
    wallNodes: pick(data.wallNodes),
    walls: pick(data.walls),
    openings: pick(data.openings),
    rooms: pick(data.rooms),
    passages: pick(data.passages),
  };
}
