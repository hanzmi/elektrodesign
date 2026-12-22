import { z } from 'zod';
import { isId, type Id, type Project, type Point } from '@ed/core';
import type { Catalog } from '@ed/catalog';
import {
  resolveDevice,
  resolveFloorRooms,
  lintelObstacles,
  distance,
  openingWallSpan,
} from '@ed/geometry';
const id = z.custom<Id>(isId, 'Neplatné ID');
const page = {
  offset: z.int().nonnegative().default(0),
  limit: z.int().min(1).max(100).default(50),
};
export function listCatalog(catalog: Catalog, args: unknown) {
  const { search, category, offset, limit } = z
    .strictObject({ ...page, search: z.string().default(''), category: z.string().optional() })
    .parse(args);
  const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const items = catalog.items.filter(
    (i) =>
      (!category || category === i.category) &&
      norm([i.name, i.code, i.category, i.orderCode].join(' ')).includes(norm(search)),
  );
  return {
    categories: [...new Set(catalog.items.map((i) => i.category))],
    offset,
    total: items.length,
    items: items.slice(offset, offset + limit),
  };
}
function geometry(p: Project, floorId?: Id) {
  if (floorId && !p.floors[floorId]) throw Error('Podlaží nenalezeno ' + floorId);
  const on = (v: { floorId: Id }) => !floorId || floorId === v.floorId;
  const floors = Object.values(p.floors)
    .filter((f) => !floorId || floorId === f.id)
    .map((f) => ({ ...f, underlay: undefined }));
  const walls = Object.values(p.walls)
    .filter(on)
    .map((w) => {
      const start = p.wallNodes[w.startNode]!,
        end = p.wallNodes[w.endNode]!;
      return { ...w, start, end, lengthMm: distance(start, end) };
    });
  const openings = Object.values(p.openings)
    .filter((o) => on(p.walls[o.wallId]!))
    .map((o) => ({ ...o, ...openingWallSpan(o) }));
  const lintels = lintelObstacles(p)
    .filter(on)
    .map((o) => ({
      openingId: o.openingId,
      wallId: o.wallId,
      startMm: o.lo,
      endMm: o.hi,
      bottomMm: o.top,
      heightMm: o.height,
      lengthMm: o.hi - o.lo,
    }));
  const rooms = floors.flatMap((f) =>
    resolveFloorRooms(p, f.id).rooms.map((r) => ({ ...p.rooms[r.id]!, polygon: r.polygon })),
  );
  const devices = Object.values(p.devices)
    .filter(on)
    .map((d) => ({
      id: d.id,
      label: d.label,
      catalogCode: d.catalogCode,
      placement: d.placement,
      light: d.light,
      led: d.led,
      lightGroupId: d.lightGroupId,
      ...resolveDevice(p, d),
    }));
  return {
    floors,
    walls,
    openings,
    lintels,
    rooms,
    devices,
    assemblies: Object.values(p.assemblies).filter(on),
  };
}
export function listGeometry(p: Project, args: unknown) {
  const { floorId } = z.strictObject({ floorId: id.optional() }).parse(args);
  return {
    unit: 'mm',
    ...geometry(p, floorId),
    cableReserves: p.cableReserves,
    routeNodes: Object.values(p.routeNodes).filter((n) => !floorId || n.floorId === floorId),
  };
}
export async function renderPlan(p: Project, args: unknown) {
  const { floorId, roomId } = z
    .strictObject({ floorId: id.optional(), roomId: id.optional() })
    .parse(args);
  const room = roomId ? p.rooms[roomId] : undefined;
  if (roomId && !room) throw Error('Neznámá místnost ' + roomId);
  if ((!room && !floorId) || (room && floorId && room.floorId !== floorId))
    throw Error('Zadej odpovídající floorId nebo roomId.');
  const g = geometry(p, room?.floorId ?? floorId);
  const polygon = g.rooms.find((r) => r.id === roomId)?.polygon;
  if (roomId && !polygon) throw Error('Místnost nemá platný obrys.');
  const pts: Point[] = polygon ?? [
    ...g.walls.flatMap((w) => [w.start, w.end]),
    ...g.devices.flatMap((d) => (d.pose ? [d.pose] : [])),
    ...g.rooms.flatMap((r) => r.polygon ?? []),
  ];
  if (!pts.length) throw Error('Prázdné podlaží.');
  const xs = pts.map((pt) => pt.x),
    ys = pts.map((pt) => pt.y);
  const left = Math.min(...xs) - 400,
    top = Math.min(...ys) - 400;
  const scale = Math.min(
    1280 / (Math.max(...xs) + 400 - left),
    900 / (Math.max(...ys) + 400 - top),
  );
  const canvas = new OffscreenCanvas(1280, 900);
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, 1280, 900);
  c.scale(scale, scale);
  c.translate(-left, -top);
  if (polygon) {
    c.beginPath();
    polygon.forEach((v) => c.lineTo(v.x, v.y));
    c.closePath();
    c.fillStyle = '#eef6ff';
    c.fill();
    c.strokeStyle = '#384861';
    c.lineWidth = 4 / scale;
    c.stroke();
    const mask = new Path2D();
    polygon.forEach((v) => mask.lineTo(v.x, v.y));
    mask.closePath();
    c.clip(mask);
  }
  for (const w of g.walls) {
    c.save();
    c.translate(w.start.x, w.start.y);
    c.rotate(Math.atan2(w.end.y - w.start.y, w.end.x - w.start.x));
    const h = w.thicknessMm;
    c.fillStyle = '#384861';
    c.fillRect(0, -h / 2, w.lengthMm, h);
    for (const o of g.openings.filter((o) => o.wallId === w.id)) {
      c.fillStyle = '#fff';
      c.fillRect(o.startMm, -h / 2 - 1, o.endMm - o.startMm, h + 2);
      c.fillStyle = '#539bc4';
      c.fillRect(o.startMm, -1 / scale, o.endMm - o.startMm, 2 / scale);
    }
    c.restore();
  }
  c.font = 14 / scale + 'px sans-serif';
  for (const r of g.rooms)
    if (r.polygon && (!roomId || r.id === roomId)) {
      c.fillStyle = '#384861';
      c.textAlign = 'center';
      c.fillText(
        [r.number, r.name].join(' '),
        r.polygon.reduce((n, v) => n + v.x, 0) / r.polygon.length,
        r.polygon.reduce((n, v) => n + v.y, 0) / r.polygon.length,
      );
    }
  c.textAlign = 'left';
  for (const d of g.devices)
    if (d.pose) {
      c.fillStyle = '#095ec0';
      c.beginPath();
      c.arc(d.pose.x, d.pose.y, 5 / scale, 0, Math.PI * 2);
      c.fill();
      c.fillText(d.label || d.catalogCode, d.pose.x + 8 / scale, d.pose.y - 6 / scale);
    }
  const bytes = new Uint8Array(
    await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer(),
  );
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { type: 'image', mimeType: 'image/png', data: btoa(binary) };
}
