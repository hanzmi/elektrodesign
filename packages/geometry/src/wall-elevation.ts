import type { Project, Wall, WallSide } from '@ed/core';
import { resolveDevice } from './devices';
import { distance, normalize, sub, dot } from './vec2';

export function wallElevation(p: Project, w: Wall, side: WallSide) {
  const a = p.wallNodes[w.startNode]!,
    b = p.wallNodes[w.endNode]!;
  const length = distance(a, b),
    axis = normalize(sub(b, a));
  const fromLeft = (offset: number) => (side === 'right' ? offset : length - offset);
  const openings = Object.values(p.openings)
    .filter((o) => o.wallId === w.id)
    .map((o) => ({ ...o, x: fromLeft(o.offsetMm) }));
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
