import { execute, type Project, type CommandContext } from '@ed/core';
import { addWalls, addRoom, addOpening } from './commands';
// Rozměry pokoje jsou světlé. Osy protilehlých stěn jsou od sebe o tloušťku stěny dál.
export function starterLayout(
  p: Project,
  ctx: CommandContext,
  options:
    | { kind: 'room'; width: number; height: number; name: string }
    | { kind: 'example'; names: [string, string] },
) {
  const example = options.kind === 'example';
  const names = example ? options.names : [options.name];
  const width = example ? 8000 : options.width,
    height = example ? 4000 : options.height;
  if (![width, height].every((n) => Number.isInteger(n) && n >= 500 && n <= 100000))
    throw new RangeError();

  const floorId = p.floorOrder[0]!;
  const w = width + 200,
    h = height + 200;
  const run = (cmd: Parameters<typeof execute>[1]) => {
    p = execute(p, cmd, ctx).state;
  };
  run(
    addWalls({
      floorId,
      closed: true,
      thicknessMm: 200,
      type: 'exterior',
      points: [
        { x: 0, y: 0 },
        { x: w, y: 0 },
        { x: w, y: h },
        { x: 0, y: h },
      ],
    }),
  );
  if (example) {
    const walls = Object.values(p.walls);
    const top = walls.find(
      (w) => p.wallNodes[w.startNode]!.y === 0 && p.wallNodes[w.endNode]!.y === 0,
    )!;
    const bottom = walls.find(
      (w) => p.wallNodes[w.startNode]!.y === h && p.wallNodes[w.endNode]!.y === h,
    )!;
    run(
      addWalls({
        floorId,
        thicknessMm: 120,
        type: 'partition',
        points: [
          { wallId: top.id, t: 0.5 },
          { wallId: bottom.id, t: 0.5 },
        ],
      }),
    );
    const partition = Object.values(p.walls).find((w) => w.type === 'partition')!;
    run(addOpening({ wallId: partition.id, kind: 'door', offsetMm: 3000, widthMm: 900 }));
    for (const wall of Object.values(p.walls)) {
      const a = p.wallNodes[wall.startNode]!,
        b = p.wallNodes[wall.endNode]!;
      if (a.y === 0 && b.y === 0)
        run(
          addOpening({
            wallId: wall.id,
            kind: 'window',
            offsetMm: 2000,
            widthMm: 1600,
            heightMm: 1500,
            sillMm: 900,
          }),
        );
      if (a.y === h && b.y === h && Math.min(a.x, b.x) === 0)
        run(addOpening({ wallId: wall.id, kind: 'door', offsetMm: 1800, widthMm: 1000 }));
    }
  }
  names.forEach((name, i) =>
    run(
      addRoom({
        floorId,
        name,
        type: example ? (i ? 'bedroom' : 'living-kitchen') : 'room',
        boundary: { kind: 'auto', seed: { x: example ? w * (i ? 0.75 : 0.25) : w / 2, y: h / 2 } },
      }),
    ),
  );
  return p;
}
