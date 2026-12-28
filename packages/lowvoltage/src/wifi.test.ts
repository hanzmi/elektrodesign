import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { addOpening, addRoom, addWalls, placeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { WIFI_DEFAULTS, type WifiOptions, freeSpaceLossDb, slabLossDb, wifiCoverage } from './wifi';

const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;

/** Dvě místnosti 4 × 4 m vedle sebe, přepážka v x = 4000. */
function setup(partition = 150) {
  const ids = createSeededIdGenerator(1);
  const ctx: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'WIFI' }, ids);
  const run = (c: Parameters<typeof execute>[1]) => (p = execute(p, c, ctx).state);
  run(addFloor({ name: '1.NP' }));
  const floorId = p.floorOrder[0]!;
  const walls = (points: [number, number][], closed: boolean, thicknessMm: number) =>
    run(addWalls({ floorId, points: points.map(([x, y]) => ({ x, y })), closed, thicknessMm }));
  const corners: [number, number][] = [
    [0, 0],
    [4000, 0],
    [8000, 0],
    [8000, 4000],
    [4000, 4000],
    [0, 4000],
  ];
  walls(corners, true, 300);
  walls([corners[1]!, corners[4]!], false, partition);
  const room = (x: number, name: string) => {
    run(addRoom({ floorId, boundary: { kind: 'auto', seed: { x, y: 2000 } }, number: name, name }));
    return Object.values(p.rooms).find((r) => r.name === name)!.id;
  };
  const left = room(2000, 'A');
  const right = room(6000, 'B');
  const ap = (catalogCode = 'U7-Pro', at: Id = floorId, heightMm: number | null = null) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId: at,
        catalogCode,
        placement: { kind: 'free', x: 2000, y: 2000, rotationDeg: 0 },
        mounting: 'ceiling',
        heightMm,
      }),
    );
    return id;
  };
  const middle = () =>
    Object.values(p.walls).find(
      (w) => p.wallNodes[w.startNode]!.x === 4000 && p.wallNodes[w.endNode]!.x === 4000,
    )!;
  const cover = (o: Partial<WifiOptions> = {}, on: Id = floorId) =>
    wifiCoverage(p, on, itemOf, { ...WIFI_DEFAULTS, ...o });
  const weakest = (id: Id, o?: Partial<WifiOptions>, on?: Id) =>
    cover(o, on).rooms.find((r) => r.roomId === id)!.weakestDbm!;
  return {
    get p() {
      return p;
    },
    set p(next: Project) {
      p = next;
    },
    run,
    floorId,
    left,
    right,
    ap,
    middle,
    cover,
    weakest,
  };
}

describe('útlum', () => {
  it('volný prostor: 1 m na 2,4 GHz asi 40 dB, dvojnásobek vzdálenosti 6 dB', () => {
    expect(freeSpaceLossDb(1, 2.4)).toBeCloseTo(40.05, 1);
    expect(freeSpaceLossDb(10, 5) - freeSpaceLossDb(5, 5)).toBeCloseTo(6.02, 2);
    expect(freeSpaceLossDb(0, 5)).toBe(freeSpaceLossDb(0.5, 5));
  });

  it('deska podle P.2040-4: pohlcení roste lineárně s tloušťkou (27a)', () => {
    // beton 1 GHz: 1636 · 0,0462 / √5,24 = 33,0 dB/m; odrazy se v tlusté desce nemění
    const metre = slabLossDb('concrete', 3000, 1) - slabLossDb('concrete', 2000, 1);
    expect(metre).toBeCloseTo((1636 * 0.0462) / Math.sqrt(5.24), 3);
    // tlustá deska: pohlcení a dvakrát odraz R = ((√ε − 1)/(√ε + 1))²
    const r = ((Math.sqrt(5.24) - 1) / (Math.sqrt(5.24) + 1)) ** 2;
    expect(slabLossDb('concrete', 2000, 1)).toBeCloseTo(66.04 - 20 * Math.log10(1 - r), 1);
    expect(slabLossDb('glass', 0, 5)).toBeGreaterThan(0);
    expect(slabLossDb('brick', 150, 5, 0.9)).toBeGreaterThan(slabLossDb('brick', 150, 5));
    expect(slabLossDb('brick', 150, 6)).toBeGreaterThan(slabLossDb('brick', 150, 2.4));
  });
});

describe('pokrytí podlaží', () => {
  it('výkon omezí limit pásma, vedlejší místnost je slabší o vzdálenost a stěnu', () => {
    const s = setup();
    const id = s.ap();
    const c = s.cover();
    expect(c.aps).toMatchObject([{ deviceId: id, state: 'ok', eirpDbm: 23 }]);
    expect(s.cover({ band: '2.4' }).aps[0]!.eirpDbm).toBe(20);
    expect(c.rooms.every((r) => r.mainApId === id)).toBe(true);
    expect(s.weakest(s.right)).toBeLessThan(s.weakest(s.left) - 5);
    // hodnota nejblíž pod AP: volný prostor bez překážek
    const top = Math.max(...c.grid.values.filter((v) => v !== null));
    const height = (s.p.floors[s.floorId]!.clearHeightMm - 1000) / 1000;
    expect(top).toBeCloseTo(23 - freeSpaceLossDb(height, 5.25), 0);
  });

  it('silnější a jiná přepážka mění jen vedlejší místnost', () => {
    const [thin, thick] = [setup(100), setup(300)];
    thin.ap();
    thick.ap();
    expect(thick.weakest(thick.right)).toBeLessThan(thin.weakest(thin.right) - 3);
    expect(thick.weakest(thick.left)).toBeCloseTo(thin.weakest(thin.left), 0);
    const walls = {
      ...WIFI_DEFAULTS.walls,
      [thin.middle().type]: { material: 'concrete' as const, thicknessMm: null },
    };
    expect(thin.weakest(thin.right, { walls })).toBeLessThan(thin.weakest(thin.right));
    expect(thin.weakest(thin.left, { walls })).toBe(thin.weakest(thin.left));
  });

  it('průchod útlum stěny zruší jen ve svém místě a výšce', () => {
    const s = setup(300);
    s.ap('U7-Pro', undefined, 1500);
    const before = s.cover().grid;
    s.run(
      addOpening({
        wallId: s.middle().id,
        kind: 'passage',
        offsetMm: 2000,
        widthMm: 800,
        heightMm: 2100,
        sillMm: 0,
      }),
    );
    const after = s.cover().grid;
    const gain = after.values.map((v, i) => (v ?? 0) - (before.values[i] ?? 0));
    const at = (x: number, y: number) =>
      gain[
        Math.floor((y - after.y) / after.step) * after.cols + Math.floor((x - after.x) / after.step)
      ]!;
    expect(at(5000, 2000)).toBeGreaterThan(5);
    expect(at(5000, 300)).toBe(0);
    expect(at(1000, 1000)).toBe(0);
  });

  it('druhé podlaží přidá útlum stropu a jeho tloušťku bere z výšek', () => {
    const s = setup();
    const { elevationMm, clearHeightMm } = s.p.floors[s.floorId]!;
    s.run(addFloor({ name: '2.NP' }));
    const upper = s.p.floorOrder[1]!;
    s.ap('U7-Pro', upper);
    const at = (gap: number) => {
      s.p = {
        ...s.p,
        floors: {
          ...s.p.floors,
          [upper]: { ...s.p.floors[upper]!, elevationMm: elevationMm + clearHeightMm + gap },
        },
      };
      return s.cover();
    };
    const [thin, thick, none] = [at(200), at(500), at(0)];
    const weak = (c: typeof thin) => c.rooms.find((r) => r.roomId === s.left)!.weakestDbm!;
    expect(weak(thick)).toBeLessThan(weak(thin) - 5);
    expect([thin.slabMissing, none.slabMissing]).toEqual([false, true]);
    expect(thin.aps[0]).toMatchObject({ state: 'ok', local: null });
  });

  it('chybějící údaje AP se neodhadují', () => {
    const s = setup();
    s.ap('GEN-AP');
    expect(s.cover().aps[0]).toMatchObject({ state: 'noPower', eirpDbm: null });
    expect(s.cover().rooms[0]).toMatchObject({ weakestDbm: null, coveredPct: null });
    expect(s.cover({ fallbackEirpDbm: 20 }).rooms[0]!.coveredPct).toBe(100);
    const six = setup();
    six.ap('U6-Pro');
    // U6 Pro pásmo 6 GHz nemá, náhradní výkon na tom nic nemění
    expect(six.cover({ band: '6', fallbackEirpDbm: 20 }).aps[0]!.state).toBe('noBand');
  });

  it('podlaží bez místností nespadne', () => {
    const ids = createSeededIdGenerator(1);
    let p = createProject({ name: 'X' }, ids);
    p = execute(p, addFloor({ name: '1.NP' }), { ids, actor: 'user' }).state;
    expect(wifiCoverage(p, p.floorOrder[0]!, itemOf)).toMatchObject({
      rooms: [],
      aps: [],
      grid: { cols: 0, rows: 0, values: [] },
    });
  });
});
