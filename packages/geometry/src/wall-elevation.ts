import { avoidLintels } from './lintel-routing';
import { BOX_DIAMETER_MM, wallRiser, type WallRiser } from './wall-riser';
import { roomFloors } from './resolve';
import { conduitZ } from '@ed/core';
import { moveAssembly, moveDevice, updateDevice, updateAssembly } from './device-commands';
import { projectOnSegment, segmentIntersection } from './segment';
import type { PathPoint, Id, Project, Wall, WallSide } from '@ed/core';
import { frameFeed, resolveDevice } from './devices';
import { distance, normalize, sub, dot } from './vec2';

export function wallElevation(
  p: Project,
  w: Wall,
  side: WallSide,
  levels?: ReturnType<typeof roomFloors>,
) {
  const a = p.wallNodes[w.startNode]!,
    b = p.wallNodes[w.endNode]!;
  const length = distance(a, b),
    axis = normalize(sub(b, a));
  const fromLeft = (offset: number) => (side === 'right' ? offset : length - offset);
  const floors =
    levels ??
    (Object.values(p.rooms).some((r) => r.floorId === w.floorId && r.floorBuildUpMm != null)
      ? roomFloors(p, w.floorId)
      : undefined);
  const openings = Object.values(p.openings)
    .filter((o) => o.wallId === w.id)
    .map((o) => ({
      ...o,
      x: fromLeft(o.offsetMm),
      sillMm: o.sillMm + (floors ? floors.at(w, o.offsetMm, o.floorRoomId) - floors.base : 0),
    }));
  const devices = Object.values(p.devices).flatMap((d) => {
    const pl =
      d.placement.kind === 'assembly'
        ? p.assemblies[d.placement.assemblyId]?.placement
        : d.placement;
    if (!pl || pl.kind === 'free' || pl.side !== side) return [];
    const resolved = resolveDevice(p, d);
    if (!resolved || resolved.pose.wallId !== w.id) return [];
    return [
      {
        id: d.id,
        code: d.catalogCode,
        diameter: BOX_DIAMETER_MM,
        depth: d.frameDepthMm ?? 45,
        x: fromLeft(dot(sub(resolved.pose, a), axis)),
        heightMm: resolved.heightMm,
      },
    ];
  });
  return { length, openings, devices };
}

export function sectionGaps(view: ReturnType<typeof wallElevation>, x: number) {
  return view.openings.filter((o) => Math.abs(o.x - x) < o.widthMm / 2);
}

type Connection = {
  risers?: readonly (WallRiser & { deviceId: Id })[];
  lintelDetour?: boolean;
  findings?: readonly string[];
  sleeves?: readonly { start: PathPoint; end: PathPoint; lengthMm: number }[];
  deviceId: Id;
  toDeviceId: Id;
  status: string;
  points: readonly PathPoint[];
};
export function elevationWiring(
  p: Project,
  w: Wall,
  side: WallSide,
  view: ReturnType<typeof wallElevation>,
  cables: readonly Connection[],
) {
  const start = p.wallNodes[w.startNode]!;
  const axis = normalize(sub(p.wallNodes[w.endNode]!, start));
  const normal = side === 'right' ? { x: -axis.y, y: axis.x } : { x: axis.y, y: -axis.x };
  const lines: {
    x: number;
    z: number;
    x2: number;
    z2: number;
    planned: boolean;
    depthMm?: number | null | undefined;
  }[] = [];
  const visible = new Map(view.devices.map((d) => [d.id, d]));
  const missingEntry = new Set<Id>();
  const blocked = new Set<Id>();
  /** Přívody vedené po stěně mimo osu krabice (kanál ve zdivu, obchůzka překladu). */
  const risers = new Map<Id, WallRiser>();
  const shownEntry = new Set<Id>();
  const connected = new Set<Id>(),
    missing = new Set<Id>();
  const project = (pt: PathPoint) => {
    const delta = sub(pt, start);
    const offset = dot(delta, axis),
      depth = dot(delta, normal);
    if (
      pt.floorId !== w.floorId ||
      offset < 0 ||
      offset > view.length ||
      depth < -0.01 ||
      depth > w.thicknessMm / 2 + 0.01
    )
      return null;
    return side === 'right' ? offset : view.length - offset;
  };
  // Používáme stejné úseky jako ve 3D a soupisu. Každý kabel se počítá samostatně.
  const sleeves = cables.flatMap((c) =>
    c.status === 'noRoute'
      ? []
      : (c.sleeves ?? []).flatMap((part) => {
          const x = project(part.start),
            x2 = project(part.end);
          const z = part.start.zMm,
            z2 = part.end.zMm;
          if (
            x === null ||
            x2 === null ||
            Math.max(z, z2) > w.heightMm + 0.01 ||
            Math.min(z, z2) < -0.01 ||
            Math.hypot(x - x2, z - z2) < 0.01
          )
            return [];
          return [{ x, x2, z, z2, lengthMm: part.lengthMm, deviceId: c.deviceId }];
        }),
  );
  for (const c of cables) {
    for (const r of c.risers ?? [])
      if (visible.has(r.deviceId) && !risers.has(r.deviceId)) risers.set(r.deviceId, r);
    const framed = [c.deviceId, c.toDeviceId].some(
      (id) => p.devices[id]?.placement.kind === 'assembly',
    );
    for (const [id, index] of [
      [c.deviceId, 1],
      [c.toDeviceId, -2],
    ] as const) {
      const device = visible.get(id);
      if (!device) continue;
      if (c.status === 'noRoute') {
        if (c.findings?.includes('lintelConflict')) blocked.add(frameFeed(p, id).id);
        missing.add(id);
        continue;
      }
      connected.add(id);
      if (c.lintelDetour) {
        const feed = frameFeed(p, id);
        // Sledujeme skutečnou odbočku od tohoto konce. Výška trasy se
        // může lišit od výchozí roviny, například po úpravě skladby.
        const end = index === 1 ? c.points : c.points.slice().reverse();
        const rise = end.find((pt, i) => i > 0 && pt.zMm !== end[0]!.zMm);
        if (
          feed.entry &&
          rise &&
          rise.floorId === w.floorId &&
          (feed.entry === 'ceilingConduit' ? rise.zMm > end[0]!.zMm : rise.zMm < end[0]!.zMm)
        )
          shownEntry.add(feed.id);
        continue;
      }
      if (framed) {
        const feed = frameFeed(p, id),
          anchor = visible.get(feed.id);
        if (
          anchor &&
          anchor.heightMm !== null &&
          feed.entry &&
          c.points.some((a, i) => {
            const b = c.points[i + 1];
            if (!b || a.zMm === b.zMm) return false;
            const x = project(a),
              x2 = project(b);
            return (
              x !== null &&
              x2 !== null &&
              Math.abs(x - anchor.x) < 0.01 &&
              Math.abs(x2 - anchor.x) < 0.01 &&
              (feed.entry === 'floorConduit'
                ? Math.min(a.zMm, b.zMm) < anchor.heightMm!
                : Math.max(a.zMm, b.zMm) > anchor.heightMm!)
            );
          })
        )
          shownEntry.add(feed.id);
        continue;
      }
      const q = c.points.at(index);
      if (!q || device.heightMm === null) continue;
      // Samotné propojení prvků ještě neznamená viditelný svislý přívod.
      const entry = p.devices[id]?.cableEntry;
      const end = c.points.at(index === 1 ? 0 : -1);
      const vertical =
        c.status !== 'free' ||
        (end &&
          project(end) !== null &&
          project(q) !== null &&
          Math.abs(end.x - q.x) < 0.01 &&
          Math.abs(end.y - q.y) < 0.01);
      if (
        vertical &&
        (entry === 'floorConduit' ? q.zMm < device.heightMm : q.zMm > device.heightMm)
      )
        shownEntry.add(id);
      if (c.status === 'free') continue;
      if (device.heightMm !== q.zMm)
        lines.push({
          depthMm: p.devices[id]?.wireDepthMm,
          x: device.x,
          z: device.heightMm,
          x2: device.x,
          z2: q.zMm,
          planned: false,
        });
    }
    if (c.status === 'noRoute') continue;
    // Napojení na první a poslední bod trasy je svislé a pak vodorovné.
    for (let i = 1; i < c.points.length; i++) {
      const a = c.points[i - 1]!,
        b = c.points[i]!;
      const x = project(a),
        x2 = project(b);
      if (x === null || x2 === null) continue;
      const automatic = !c.lintelDetour && !framed && c.status !== 'free';
      const z = automatic && i === 1 ? b.zMm : a.zMm;
      const z2 = automatic && i === c.points.length - 1 ? a.zMm : b.zMm;
      if (x !== x2 || z !== z2) {
        const endpoint = i === 1 ? c.deviceId : i === c.points.length - 1 ? c.toDeviceId : null;
        const depthMm =
          Math.abs(x - x2) > 0.01 && Math.abs(z - z2) < 0.01
            ? w.horizontalDepthMm?.[side]
            : !automatic && endpoint && Math.abs(x - x2) < 0.01
              ? p.devices[endpoint]?.wireDepthMm
              : undefined;
        lines.push({ x, z, x2, z2, planned: false, depthMm });
      }
    }
  }
  for (const d of view.devices) {
    const feed = frameFeed(p, d.id);
    if (feed.id !== d.id) continue;
    const entry = feed.entry;
    if (!entry || d.heightMm === null || shownEntry.has(d.id)) continue;
    if (connected.has(d.id)) missingEntry.add(d.id);
    if (blocked.has(d.id)) continue;
    const along = side === 'right' ? d.x : view.length - d.x;
    const foot = {
      floorId: w.floorId,
      x: start.x + axis.x * along + (normal.x * w.thicknessMm) / 2,
      y: start.y + axis.y * along + (normal.y * w.thicknessMm) / 2,
      zMm: d.heightMm,
    };
    const planeZ = conduitZ(p.floors[w.floorId]!, entry);
    const wallId = resolveDevice(p, p.devices[d.id]!)?.pose.wallId;
    const riser = wallId ? wallRiser(p, wallId, foot, planeZ) : null;
    if (riser && !risers.has(d.id)) risers.set(d.id, riser);
    const path = riser?.channel
      ? { points: [...riser.points, { ...riser.points.at(-1)!, zMm: planeZ }] }
      : avoidLintels(p, [foot, { ...foot, zMm: planeZ }], true, [], entry === 'ceilingConduit');
    if (!path) {
      blocked.add(d.id);
      continue;
    }
    const offset = (v: PathPoint) => d.x + dot(sub(v, foot), axis) * (side === 'right' ? 1 : -1);
    for (const [i, pt] of path.points.entries()) {
      const next = path.points[i + 1];
      if (next)
        lines.push({
          x: offset(pt),
          z: pt.zMm,
          x2: offset(next),
          z2: next.zMm,
          planned: true,
          depthMm: p.devices[d.id]?.wireDepthMm,
        });
    }
  }
  return { lines, risers, blocked, missing, connected, missingEntry, sleeves };
}

// Mimo osu válcové krabice je výškou řezu délka tětivy.
export function sectionContents(
  view: ReturnType<typeof wallElevation>,
  lines: ReturnType<typeof elevationWiring>['lines'],
  x: number,
) {
  const frames = view.devices.flatMap((d) => {
    const radius = d.diameter / 2;
    const offset = Math.abs(d.x - x);
    if (d.heightMm === null || offset >= radius) return [];
    return [{ ...d, z: d.heightMm, chord: 2 * Math.sqrt(radius ** 2 - offset ** 2) }];
  });
  const wires = lines.flatMap((l) => {
    const dx = l.x2 - l.x;
    if (Math.abs(dx) < 0.001) return Math.abs(x - l.x) <= 3 ? [{ ...l, cross: false }] : [];
    const ratio = (x - l.x) / dx;
    if (ratio < 0 || ratio > 1) return [];
    const z = l.z + ratio * (l.z2 - l.z);
    return [{ ...l, z, z2: z, cross: true }];
  });
  return { frames, wires };
}

export const schematicWireDepth = (thickness: number) => Math.min(20, thickness / 2);
type Face = {
  devices: ReturnType<typeof wallElevation>['devices'];
  lines: ReturnType<typeof elevationWiring>['lines'];
};
export function oppositeChecks(front: Face, back: Face, length: number, thickness: number) {
  const rear = back.devices.map((d) => ({ ...d, x: length - d.x }));
  const rearLines = back.lines.map((l) => ({ ...l, x: length - l.x, x2: length - l.x2 }));
  const pairs: { id: Id; other: Id; x: number; gap: number }[] = [];
  for (const a of front.devices)
    for (const b of rear) {
      if (a.heightMm === null || b.heightMm === null) continue;
      if (Math.hypot(a.x - b.x, a.heightMm - b.heightMm) >= (a.diameter + b.diameter) / 2) continue;
      pairs.push({ id: a.id, other: b.id, x: (a.x + b.x) / 2, gap: thickness - a.depth - b.depth });
    }
  const wireDepth = schematicWireDepth(thickness);
  const risks = new Map<string, number>();
  const segment = (l: Face['lines'][number]) =>
    [
      { x: l.x, y: l.z },
      { x: l.x2, y: l.z2 },
    ] as const;
  function inspect(boxes: Face['devices'], wires: Face['lines']) {
    for (const box of boxes) {
      if (box.heightMm === null) continue;
      for (const wire of wires) {
        if (box.depth + (wire.depthMm ?? wireDepth) < thickness) continue;
        const hit = projectOnSegment({ x: box.x, y: box.heightMm }, ...segment(wire));
        if (hit.distance <= box.diameter / 2) risks.set(box.id, hit.point.x);
      }
    }
  }
  inspect(front.devices, rearLines);
  inspect(rear, front.lines);

  for (const a of front.lines)
    for (const b of rearLines) {
      if ((a.depthMm ?? wireDepth) + (b.depthMm ?? wireDepth) < thickness) continue;
      const [p, q] = segment(a),
        [r, s] = segment(b);
      const hit =
        segmentIntersection(p, q, r, s)?.point ??
        [p, q, r, s].find(
          (v) =>
            projectOnSegment(v, p, q).distance < 0.001 &&
            projectOnSegment(v, r, s).distance < 0.001,
        );
      if (hit) risks.set('wire' + hit.x, hit.x);
    }
  return { pairs, risks: [...new Set(risks.values())] };
}

// Souřadnicové kóty od levého okraje a podlahy. Shodné hodnoty sdílejí
// jednu vynášecí čáru až k nejvzdálenějšímu bodu.
export function elevationDimensions(
  view: ReturnType<typeof wallElevation>,
  lines: Face['lines'],
  height: number,
  scale: number,
) {
  const horizontal = new Map<number, number>(),
    vertical = new Map<number, number>();
  function record(x: number, z: number) {
    if (x < 0 || x > view.length || z < 0 || z > height) return;
    const left = Math.round(x),
      above = Math.round(z);
    horizontal.set(left, Math.max(horizontal.get(left) ?? 0, height - z));
    vertical.set(above, Math.max(vertical.get(above) ?? 0, x));
  }
  for (const d of view.devices) if (d.heightMm !== null) record(d.x, d.heightMm);
  for (const l of lines) {
    record(l.x, l.z);
    record(l.x2, l.z2);
  }
  function layout(values: Map<number, number>, gap: number) {
    const ends: number[] = [];
    const marks = [...values]
      .sort(([a], [b]) => a - b)
      .map(([mm, reach]) => {
        const position = mm * scale;
        let lane = ends.findIndex((end) => end <= position);
        if (lane === -1) lane = ends.length;
        ends[lane] = position + gap;
        return { mm, reach: reach * scale, position, lane };
      });
    return { marks, count: ends.length };
  }
  return { left: layout(horizontal, 54), above: layout(vertical, 21) };
}

// Posun měřené osy zachová vazbu na otvor i rozteče celého rámečku.
export function elevationMove(
  p: Project,
  w: Wall,
  side: WallSide,
  id: Id,
  axis: 'x' | 'heightMm',
  value: number,
) {
  const view = wallElevation(p, w, side);
  const target = view.devices.find((d) => d.id === id);
  const device = p.devices[id];
  if (!target || target.heightMm === null || !device || !Number.isFinite(value)) return null;
  const assembly =
    device.placement.kind === 'assembly' ? p.assemblies[device.placement.assemblyId] : undefined;
  const anchor = assembly?.placement ?? device.placement;
  if (anchor.kind !== 'wall' && anchor.kind !== 'opening') return null;
  const delta = value - (axis === 'x' ? target.x : target.heightMm);
  const group = view.devices.filter((d) =>
    assembly ? assembly.members.includes(d.id) : d.id === id,
  );
  for (const member of group) {
    if (member.heightMm === null) return null;
    const x = member.x + (axis === 'x' ? delta : 0),
      z = member.heightMm + (axis === 'heightMm' ? delta : 0);
    if (x < 0 || x > view.length || z < 0 || z > w.heightMm) return null;
    for (const o of view.openings) {
      const dx = Math.max(0, Math.abs(x - o.x) - o.widthMm / 2);
      const dz = Math.max(0, o.sillMm - z, z - o.sillMm - o.heightMm);
      if (Math.hypot(dx, dz) < member.diameter / 2) return null;
    }
  }
  if (axis === 'heightMm') {
    if (!assembly) return updateDevice({ id, heightMm: value });
    return assembly.heightMm === null
      ? null
      : updateAssembly({ id: assembly.id, heightMm: assembly.heightMm + delta });
  }
  const shift = side === 'right' ? delta : -delta;
  const placement =
    anchor.kind === 'wall'
      ? { ...anchor, offsetMm: anchor.offsetMm + shift }
      : { ...anchor, alongMm: anchor.alongMm + shift };
  return assembly ? moveAssembly({ id: assembly.id, placement }) : moveDevice({ id, placement });
}
