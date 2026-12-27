import { DEFAULT_CATALOG_CZ } from '../../packages/catalog/src/index';
import {
  type Command,
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '../../packages/core/src/index';
import { addRoutePath, addWalls, placeDevice } from '../../packages/geometry/src/index';
import {
  addBusLine,
  addPanelDevice,
  connectDevice,
  createPanel,
  setBusMember,
} from '../../packages/electrical/src/index';

export interface HouseSize {
  floors: number;
  /** Místnosti 4 × 4 m na podlaží: sloupce × řady. */
  cols: number;
  rows: number;
  devicesPerFloor: number;
  /** Rozteč mřížky tras pod stropem v mm; určuje počet hran. */
  routeStepMm: number;
}

/**
 * Velikosti pro měření (#92). `limit` odpovídá výkonovému cíli ve SPEC:
 * 1 000 prvků a 5 000 hran tras na podlaží.
 */
export const SIZES = {
  dum: { floors: 2, cols: 4, rows: 3, devicesPerFloor: 100, routeStepMm: 1000 },
  velky: { floors: 3, cols: 6, rows: 4, devicesPerFloor: 300, routeStepMm: 1000 },
  limit: { floors: 1, cols: 10, rows: 10, devicesPerFloor: 1000, routeStepMm: 800 },
} satisfies Record<string, HouseSize>;

const ROOM = 4000;

/** Anonymní deterministický dům jen pro měření rychlosti. Není to vzor instalace. */
export function largeHouse(size: HouseSize): Project {
  const ids = createSeededIdGenerator(92);
  const ctx: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'Měření výkonu' }, ids);
  const run = (cmd: Command) => (p = execute(p, cmd, ctx).state);
  const w = size.cols * ROOM;
  const h = size.rows * ROOM;
  for (let f = 0; f < size.floors; f++) {
    run(addFloor({ name: `${f + 1}.NP`, elevationMm: f * 3000, clearHeightMm: 2600 }));
    const floorId = p.floorOrder.at(-1)!;
    const wall = (points: [number, number][], closed: boolean) =>
      run(
        addWalls({
          floorId,
          points: points.map(([x, y]) => ({ x, y })),
          closed,
          thicknessMm: closed ? 300 : 125,
        }),
      );
    wall(
      [
        [0, 0],
        [w, 0],
        [w, h],
        [0, h],
      ],
      true,
    );
    for (let c = 1; c < size.cols; c++)
      wall(
        [
          [c * ROOM, 0],
          [c * ROOM, h],
        ],
        false,
      );
    for (let r = 1; r < size.rows; r++)
      wall(
        [
          [0, r * ROOM],
          [w, r * ROOM],
        ],
        false,
      );

    const place = (code: string, x: number, y: number, heightMm: number, ceiling: boolean) => {
      const id = ids.next();
      run(
        placeDevice({
          id,
          floorId,
          catalogCode: code,
          placement: { kind: 'free', x, y, rotationDeg: 0 },
          mounting: ceiling ? 'ceiling' : 'wall',
          heightMm,
        }),
      );
      return id;
    };
    const panelId = ids.next();
    run(
      createPanel({
        id: panelId,
        deviceId: place('GEN-RZV', 600, 600, 1500, false),
        label: `R${f + 1}`,
      }),
    );
    const lineId = ids.next();
    run(addBusLine({ id: lineId, area: 1, line: f + 1, panelId }));
    let breaker: Id | null = null;
    let previous: Id | null = null;
    let members = 0;
    for (let i = 0; i < size.devicesPerFloor; i++) {
      const room = i % (size.cols * size.rows);
      const x = (room % size.cols) * ROOM + 500 + ((i * 197) % 3000);
      const y = Math.floor(room / size.cols) * ROOM + 500 + ((i * 131) % 3000);
      // každý desátý prvek je tlačítko na sběrnici, linie jich unese nejvýš 60
      if (i % 10 === 9 && members < 60) {
        const id = place('GEN-KNX-TL2', x, y, 1100, false);
        run(setBusMember({ lineId, member: { kind: 'device', deviceId: id }, index: ++members }));
        continue;
      }
      const light = i % 10 >= 6;
      const id = place(light ? 'GEN-SV-STROP' : 'GEN-ZAS-1', x, y, light ? 2600 : 300, light);
      if (i % 10 === 0 || i % 10 === 6 || !breaker || !previous) {
        breaker = ids.next();
        run(addPanelDevice({ id: breaker, panelId, kind: 'breaker', label: `F${f + 1}.${i + 1}` }));
        run(
          connectDevice({
            deviceId: id,
            to: { kind: 'panelDevice', panelDeviceId: breaker, channel: 1 },
          }),
        );
      } else run(connectDevice({ deviceId: id, to: { kind: 'device', deviceId: previous } }));
      previous = id;
    }
    const steps = (max: number) =>
      Array.from({ length: Math.floor((max - 400) / size.routeStepMm) + 1 }, (_, i) =>
        Math.min(200 + i * size.routeStepMm, max - 200),
      );
    for (const y of steps(h))
      run(
        addRoutePath({
          floorId,
          laying: 'ceilingConduit',
          zMm: 2600,
          points: steps(w).map((x) => ({ x, y })),
        }),
      );
    for (const x of steps(w))
      run(
        addRoutePath({
          floorId,
          laying: 'ceilingConduit',
          zMm: 2600,
          points: steps(h).map((y) => ({ x, y })),
        }),
      );
  }
  return p;
}

const byCode = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
export const itemOf = (code: string) => byCode.get(code) ?? null;
