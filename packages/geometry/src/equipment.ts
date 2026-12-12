import {
  expandedBounds,
  CommandError,
  defineCommand,
  type Equipment,
  type EquipmentType,
  type Project,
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
export const saveEquipment = defineCommand<
  ReturnType<typeof footprint> & { floorId: Id; id?: Id; turns?: number }
>('equipment.save', (p, d, ctx) => {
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
  for (const z of Object.values(p.protectionZones)) {
    if (z.link?.equipmentId !== id) continue;
    if (z.locked) throw new CommandError('Propojená zóna je zamčená.');
    Object.assign(z, expandedBounds(d, z.link.gapMm));
  }
  p.equipment[id] = { ...d, id, origin: 'manual', locked: false };
});
export const removeEquipment = defineCommand<{ id: Id }>('equipment.remove', (p, { id }) => {
  if (!p.equipment[id] || p.equipment[id].locked) throw new CommandError('Vybavení nelze odebrat.');
  for (const z of Object.values(p.protectionZones)) {
    if (z.link?.equipmentId !== id) continue;
    if (z.locked) throw new CommandError('Propojená zóna je zamčená.');
    delete z.link;
  }
  delete p.equipment[id];
});
export function equipmentZone(e: Equipment, name: string, gap: number, linked = false) {
  if (!Number.isFinite(gap) || gap < 0) throw new CommandError('Odstup musí být nezáporný.');
  return saveProtection({
    floorId: e.floorId,
    name,
    ...expandedBounds(e, gap),
    ...(linked ? { link: { equipmentId: e.id, gapMm: gap } } : {}),
    shape: 'rect',
  });
}

/** Volný prostor pro posun podél osy. Dotyk hran nebrání posunu rovnoběžně se stěnou. */
export function equipmentClearances(
  box: Point & Pick<Equipment, 'widthMm' | 'heightMm'>,
  walls: Iterable<{ a: Point; b: Point; thicknessMm: number }>,
) {
  const { x, y, widthMm: w, heightMm: h } = box;
  const cx = x + w / 2,
    cy = y + h / 2;
  let left = -Infinity,
    right = Infinity,
    top = -Infinity,
    bottom = Infinity;
  let leftY = cy,
    rightY = cy,
    topX = cx,
    bottomX = cx;
  for (const { a, b, thicknessMm } of walls) {
    const vertical = a.x === b.x;
    if (vertical === (a.y === b.y)) continue;
    const r = thicknessMm / 2;
    const x0 = Math.min(a.x, b.x) - (vertical ? r : 0),
      x1 = Math.max(a.x, b.x) + (vertical ? r : 0);
    const y0 = Math.min(a.y, b.y) - (vertical ? 0 : r),
      y1 = Math.max(a.y, b.y) + (vertical ? 0 : r);
    // Kótu vedeme středem společného úseku hrany vybavení a líce nebo čela příčky.
    if (y0 < y + h && y1 > y) {
      const anchor = (Math.max(y, y0) + Math.min(y + h, y1)) / 2;
      if (x1 <= x && x1 > left) {
        left = x1;
        leftY = anchor;
      }
      if (x0 >= x + w && x0 < right) {
        right = x0;
        rightY = anchor;
      }
    }
    if (x0 < x + w && x1 > x) {
      const anchor = (Math.max(x, x0) + Math.min(x + w, x1)) / 2;
      if (y1 <= y && y1 > top) {
        top = y1;
        topX = anchor;
      }
      if (y0 >= y + h && y0 < bottom) {
        bottom = y0;
        bottomX = anchor;
      }
    }
  }
  const spans = [
    [left, leftY, x, leftY],
    [x + w, rightY, right, rightY],
    [topX, top, topX, y],
    [bottomX, y + h, bottomX, bottom],
  ] as const;
  return { left, right, top, bottom, spans };
}

/** Průnik půdorysů. Pouhý dotyk hran je povolený i u šikmé stěny. */
export function equipmentCollisions(project: Project, item: Equipment) {
  const { x, y, widthMm: w, heightMm: h } = item;
  const equipment = Object.values(project.equipment).filter(
    (e) =>
      e.id !== item.id &&
      e.floorId === item.floorId &&
      e.x < x + w &&
      e.x + e.widthMm > x &&
      e.y < y + h &&
      e.y + e.heightMm > y,
  );
  const walls = [];
  for (const wall of Object.values(project.walls)) {
    if (wall.floorId !== item.floorId) continue;
    const a = project.wallNodes[wall.startNode],
      b = project.wallNodes[wall.endNode];
    if (!a || !b) continue;
    const dx = b.x - a.x,
      dy = b.y - a.y,
      len = Math.hypot(dx, dy);
    if (!len) continue;
    const u = dx / len,
      v = dy / len,
      r = wall.thicknessMm / 2;
    const cx = x + w / 2 - (a.x + b.x) / 2,
      cy = y + h / 2 - (a.y + b.y) / 2;
    // Test oddělujících os obou obdélníků, s tolerancí pro chyby zaokrouhlení.
    const eps = 1e-7;
    if (
      Math.abs(cx) + eps >= w / 2 + Math.abs(dx) / 2 + Math.abs(v) * r ||
      Math.abs(cy) + eps >= h / 2 + Math.abs(dy) / 2 + Math.abs(u) * r ||
      Math.abs(cx * u + cy * v) + eps >= len / 2 + (w * Math.abs(u) + h * Math.abs(v)) / 2 ||
      Math.abs(cy * u - cx * v) + eps >= r + (w * Math.abs(v) + h * Math.abs(u)) / 2
    )
      continue;
    walls.push({
      id: wall.id,
      points: [
        a.x - v * r,
        a.y + u * r,
        b.x - v * r,
        b.y + u * r,
        b.x + v * r,
        b.y - u * r,
        a.x + v * r,
        a.y - u * r,
      ],
    });
  }
  return { equipment, walls, blocked: equipment.length + walls.length > 0 };
}
