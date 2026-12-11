import {
  CommandError,
  defineCommand,
  type Equipment,
  type EquipmentType,
  type Id,
  type Point,
} from '@ed/core';
import { saveProtection } from './protection';

// Výchozí velikosti symbolů pro vložení, v mm. Uživatel je upřesní podle výrobku.
export const equipmentSizes: Record<EquipmentType, [number, number]> = {
  bath: [1700, 750],
  shower: [900, 900],
  basin: [600, 450],
  kitchen: [2400, 600],
  cabinet: [1200, 600],
  bed: [1600, 2000],
  sofa: [2000, 900],
  table: [1400, 800],
};
export function footprint(kind: EquipmentType, center: Point) {
  const [widthMm, heightMm] = equipmentSizes[kind];
  return { kind, x: center.x - widthMm / 2, y: center.y - heightMm / 2, widthMm, heightMm };
}
export const saveEquipment = defineCommand<ReturnType<typeof footprint> & { floorId: Id; id?: Id }>(
  'equipment.save',
  (p, d, ctx) => {
    const old = d.id ? p.equipment[d.id] : null;
    if (
      !p.floors[d.floorId] ||
      (d.id && (!old || old.floorId !== d.floorId || old.locked)) ||
      ![d.x, d.y, d.widthMm, d.heightMm].every(Number.isFinite) ||
      d.widthMm <= 0 ||
      d.heightMm <= 0
    )
      throw new CommandError('Zkontrolujte polohu a kladné rozměry vybavení.');
    const id = d.id ?? ctx.ids.next();
    p.equipment[id] = { ...d, id, origin: 'manual', locked: false };
  },
);
export const removeEquipment = defineCommand<{ id: Id }>('equipment.remove', (p, { id }) => {
  if (!p.equipment[id] || p.equipment[id].locked) throw new CommandError('Vybavení nelze odebrat.');
  delete p.equipment[id];
});
export function equipmentZone(e: Equipment, name: string, gap: number) {
  if (!Number.isFinite(gap) || gap < 0) throw new CommandError('Odstup musí být nezáporný.');
  return saveProtection({
    floorId: e.floorId,
    name,
    x: e.x - gap,
    y: e.y - gap,
    widthMm: e.widthMm + 2 * gap,
    heightMm: e.heightMm + 2 * gap,
    shape: 'rect',
  });
}
