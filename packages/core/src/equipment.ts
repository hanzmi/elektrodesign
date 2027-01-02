import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';
import { type Equipment, type Point, type Project, expandedBounds } from './model';

const entityId = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const shift = z.number().min(-1e7).max(1e7);
const members = (p: Project, ids: readonly Id[]) => {
  const rows = [...new Set(ids)].map((id) => p.equipment[id]);
  if (!rows.length || rows.some((e) => !e)) throw new CommandError('Vybavení už v projektu není.');
  if (rows.some((e) => e!.locked)) throw new CommandError('Vybavení je zamčené.');
  return rows as Equipment[];
};
/** Zóny vázané na vybavení drží jeho obrys. */
function followZones(p: Project, rows: readonly Equipment[]) {
  const own = new Map(rows.map((e) => [e.id, e]));
  for (const z of Object.values(p.protectionZones)) {
    const e = z.link && own.get(z.link.equipmentId);
    if (!e) continue;
    if (z.locked) throw new CommandError('Propojená zóna je zamčená.');
    Object.assign(z, { floorId: e.floorId }, expandedBounds(e, z.link!.gapMm));
  }
}
/** Posune sestavu jedním krokem. ID, vazby ani spotřebiče se nemění. */
export const moveEquipment = defineCommand<{
  ids: Id[];
  dx: number;
  dy: number;
  floorId?: Id | undefined;
}>(
  'equipment.move',
  (p, { ids, dx, dy, floorId }) => {
    if (floorId && !p.floors[floorId]) throw new CommandError('Podlaží neexistuje.');
    const rows = members(p, ids);
    for (const e of rows) {
      e.x += dx;
      e.y += dy;
      if (floorId) e.floorId = floorId;
    }
    followZones(p, rows);
  },
  z.strictObject({
    ids: z.array(entityId).min(1).max(500),
    dx: shift,
    dy: shift,
    floorId: entityId.optional(),
  }),
);
/** Natočí výběr o 90° ve směru hodin kolem společného středu. */
export const turnEquipment = defineCommand<{ ids: Id[] }>(
  'equipment.turn',
  (p, { ids }) => {
    const rows = members(p, ids);
    const c = middle(rows);
    for (const e of rows) {
      const x = e.x + e.widthMm / 2 - c.x;
      const y = e.y + e.heightMm / 2 - c.y;
      [e.widthMm, e.heightMm] = [e.heightMm, e.widthMm];
      e.x = c.x - y - e.widthMm / 2;
      e.y = c.y + x - e.heightMm / 2;
      e.turns = ((e.turns ?? 0) + 1) % 4;
    }
    followZones(p, rows);
  },
  z.strictObject({ ids: z.array(entityId).min(1).max(500) }),
);
/** Zrcadlí výběr zleva doprava podle společného středu. */
export const mirrorEquipment = defineCommand<{ ids: Id[] }>(
  'equipment.mirror',
  (p, { ids }) => {
    const rows = members(p, ids);
    const c = middle(rows);
    for (const e of rows) {
      e.x = 2 * c.x - e.x - e.widthMm;
      // prvek natočený na bok se zrcadlením otočí na druhou stranu
      if ((e.turns ?? 0) % 2) e.turns = ((e.turns ?? 0) + 2) % 4;
      if (e.mirrored) delete e.mirrored;
      else e.mirrored = true;
    }
    followZones(p, rows);
  },
  z.strictObject({ ids: z.array(entityId).min(1).max(500) }),
);
function middle(rows: readonly Equipment[]): Point {
  const edge = (pick: (...v: number[]) => number, f: (e: Equipment) => number) =>
    pick(...rows.map(f));
  return {
    x: (edge(Math.min, (e) => e.x) + edge(Math.max, (e) => e.x + e.widthMm)) / 2,
    y: (edge(Math.min, (e) => e.y) + edge(Math.max, (e) => e.y + e.heightMm)) / 2,
  };
}
/** Spojí vybavení do sestavy, nebo sestavu rozpojí. */
export const groupEquipment = defineCommand<{ ids: Id[]; group: boolean }>(
  'equipment.group',
  (p, { ids, group }, ctx) => {
    const rows = members(p, ids);
    if (!group) {
      for (const e of rows) delete e.groupId;
      return;
    }
    if (rows.length < 2 || new Set(rows.map((e) => e.floorId)).size > 1)
      throw new CommandError('Sestava potřebuje aspoň dva kusy na stejném podlaží.');
    const groupId = ctx.ids.next();
    for (const e of rows) e.groupId = groupId;
  },
  z.strictObject({ ids: z.array(entityId).min(1).max(500), group: z.boolean() }),
);
/** Uživatelem potvrzená vazba na přípojku nebo spotřebič. Nic nového tím nevzniká. */
export const linkEquipment = defineCommand<{ id: Id; linkedIds: Id[] }>(
  'equipment.link',
  (p, { id, linkedIds }) => {
    const [e] = members(p, [id]);
    if (linkedIds.some((x) => !p.devices[x] && !p.units[x]))
      throw new CommandError('Přípojka nebo spotřebič už v projektu není.');
    if (linkedIds.length) e!.linkedIds = [...new Set(linkedIds)];
    else delete e!.linkedIds;
  },
  z.strictObject({ id: entityId, linkedIds: z.array(entityId).max(50) }),
);
/** Celá sestava, do které vybrané kusy patří. */
export function withGroups(p: Pick<Project, 'equipment'>, ids: readonly Id[]): Id[] {
  const groups = new Set(ids.flatMap((id) => p.equipment[id]?.groupId ?? []));
  return Object.values(p.equipment)
    .filter((e) => ids.includes(e.id) || (e.groupId && groups.has(e.groupId)))
    .map((e) => e.id);
}
