import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type Command,
  type CommandContext,
  type Id,
  type Project,
  type RouteLaying,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '../../packages/core/src/index';
import {
  addWalls,
  placeDevice,
  snapToWallFace,
  addRoutePath,
  addRiser,
} from '../../packages/geometry/src/index';
import {
  createPanel,
  addPanelDevice,
  connectDevice,
  addBusLine,
  setBusMember,
} from '../../packages/electrical/src/index';
interface Fixture {
  floors: {
    name: string;
    elevationMm: number;
    clearHeightMm: number;
    walls: { points: [number, number][]; closed: boolean }[];
  }[];
  panel: { key: string; floor: number; code: string; at: [number, number]; heightMm: number };
  panelDevices: string[];
  devices: {
    key: string;
    floor: number;
    code: string;
    at: [number, number];
    heightMm?: number;
    ceiling?: boolean;
  }[];
  connections: [string, string][];
  bus: { area: number; line: number; members: string[] };
  routes: { floor: number; laying: RouteLaying; zMm: number; points: [number, number][] }[];
  risers: { from: [number, number, number]; toFloor: number; toAt: [number, number] }[];
  expected: Record<string, { to: string; pathMm: number; stubMm: number; lengthMm: number }>;
}

export const fixture: Fixture = JSON.parse(
  readFileSync(fileURLToPath(new URL('./dum-trasy.json', import.meta.url)), 'utf8'),
);
export function build() {
  const ids = createSeededIdGenerator(404);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'M4' }, ids);
  const run = (cmd: Command, ctx = user) => (p = execute(p, cmd, ctx).state);
  for (const f of fixture.floors) {
    run(addFloor({ name: f.name, elevationMm: f.elevationMm, clearHeightMm: f.clearHeightMm }));
    const floorId = p.floorOrder.at(-1)!;
    for (const w of f.walls)
      run(
        addWalls({
          floorId,
          points: w.points.map(([x, y]) => ({ x, y })),
          closed: w.closed,
          thicknessMm: 200,
        }),
      );
  }
  const floorOf = (i: number) => p.floorOrder[i]!;
  const key = new Map<string, Id>();
  const place = (
    k: string,
    floor: number,
    code: string,
    [x, y]: [number, number],
    heightMm: number | null,
    ceiling = false,
  ) => {
    const id = ids.next();
    const floorId = floorOf(floor);
    const snap = ceiling ? null : snapToWallFace(p, floorId, { x, y }, 300);
    run(
      placeDevice({
        id,
        floorId,
        catalogCode: code,
        placement: snap
          ? { kind: 'wall', wallId: snap.wallId, offsetMm: snap.offsetMm, side: snap.side }
          : { kind: 'free', x, y, rotationDeg: 0 },
        mounting: ceiling ? 'ceiling' : 'wall',
        heightMm,
      }),
    );
    key.set(k, id);
    return id;
  };
  const fp = fixture.panel;
  const rzv = place(fp.key, fp.floor, fp.code, fp.at, fp.heightMm);
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: rzv, label: fp.key }));
  for (const label of fixture.panelDevices) {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, kind: 'breaker', label }));
    key.set(label, id);
  }
  for (const d of fixture.devices)
    place(d.key, d.floor, d.code, d.at, d.heightMm ?? null, d.ceiling ?? false);
  for (const [from, to] of fixture.connections) {
    const t = key.get(to)!;
    run(
      connectDevice({
        deviceId: key.get(from)!,
        to: p.panelDevices[t]
          ? { kind: 'panelDevice', panelDeviceId: t, channel: 1 }
          : { kind: 'device', deviceId: t },
      }),
    );
  }
  const lineId = ids.next();
  run(addBusLine({ id: lineId, area: fixture.bus.area, line: fixture.bus.line, panelId }));
  fixture.bus.members.forEach((m, i) =>
    run(setBusMember({ lineId, member: { kind: 'device', deviceId: key.get(m)! }, index: i + 1 })),
  );
  for (const r of fixture.routes)
    run(
      addRoutePath({
        floorId: floorOf(r.floor),
        laying: r.laying as Exclude<RouteLaying, 'riser'>,
        zMm: r.zMm,
        points: r.points.map(([x, y]) => ({ x, y })),
      }),
    );
  const nodeAt = (floor: number, x: number, y: number) =>
    Object.values(p.routeNodes).find((n) => n.floorId === floorOf(floor) && n.x === x && n.y === y)!
      .id;
  for (const r of fixture.risers)
    run(
      addRiser({
        nodeId: nodeAt(r.from[0], r.from[1], r.from[2]),
        toFloorId: floorOf(r.toFloor),
        toNodeId: nodeAt(r.toFloor, r.toAt[0], r.toAt[1]),
        zMm: 0,
      }),
    );
  return {
    get p() {
      return p;
    },
    run,
    ids,
    place,
    k: (name: string) => key.get(name)!,
    nodeAt,
    floorOf,
  };
}
