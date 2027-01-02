import { rowSpacing, type GapGuide } from './spacing';
import {
  expandedBounds,
  CommandError,
  defineCommand,
  type Equipment,
  type EquipmentType,
  type ProtectionZone,
  type Project,
  type Id,
  type Point,
} from '@ed/core';
import { saveProtection } from './protection';
import { heightRange, equipmentOutline, convexOverlap } from './equipment-shape';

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
  chair: [450, 500],
  desk: [1400, 700],
  wallCabinet: [600, 350],
  fridge: [600, 650],
  cooker: [600, 600],
  dishwasher: [600, 600],
  washer: [600, 600],
  toilet: [380, 560],
};
export function footprint(kind: EquipmentType, center: Point) {
  const [widthMm, heightMm] = equipmentSizes[kind];
  return { kind, x: center.x - widthMm / 2, y: center.y - heightMm / 2, widthMm, heightMm };
}
export const saveEquipment = defineCommand<
  ReturnType<typeof footprint> & {
    floorId: Id;
    id?: Id;
    turns?: number;
    /** Vynechané pole nechá dosavadní hodnotu, null ji zruší. */
    elevationMm?: number | null | undefined;
    baseMm?: number | null | undefined;
    name?: string | null;
    modelId?: string | null;
    mirrored?: boolean;
    product?: string | null;
  }
>('equipment.save', (p, d, ctx) => {
  const old = d.id ? p.equipment[d.id] : null;
  if (
    !p.floors[d.floorId] ||
    (d.id && (!old || old.floorId !== d.floorId || old.locked)) ||
    ![d.x, d.y, d.widthMm, d.heightMm].every(Number.isFinite) ||
    d.widthMm <= 0 ||
    d.heightMm <= 0 ||
    (d.elevationMm != null && !(d.elevationMm > 0)) ||
    (d.baseMm != null && !(d.baseMm >= 0 && d.baseMm < 100_000))
  )
    throw new CommandError('Zkontrolujte polohu a kladné rozměry vybavení.');
  if (d.modelId && !p.visual?.models?.some((m) => m.id === d.modelId))
    throw new CommandError('Model v projektu není.');
  const id = d.id ?? ctx.ids.next();
  for (const z of Object.values(p.protectionZones)) {
    if (z.link?.equipmentId !== id) continue;
    if (z.locked) throw new CommandError('Propojená zóna je zamčená.');
    Object.assign(z, expandedBounds(d, z.link.gapMm));
  }
  const { floorId, kind, x, y, widthMm, heightMm } = d;
  const next: Equipment = {
    ...old,
    ...{ id, floorId, kind, x, y, widthMm, heightMm, origin: 'manual', locked: false },
    ...(d.turns !== undefined && { turns: d.turns }),
  };
  const put = <K extends 'elevationMm' | 'baseMm' | 'name' | 'modelId' | 'product'>(k: K) => {
    if (!(k in d)) return;
    const v = typeof d[k] === 'string' ? d[k].trim() : d[k];
    if (v) Object.assign(next, { [k]: v });
    else delete next[k];
  };
  (['elevationMm', 'baseMm', 'name', 'modelId', 'product'] as const).forEach(put);
  if (d.mirrored === true) next.mirrored = true;
  if (d.mirrored === false) delete next.mirrored;
  if (next.elevationMm !== undefined && next.elevationMm <= (next.baseMm ?? 0))
    throw new CommandError('Horní hrana musí být výš než spodní.');
  p.equipment[id] = next;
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

/**
 * Průnik ve výkresu i na výšku. Pouhý dotyk hran je povolený i u šikmé stěny. Kusy s modelem se
 * porovnají podle jeho obrysu, ostatní podle obdélníku.
 */
export function equipmentCollisions(project: Project, item: Equipment) {
  const { x, y, widthMm: w, heightMm: h } = item;
  const own = equipmentOutline(project, item);
  const [low, high] = heightRange(item);
  const equipment = Object.values(project.equipment).filter(
    (e) =>
      e.id !== item.id &&
      e.floorId === item.floorId &&
      e.x < x + w &&
      e.x + e.widthMm > x &&
      e.y < y + h &&
      e.y + e.heightMm > y &&
      heightRange(e)[0] < high &&
      heightRange(e)[1] > low &&
      convexOverlap(own, equipmentOutline(project, e)),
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
    const band = [
      { x: a.x - v * r, y: a.y + u * r },
      { x: b.x - v * r, y: b.y + u * r },
      { x: b.x + v * r, y: b.y - u * r },
      { x: a.x + v * r, y: a.y - u * r },
    ];
    if (item.modelId && !convexOverlap(own, band)) continue;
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

/** Při tažení přichytí hrany k hranám a středy ke středům. Líc stěny má přednost. */
export function alignEquipment(
  project: Project,
  item: Equipment,
  tolerance: number,
  wall: { lockX: boolean; lockY: boolean },
) {
  const others = Object.values(project.equipment).filter(
    (e) => e.floorId === item.floorId && e.id !== item.id,
  );
  function nearest(axis: 'x' | 'y', locked: boolean) {
    const size = axis === 'x' ? 'widthMm' : 'heightMm';
    const cross = axis === 'x' ? 'y' : 'x';
    let best: { delta: number; at: number; other: Equipment; distance: number } | undefined;
    for (const other of others) {
      const distance = Math.abs(item[cross] - other[cross]);
      for (const [from, to] of [
        [0, 0],
        [1, 1],
        [0.5, 0.5],
        [1, 0],
        [0, 1],
      ] as const) {
        const at = other[axis] + other[size] * to;
        const delta = at - (item[axis] + item[size] * from);
        if (Math.abs(delta) > (locked ? 0 : tolerance)) continue;
        if (
          !best ||
          Math.abs(delta) < Math.abs(best.delta) ||
          (Math.abs(delta) === Math.abs(best.delta) && distance < best.distance)
        ) {
          best = { delta, at, other, distance };
        }
      }
    }
    return best;
  }
  const gx = nearest('x', wall.lockX),
    gy = nearest('y', wall.lockY);
  let x = item.x + (gx?.delta ?? 0),
    y = item.y + (gy?.delta ?? 0);
  let gaps: GapGuide[] | undefined;
  const horizontal = !gx && !wall.lockX && rowSpacing({ ...item, x, y }, others, 'x', tolerance);
  const vertical = !gy && !wall.lockY && rowSpacing({ ...item, x, y }, others, 'y', tolerance);
  if (horizontal) {
    x = horizontal.target;
    gaps = horizontal.gaps;
  } else if (vertical) {
    y = vertical.target;
    gaps = vertical.gaps;
  }
  const guides: number[][] = [];
  if ((x !== item.x || y !== item.y) && equipmentCollisions(project, { ...item, x, y }).blocked)
    return { x: item.x, y: item.y, guides };
  if (gx)
    guides.push([
      gx.at,
      Math.min(y, gx.other.y),
      gx.at,
      Math.max(y + item.heightMm, gx.other.y + gx.other.heightMm),
    ]);
  if (gy)
    guides.push([
      Math.min(x, gy.other.x),
      gy.at,
      Math.max(x + item.widthMm, gy.other.x + gy.other.widthMm),
      gy.at,
    ]);
  return { x, y, guides, ...(gaps && { gaps }) };
}

export type EquipmentClipboard = { items: Equipment[]; zones: ProtectionZone[] };

export function copyEquipment(project: Project, ids: Id[]): EquipmentClipboard {
  const items = Object.values(project.equipment).filter((e) => ids.includes(e.id));
  const zones = Object.values(project.protectionZones).filter(
    (z) => z.link && ids.includes(z.link.equipmentId),
  );
  return { items, zones };
}

export const pasteEquipment = defineCommand<{ clip: EquipmentClipboard; floorId: Id }>(
  'equipment.paste',
  (p, { clip, floorId }, ctx) => {
    if (!p.floors[floorId] || !clip.items.length)
      throw new CommandError('Chybí vybavení nebo cílové podlaží.');
    const w =
      Math.max(...clip.items.map((e) => e.x + e.widthMm)) -
      Math.min(...clip.items.map((e) => e.x)) +
      100;
    const h =
      Math.max(...clip.items.map((e) => e.y + e.heightMm)) -
      Math.min(...clip.items.map((e) => e.y)) +
      100;
    const ids = new Map(clip.items.map((e) => [e.id, ctx.ids.next()]));
    const groups = new Map(
      clip.items.flatMap((e) => (e.groupId ? [[e.groupId, ctx.ids.next()] as const] : [])),
    );
    const offsets: Point[] = [];
    if (clip.items[0]!.floorId !== floorId) offsets.push({ x: 0, y: 0 });
    for (let i = 1; i <= 8; i++)
      offsets.push(
        { x: i * w, y: 0 },
        { x: 0, y: i * h },
        { x: -i * w, y: 0 },
        { x: 0, y: -i * h },
      );
    for (const offset of offsets) {
      const copies = clip.items.map((e) => ({
        ...e,
        id: ids.get(e.id)!,
        floorId,
        ...(e.groupId && { groupId: groups.get(e.groupId)! }),
        x: e.x + offset.x,
        y: e.y + offset.y,
        locked: false,
        origin: 'manual' as const,
      }));
      if (copies.some((e) => equipmentCollisions(p, e).blocked)) continue;
      for (const e of copies) {
        // kopie nepřevezme přípojky originálu
        delete e.linkedIds;
        if (e.modelId && !p.visual?.models?.some((m) => m.id === e.modelId)) delete e.modelId;
        p.equipment[e.id] = e;
      }
      const names = new Set(Object.values(p.protectionZones).map((z) => z.name));
      for (const z of clip.zones) {
        if (!z.link) continue;
        const equipmentId = ids.get(z.link.equipmentId);
        if (!equipmentId) continue;
        const id = ctx.ids.next();
        let n = 1;
        while (names.has(z.name + ' (' + n + ')')) n++;
        const name = z.name + ' (' + n + ')';
        names.add(name);
        p.protectionZones[id] = {
          ...z,
          id,
          name,
          floorId,
          origin: 'manual',
          locked: false,
          link: { equipmentId, gapMm: z.link.gapMm },
          ...expandedBounds(p.equipment[equipmentId]!, z.link.gapMm),
        };
      }
      return;
    }
    throw new CommandError('Pro kopii se nepodařilo najít volné místo.');
  },
);

export function translatedEquipment(project: Project, ids: Id[], target: Equipment) {
  const source = project.equipment[target.id]!;
  const dx = target.x - source.x,
    dy = target.y - source.y;
  return ids.map((id) => project.equipment[id]!).map((e) => ({ ...e, x: e.x + dx, y: e.y + dy }));
}
export function groupCollisions(project: Project, items: Equipment[]) {
  const equipment = { ...project.equipment };
  for (const e of items) delete equipment[e.id];
  const rest = { ...project, equipment };
  const hits = items.map((e) => equipmentCollisions(rest, e));
  return {
    blocked: hits.some((hit) => hit.blocked),
    equipment: hits.flatMap((hit) => hit.equipment),
    walls: hits.flatMap((hit) => hit.walls),
  };
}

export type EquipmentLayout = 'start' | 'center' | 'end' | 'space';

/** Návrh poloh v rámci výběru. U stejných mezer zůstávají krajní kusy na místě. */
export function arrangeEquipment(
  project: Project,
  ids: Id[],
  axis: 'x' | 'y',
  mode: EquipmentLayout,
) {
  const size = axis === 'x' ? 'widthMm' : 'heightMm';
  const items = ids.map((id) => project.equipment[id]!).sort((a, b) => a[axis] - b[axis]);
  if (items.length < (mode === 'space' ? 3 : 2)) return [];
  const first = items[0]!,
    last = items[items.length - 1]!;
  const start = first[axis],
    end = Math.max(...items.map((e) => e[axis] + e[size]));
  const free = last[axis] + last[size] - start - items.reduce((sum, e) => sum + e[size], 0);
  if (mode === 'space' && free < 0) return null;
  let cursor = start;
  const next = items.map((e, i) => {
    let position = start;
    if (mode === 'end') position = end - e[size];
    if (mode === 'center') position = (start + end - e[size]) / 2;
    if (mode === 'space') {
      position = e === last ? e[axis] : cursor + (free * i) / (items.length - 1);
      cursor += e[size];
    }
    return { ...e, [axis]: position };
  });
  // Kontrola proti novým polohám všech členů včetně vzájemných překryvů.
  const equipment = { ...project.equipment };
  for (const e of next) equipment[e.id] = e;
  const changed = next.filter((e) => Math.abs(project.equipment[e.id]![axis] - e[axis]) > 1e-7);
  if (changed.some((e) => equipmentCollisions({ ...project, equipment }, e).blocked)) return null;
  return changed;
}
