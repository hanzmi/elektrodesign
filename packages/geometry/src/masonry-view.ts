import type { Masonry, Project, Wall } from '@ed/core';
import { masonryRun } from './masonry-run';
import { roomFloors } from './resolve';

/** Podklady kladečského plánu průběžné stěny. `levels` jde předat, počítá-li se víc stěn podlaží. */
export function masonryView(
  project: Project,
  wall: Wall,
  levels = roomFloors(project, wall.floorId),
) {
  const view = (() => {
    const run = masonryRun(project, wall);
    const openings = run.openings.map((o) => {
      const source = project.openings[o.id]!;
      return {
        ...o,
        floorMm: levels.at(project.walls[o.wallId]!, source.offsetMm, source.floorRoomId),
      };
    });
    const floors = run.parts.flatMap((part) => {
      const adjacent = levels.adjacent(part.wall);
      return [...new Set(adjacent.length ? adjacent.map((z) => z.mm) : [levels.base])].map(
        (mm) => ({ ...part, mm }),
      );
    });
    return { ...run, openings, floors };
  })();
  const initial: Masonry = view.settings ?? {
    name: 'Vlastní tvárnice',
    length: 600,
    height: 250,
    depth: wall.thicknessMm,
    bed: 0,
    joint: 0,
    shift: 300,
    left: 0,
    right: 0,
    base: 0,
    top: 0,
    reverse: false,
  };
  const draft: Masonry = {
    ...initial,
    baseJoint: initial.baseJoint ?? 0,
    lintelHeight: initial.lintelHeight ?? 250,
    bearing: initial.bearing ?? 250,
    minBond: initial.minBond ?? Math.min(100, initial.length / 2),
  };
  return { levels, view, initial, draft };
}
