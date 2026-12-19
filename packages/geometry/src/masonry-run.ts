import type { Id, Project, Wall, Masonry, Opening } from '@ed/core';
import { distance } from './vec2';

type Part = { wall: Wall; backwards: boolean; offset: number; length: number };

// Půdorys si zachová uzly napojení. Pouze pro zdění rozvineme přímou stěnu do jedné osy.
export function masonryRun(p: Pick<Project, 'walls' | 'wallNodes' | 'openings'>, selected: Wall) {
  const nodes = p.wallNodes;
  const a = nodes[selected.startNode]!,
    b = nodes[selected.endNode]!;
  const length = distance(a, b);
  const axis = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const members = [selected];
  const seen = new Set([selected.id]);
  const byNode = new Map<Id, Wall[]>();
  if (
    selected.type === 'loadBearing' ||
    selected.type === 'exterior' ||
    selected.type === 'partition'
  ) {
    for (const w of Object.values(p.walls)) {
      if (
        w.floorId !== selected.floorId ||
        w.type !== selected.type ||
        w.heightMm !== selected.heightMm ||
        w.thicknessMm !== selected.thicknessMm
      )
        continue;
      for (const id of [w.startNode, w.endNode]) {
        const list = byNode.get(id) ?? [];
        list.push(w);
        byNode.set(id, list);
      }
    }
  }
  function extend(id: Id, sign: number) {
    for (;;) {
      const candidates = (byNode.get(id) ?? []).filter((w) => {
        if (seen.has(w.id)) return false;
        const n = nodes[w.startNode === id ? w.endNode : w.startNode]!;
        const dx = n.x - nodes[id]!.x,
          dy = n.y - nodes[id]!.y;
        return (axis.x * dx + axis.y * dy) * sign > 0 && Math.abs(axis.x * dy - axis.y * dx) < 0.01;
      });
      if (candidates.length !== 1) return id;
      const next = candidates[0]!;
      members.push(next);
      seen.add(next.id);
      id = next.startNode === id ? next.endNode : next.startNode;
    }
  }
  let startNode = extend(selected.startNode, -1),
    endNode = extend(selected.endNode, 1);
  if (members.length > 1 && (Math.abs(axis.x) > Math.abs(axis.y) ? axis.x : axis.y) < 0)
    [startNode, endNode] = [endNode, startNode];
  const start = nodes[startNode]!;
  const parts = members
    .map((wall) => {
      const from = nodes[wall.startNode]!,
        to = nodes[wall.endNode]!;
      const x = distance(start, from),
        y = distance(start, to);
      return { wall, backwards: x > y, offset: Math.min(x, y), length: distance(from, to) };
    })
    .sort((u, v) => u.offset - v.offset);
  const lookup = new Map(parts.map((part) => [part.wall.id, part]));
  const openings: Opening[] = [];
  for (const o of Object.values(p.openings)) {
    const part = lookup.get(o.wallId);
    if (!part) continue;
    const swing =
      part.backwards && o.kind === 'pocketDoor'
        ? {
            hinge: o.swing?.hinge === 'end' ? ('start' as const) : ('end' as const),
            side: o.swing?.side ?? 'left',
          }
        : o.swing;
    openings.push({
      ...o,
      swing,
      offsetMm: part.offset + (part.backwards ? part.length - o.offsetMm : o.offsetMm),
    });
  }
  openings.sort((u, v) => u.offsetMm - v.offsetMm);
  const first = parts[0]!,
    last = parts[parts.length - 1]!;
  const source = parts.find((part) => part.wall.masonry);
  const initial = source?.wall.masonry;
  const lintelSizes: NonNullable<Masonry['lintelSizes']> = {};
  for (const o of openings) {
    const size = lookup.get(o.wallId)?.wall.masonry?.lintelSizes?.[o.id];
    if (size) lintelSizes[o.id] = size;
  }
  const settings =
    initial && source
      ? {
          ...initial,
          reverse: initial.reverse !== source.backwards,
          leftJoin: first.wall.masonry?.[first.backwards ? 'rightJoin' : 'leftJoin'],
          rightJoin: last.wall.masonry?.[last.backwards ? 'leftJoin' : 'rightJoin'],
          left: first.wall.masonry?.[first.backwards ? 'right' : 'left'] ?? 0,
          right: last.wall.masonry?.[last.backwards ? 'left' : 'right'] ?? 0,
          lintelSizes,
        }
      : undefined;
  const wall = { ...selected, startNode, endNode, locked: members.some((w) => w.locked) };
  const context = {
    wallNodes: nodes,
    walls: Object.fromEntries(Object.entries(p.walls).filter(([, w]) => !seen.has(w.id))),
  };
  return { wall, parts, length: distance(start, nodes[endNode]!), openings, context, settings };
}

export function segmentMasonry(parts: Part[], draft: Masonry, openings: Opening[]) {
  return parts.map(({ wall, backwards }, index) => {
    const start = index === 0 ? draft.leftJoin : undefined,
      end = index === parts.length - 1 ? draft.rightJoin : undefined;
    const left = index === 0 ? draft.left : 0,
      right = index === parts.length - 1 ? draft.right : 0;
    const lintelSizes: NonNullable<Masonry['lintelSizes']> = {};
    for (const o of openings) {
      const size = draft.lintelSizes?.[o.id];
      if (o.wallId === wall.id && size) lintelSizes[o.id] = size;
    }
    return {
      id: wall.id,
      masonry: {
        ...draft,
        lintelSizes,
        leftJoin: backwards ? end : start,
        rightJoin: backwards ? start : end,
        left: backwards ? right : left,
        right: backwards ? left : right,
        reverse: draft.reverse !== backwards,
      },
    };
  });
}
