import { saveUnit } from '@ed/services';
import type { Command, Id, Point, Project } from '@ed/core';
import {
  applies,
  distance,
  groupCollisions,
  groupFor,
  hitsZone,
  memberPose,
  moveAssembly,
  moveDevice,
  moveRouteNode,
  moveWall,
  moveWallNode,
  normalize,
  perpLeft,
  planWallMove,
  resolveDevice,
  resolvePlacement,
  rotate,
  saveEquipment,
  saveProtection,
  updateOpening,
  updateRoom,
} from '@ed/geometry';
import type { Selection } from '../store';
import { transferDevices } from './deviceTransfer';

export const arrows: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

export function nudge(
  p: Project,
  floorId: Id,
  selection: Selection,
  multi: Id[],
  equipment: Id[],
  arrow: Point,
  step: number,
  category: (code: string) => string,
): Command[] | string {
  const floor = p.floors[floorId]!;
  const dir = rotate(arrow, (-floor.placement.rotationDeg * Math.PI) / 180);
  const delta = { x: dir.x * step, y: dir.y * step };
  const translate = (v: Point) => ({ x: v.x + delta.x, y: v.y + delta.y });
  const axis = (id: Id) => {
    const w = p.walls[id]!;
    const a = p.wallNodes[w.startNode]!,
      b = p.wallNodes[w.endNode]!;
    return normalize({ x: b.x - a.x, y: b.y - a.y });
  };
  // Při pohybu po šikmé stěně zachováme celou délku kroku.
  function along(u: Point) {
    const dot = dir.x * u.x + dir.y * u.y;
    return Math.abs(dot) < 1e-8 ? 0 : Math.sign(dot) * step;
  }
  function furniture(ids: Id[]) {
    const items = ids.map((id) => p.equipment[id]!);
    if (items.some((e) => !e || e.locked || e.floorId !== floorId)) return 'nudge.locked';
    const moved = items.map((e) => ({ ...e, ...translate(e) }));
    if (groupCollisions(p, moved).blocked) return 'equipment.collisionRejected';
    return moved.map((e) => saveEquipment(e));
  }
  if (equipment.length) return furniture(equipment);
  const id = selection?.id;
  if (multi.length || selection?.kind === 'device') {
    const devices = (multi.length ? multi : [selection!.id]).map((key) => p.devices[key]!);
    if (devices.some((d) => !d || d.locked || d.floorId !== floorId)) return 'nudge.locked';
    const pl = devices[0]!.placement;
    if (devices.length === 1 && pl.kind === 'assembly') return frame(pl.assemblyId);
    if (devices.length === 1 && pl.kind === 'opening') {
      const o = p.openings[pl.openingId]!;
      const amount = along(axis(o.wallId));
      if (!amount) return 'nudge.along';
      const alongMm = pl.alongMm + amount;
      if (Math.abs(alongMm) > o.widthMm / 2) return 'nudge.outside';
      return [moveDevice({ id: devices[0]!.id, placement: { ...pl, alongMm } })];
    }
    let shift = delta;
    const base = devices.find((d) => d.placement.kind === 'wall')?.placement;
    if (base?.kind === 'wall') {
      const u = axis(base.wallId),
        amount = along(u);
      if (!amount) return 'nudge.along';
      shift = { x: u.x * amount, y: u.y * amount };
    }
    const result = transferDevices(p, devices, shift, false, category);
    if (!result.items) return 'bulk.' + result.error;
    return result.items.map((r) => moveDevice({ id: r.device.id, placement: r.placement }));
  }
  function frame(key: Id) {
    const f = p.assemblies[key];
    if (!f || f.floorId !== floorId || f.locked || f.members.some((m) => p.devices[m]?.locked))
      return 'nudge.locked';
    const pl = f.placement;
    if (pl.kind === 'opening') return 'nudge.outside';
    const placement =
      pl.kind === 'free'
        ? { ...pl, ...translate(pl) }
        : { ...pl, offsetMm: pl.offsetMm + along(axis(pl.wallId)) };
    if (placement.kind === 'wall' && pl.kind === 'wall') {
      if (placement.offsetMm === pl.offsetMm) return 'nudge.along';
      const w = p.walls[pl.wallId]!;
      const half = f.orientation === 'horizontal' ? ((f.members.length - 1) * f.pitchMm) / 2 : 0;
      if (
        placement.offsetMm <= half ||
        placement.offsetMm + half >= distance(p.wallNodes[w.startNode]!, p.wallNodes[w.endNode]!)
      )
        return 'bulk.axis';
      if (
        Object.values(p.openings).some(
          (o) =>
            o.wallId === pl.wallId &&
            Math.abs(o.offsetMm - placement.offsetMm) < half + o.widthMm / 2 + 100,
        )
      )
        return 'bulk.opening';
    }
    const base = resolvePlacement(p, placement);
    if (!base) return 'nudge.outside';
    const others = Object.values(p.devices)
      .filter((d) => d.floorId === floorId && !f.members.includes(d.id))
      .map((d) => resolveDevice(p, d)?.pose);
    for (const [i, m] of f.members.entries()) {
      const { pose, heightMm } = memberPose(base, f, i);
      if (others.some((other) => other && distance(other, pose) < 200 - 1e-6))
        return 'bulk.occupied';
      if (
        Object.values(p.protectionZones).some(
          (z) =>
            z.floorId === floorId &&
            applies(z, groupFor(category(p.devices[m]!.catalogCode))) &&
            hitsZone(z, pose, pose, heightMm),
        )
      )
        return 'bulk.zone';
    }
    return [moveAssembly({ id: key, placement })];
  }
  if (!id || !selection) return [];
  switch (selection.kind) {
    case 'assembly':
      return frame(id);
    case 'zone': {
      const z = p.protectionZones[id];
      if (!z || z.locked || z.floorId !== floorId) return 'nudge.locked';
      return z.link ? furniture([z.link.equipmentId]) : [saveProtection({ ...z, ...translate(z) })];
    }
    case 'wall': {
      const w = p.walls[id]!;
      if (w.locked || w.floorId !== floorId) return 'nudge.locked';
      const offsetMm = along(perpLeft(axis(id)));
      const affected = new Set(planWallMove(p, id, offsetMm)?.map((m) => m.nodeId));
      if (
        [...affected].some((k) => p.wallNodes[k]?.locked) ||
        Object.values(p.walls).some(
          (w) => w.locked && (affected.has(w.startNode) || affected.has(w.endNode)),
        )
      )
        return 'nudge.locked';
      return offsetMm ? [moveWall({ id, offsetMm, join: false })] : 'nudge.normal';
    }
    case 'wallNode': {
      const node = p.wallNodes[id]!;
      if (
        node.locked ||
        node.floorId !== floorId ||
        Object.values(p.walls).some((w) => w.locked && (w.startNode === id || w.endNode === id))
      )
        return 'nudge.locked';
      return [moveWallNode({ id, ...translate(node), join: false })];
    }
    case 'opening': {
      const o = p.openings[id]!;
      if (o.locked || p.walls[o.wallId]?.floorId !== floorId) return 'nudge.locked';
      const amount = along(axis(o.wallId));
      return amount ? [updateOpening({ id, offsetMm: o.offsetMm + amount })] : 'nudge.along';
    }
    case 'room': {
      const room = p.rooms[id]!;
      if (room.locked || room.floorId !== floorId) return 'nudge.locked';
      if (room.boundary.kind !== 'manual') return 'nudge.auto';
      return [
        updateRoom({
          id,
          boundary: { kind: 'manual', polygon: room.boundary.polygon.map(translate) },
        }),
      ];
    }
    case 'unit': {
      const u = p.units[id]!;
      if (u.locked || u.floorId !== floorId) return 'nudge.locked';
      return [saveUnit({ id, floorId, ...translate(u), kind: u.kind, name: u.name })];
    }
    case 'routeNode':
    case 'routeEdge': {
      const edge = selection.kind === 'routeEdge' ? p.routeEdges[id] : null;
      if (edge?.locked) return 'nudge.locked';
      const nodes = (edge ? [edge.a, edge.b] : [id]).map((key) => p.routeNodes[key]!);
      if (!nodes.some((n) => n.floorId === floorId) || nodes.some((n) => n.locked))
        return 'nudge.locked';
      return nodes.map((n) => {
        const local = rotate(arrow, (-p.floors[n.floorId]!.placement.rotationDeg * Math.PI) / 180);
        return moveRouteNode({ id: n.id, x: n.x + local.x * step, y: n.y + local.y * step });
      });
    }
    default:
      return [];
  }
}
