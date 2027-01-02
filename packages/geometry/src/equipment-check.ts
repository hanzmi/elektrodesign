import type { Device, Equipment, Id, Opening, Point, Project } from '@ed/core';
import { doorLeafMm } from './opening-infill';
import { resolveDevice, sideNormal } from './devices';
import { equipmentCollisions } from './equipment';
import { convexOverlap, equipmentModel, equipmentOutline, heightRange } from './equipment-shape';
import { pointInPolygon } from './polygon';
import { roomFloors } from './resolve';
import { distance } from './vec2';

/** Místnost podle středu prvku. Neukládá se, po posunu proto vždy odpovídá výkresu. */
export function equipmentRoomId(p: Project, e: Equipment): Id | null {
  const c = { x: e.x + e.widthMm / 2, y: e.y + e.heightMm / 2 };
  return roomFloors(p, e.floorId).zones.find((z) => pointInPolygon(c, z.polygon))?.id ?? null;
}

/** Čtvrtkruh křídla v souřadnicích podlaží; dvoukřídlé dveře mají dva. */
export function doorSwings(p: Project, o: Opening): { polygon: Point[]; hinge: Point }[] {
  const w = p.walls[o.wallId];
  const [a, b] = [w && p.wallNodes[w.startNode], w && p.wallNodes[w.endNode]];
  if (!w || !a || !b || !o.swing || !distance(a, b)) return [];
  if (o.kind !== 'door' && o.kind !== 'frenchDoor') return [];
  const len = distance(a, b);
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const n = sideNormal(u, o.swing.side);
  const french = o.kind === 'frenchDoor';
  const leaf = french ? o.widthMm / 2 : doorLeafMm(o);
  return (french ? (['start', 'end'] as const) : [o.swing.hinge]).map((side) => {
    const s = o.offsetMm + ((french ? o.widthMm : leaf) / 2) * (side === 'start' ? -1 : 1);
    const k = side === 'start' ? 1 : -1;
    const hinge = {
      x: a.x + u.x * s + (n.x * w.thicknessMm) / 2,
      y: a.y + u.y * s + (n.y * w.thicknessMm) / 2,
    };
    const arc = Array.from({ length: 13 }, (_, i): Point => {
      const f = (i * Math.PI) / 24;
      const [c, d] = [Math.cos(f) * leaf * k, Math.sin(f) * leaf];
      return { x: hinge.x + u.x * c + n.x * d, y: hinge.y + u.y * c + n.y * d };
    });
    return { hinge, polygon: [hinge, ...arc] };
  });
}

export type EquipmentIssueKind = 'overlap' | 'wall' | 'door' | 'zone' | 'socket';
export interface EquipmentIssue {
  kind: EquipmentIssueKind;
  equipmentId: Id;
  /** Druhý kus, stěna, dveře, zóna nebo zásuvka. */
  otherId: Id;
  floorId: Id;
  /** `model` = podle obrysu modelu, `box` = podle obálky, skutečný tvar může být menší. */
  shape: 'model' | 'box';
  /** Chybí výška, proto se počítá celý prostor od podlahy ke stropu. */
  heightUnknown: boolean;
}
/** Nálezy vybavení na podlaží. Nic neposouvají, jen ukazují místo. */
export function equipmentIssues(
  p: Project,
  floorId: Id | null,
  isSocket: (d: Device) => boolean,
): EquipmentIssue[] {
  const rows = Object.values(p.equipment).filter((e) => !floorId || e.floorId === floorId);
  const out: EquipmentIssue[] = [];
  const exact = (e: Equipment) => !!equipmentModel(p, e);
  const doors = Object.values(p.openings).flatMap((o) =>
    doorSwings(p, o).map((s) => ({ ...s, o, floorId: p.walls[o.wallId]!.floorId })),
  );
  const sockets = Object.values(p.devices)
    .filter((d) => isSocket(d))
    .flatMap((d) => {
      const at = resolveDevice(p, d);
      return at ? [{ d, ...at }] : [];
    });
  for (const e of rows) {
    const outline = equipmentOutline(p, e);
    const [low, high] = heightRange(e);
    const add = (kind: EquipmentIssueKind, otherId: Id, shape = exact(e)) =>
      out.push({
        ...{ kind, otherId, equipmentId: e.id, floorId: e.floorId },
        shape: shape ? 'model' : 'box',
        heightUnknown: e.elevationMm === undefined,
      });
    const hit = equipmentCollisions(p, e);
    for (const x of hit.equipment) if (e.id < x.id) add('overlap', x.id, exact(e) && exact(x));
    for (const w of hit.walls) add('wall', w.id);
    for (const x of doors)
      if (x.floorId === e.floorId && low < x.o.sillMm + x.o.heightMm && high > x.o.sillMm)
        if (convexOverlap(outline, x.polygon)) add('door', x.o.id);
    for (const z of Object.values(p.protectionZones)) {
      // servisní odstup jednoho kusu nesmí zabrat jiný kus
      if (z.floorId !== e.floorId || !z.link || z.link.equipmentId === e.id) continue;
      if (low >= (z.toMm ?? Infinity) || high <= (z.fromMm ?? 0)) continue;
      const box = [
        { x: z.x, y: z.y },
        { x: z.x + z.widthMm, y: z.y },
        { x: z.x + z.widthMm, y: z.y + z.heightMm },
        { x: z.x, y: z.y + z.heightMm },
      ];
      if (convexOverlap(outline, box)) add('zone', z.id);
    }
    for (const { d, pose, heightMm } of sockets) {
      if (d.floorId !== e.floorId || e.linkedIds?.includes(d.id)) continue;
      if (heightMm !== null && (heightMm < low || heightMm > high)) continue;
      // přístup k zásuvce se měří 50 mm před lícem, kde je vidlice
      const r = (pose.rotationDeg * Math.PI) / 180;
      const at = { x: pose.x + 50 * Math.cos(r), y: pose.y + 50 * Math.sin(r) };
      const k = 1;
      const spot = [
        { x: at.x - k, y: at.y - k },
        { x: at.x + k, y: at.y - k },
        { x: at.x + k, y: at.y + k },
        { x: at.x - k, y: at.y + k },
      ];
      if (convexOverlap(outline, spot)) add('socket', d.id);
    }
  }
  return out;
}
