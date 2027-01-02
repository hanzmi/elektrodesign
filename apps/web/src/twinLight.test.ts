import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { knxSimulator } from '@ed/electrical';
import {
  addOpening,
  addRoom,
  addWalls,
  blindBox,
  openingViews,
  placeDevice,
  updateDevice,
} from '@ed/geometry';
import type { ModelNode } from '@ed/io';
import { beforeEach, expect, test } from 'vitest';
import { buildKnxHouse } from '../../../fixtures/knx/house';
import { houseLamps, houseScene } from './export/house-model';
import i18n from './i18n';
import {
  bakeRoom,
  blindOpening,
  controlledRoom,
  knxBlinds,
  knxControl,
  litColours,
  roomSceneOf,
} from './twinLight';

const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;
const ids = createSeededIdGenerator(11);
let p: Project;
let floorId: Id;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const place = (catalogCode: string, x: number, y: number, rotationDeg = 0) => {
  const id = ids.next();
  run(
    placeDevice({
      ...{ id, floorId, catalogCode, mounting: 'ceiling', heightMm: null },
      placement: { kind: 'free', x, y, rotationDeg },
    }),
  );
  return id;
};
const room = () => Object.values(p.rooms)[0]!.id;
beforeEach(() => {
  p = createProject({ name: 'S' }, ids);
  run(addFloor({ name: '1', clearHeightMm: 2800 }));
  floorId = p.floorOrder[0]!;
  const points = [
    { x: 0, y: 0 },
    { x: 4000, y: 0 },
    { x: 4000, y: 3000 },
    { x: 0, y: 3000 },
  ];
  run(addWalls({ floorId, points, closed: true, thicknessMm: 200, type: 'exterior' }));
  run(addRoom({ floorId, boundary: { kind: 'auto', seed: { x: 2000, y: 1500 } } }));
});

test('dva pásky 2,5 m: 40 W a 4 000 lm, polovina při 50 %, mez výkonu ubere oběma', () => {
  const strips = [1000, 2000].map((y) => place('GEN-LED24-CCT', 700, y));
  const light = { watts: 8, lumens: 800, beamDeg: 120, warmShare: 0.5, warmK: 2700, coolK: 6500 };
  const led = { lengthM: 2.5, wattsPerM: 8, colorWattsPerM: [4, 4] };
  for (const id of strips) run(updateDevice({ id, light, led }));
  const scene = () => roomSceneOf(p, room(), itemOf)!;
  const full = controlledRoom(scene(), { levels: {}, mix: {} });
  expect([full.watts, full.flux]).toEqual([40, 4000]);
  const half = Object.fromEntries(strips.map((id) => [id, 50]));
  const dim = controlledRoom(scene(), { levels: half, mix: {} });
  expect([dim.watts, dim.flux]).toEqual([20, 2000]);
  expect(dim.avg).toBeCloseTo(full.avg / 2, 9);
  // krajní stavy CCT: svítí jeden kanál, teplý je červenější
  const only = (mix: number[]) =>
    controlledRoom(scene(), { levels: {}, mix: Object.fromEntries(strips.map((id) => [id, mix])) });
  const [warm, cool] = [only([100, 0]), only([0, 100])];
  expect([warm.watts, warm.flux, cool.watts, cool.flux]).toEqual([20, 2000, 20, 2000]);
  const [a, b] = [warm.tints.get(strips[0]!)!, cool.tints.get(strips[0]!)!];
  expect(a[0] / a[2]).toBeGreaterThan(b[0] / b[2]);
  expect(full.assumed).toBe(0);

  const bake = bakeRoom(p, room(), itemOf)!;
  const sum = (m: typeof full) => litColours(bake, m.tints).reduce((s, v) => s + v, 0);
  expect(sum(full)).toBeCloseTo(sum(warm) + sum(cool), 0);
  for (const id of strips) run(updateDevice({ id, light: { ...light, limitW: 4 } }));
  const capped = controlledRoom(scene(), { levels: {}, mix: {} });
  expect([capped.watts, capped.flux, capped.limited.length]).toEqual([20, 2000, 2]);
});

test('každý pásek svítí ze své polohy a otočení asymetrického svítidla otočí obraz', () => {
  const lamp = place('GEN-SV-STROP', 2000, 1500);
  run(updateDevice({ id: lamp, light: { watts: 10, lumens: 1000, beamDeg: 120 } }));
  const id = ids.next();
  p = {
    ...p,
    photometries: {
      [id]: {
        ...{ id, origin: 'manual', locked: false, name: 'Na stěnu', manufacturer: '' },
        ...{ format: 'ies', fileName: 'x.ies', lumens: 1000, watts: 10, luminous: null },
        ...{ cAngles: [0, 90, 180, 270], gammaAngles: [0, 90] },
        candelas: [
          [500, 400],
          [200, 0],
          [50, 0],
          [200, 0],
        ],
      } as never,
    },
  };
  run(
    updateDevice({ id: lamp, light: { watts: 10, lumens: 1000, beamDeg: 120, photometryId: id } }),
  );
  const side = () => {
    const bake = bakeRoom(p, room(), itemOf)!;
    const at = (x: number, y: number) =>
      bake.lux[0]!.values[
        bake.surface.points.reduce((best, q, i, all) => {
          const d = (w: typeof q) =>
            Math.hypot(w.x - x, w.y - y) + (w.n[2] === 1 && w.z < 200 ? 0 : 1e6);
          return d(q) < d(all[best]!) ? i : best;
        }, 0)
      ]!;
    return [at(3000, 1500) - at(1000, 1500), at(2000, 2500) - at(2000, 500)];
  };
  const before = side();
  p = {
    ...p,
    devices: {
      ...p.devices,
      [lamp]: {
        ...p.devices[lamp]!,
        placement: { kind: 'free', x: 2000, y: 1500, rotationDeg: 180 },
      },
    },
  };
  const after = side();
  const axis = Math.abs(before[0]!) > Math.abs(before[1]!) ? 0 : 1;
  expect(Math.abs(before[axis]!)).toBeGreaterThan(20);
  expect(after[axis]! / before[axis]!).toBeCloseTo(-1, 1);
});

test('KNX: jeden kanál řídí všechna svá světla, jiný pokoj a projekt zůstanou', () => {
  const s = buildKnxHouse();
  const before = JSON.stringify(s.p);
  const sim = knxSimulator(s.p, { itemOf });
  const state = sim.start();
  const lights = sim.index.elements.filter((e) => e.kind === 'light');
  const chosen = lights[0]!;
  state.elements[chosen.key] = { ...state.elements[chosen.key]!, on: true, level: 40 };
  const rooms = Object.values(s.p.rooms).flatMap((r) => roomSceneOf(s.p, r.id, itemOf) ?? []);
  const levels = rooms.flatMap((scene) => {
    const c = knxControl(sim, state, scene, { levels: {}, mix: {} });
    return scene.lights.map((l) => [l.d.id, c.levels[scene.groups.get(l.d.id) ?? l.d.id]] as const);
  });
  for (const [id, v] of levels)
    if (chosen.deviceIds.includes(id)) expect(v).toBe(40);
    else if (lights.some((e) => e.deviceIds.includes(id))) expect(v).toBe(0);
  expect(JSON.stringify(s.p)).toBe(before);
});

test('žaluzie patří k oknu na stejné stěně a zakryje jeho horní část', () => {
  const wallId = Object.values(p.walls)[0]!.id;
  run(
    addOpening({
      ...{ wallId, kind: 'window', offsetMm: 2000 },
      ...{ widthMm: 1500, heightMm: 1400, sillMm: 900 },
    }),
  );
  const o = Object.values(p.openings)[0]!;
  const id = ids.next();
  run(
    placeDevice({
      ...{ id, floorId, catalogCode: 'GEN-ZAL-MOTOR', mounting: 'wall', heightMm: 2400 },
      placement: { kind: 'wall', wallId, offsetMm: 2900, side: 'right' },
    }),
  );
  expect(blindOpening(p, id)).toBe(o.id);
  const view = openingViews(p)(o.id)!;
  expect(blindBox(p, view, 0)).toBeNull();
  expect(blindBox(p, view, 50)).toMatchObject({ z0: 1600, z1: 2300 });
  const sim = { index: { elements: [{ kind: 'blind', key: 'b', deviceIds: [id] }] } } as never;
  const state = { elements: { b: { position: 30, moving: null } } } as never;
  expect(knxBlinds(p, sim, state)).toEqual([
    { openingId: o.id, deviceId: id, position: 30, moving: null },
  ]);
});

test('předání modelu: LED pásek 2,5 m nese do souboru celých 2 000 lm po bodech v jeho délce', () => {
  const id = place('GEN-LED24-CCT', 700, 1500);
  run(
    updateDevice({
      id,
      light: { watts: 8, lumens: 800, beamDeg: 120, warmShare: 0.5, warmK: 2700, coolK: 6500 },
      led: { lengthM: 2.5, wattsPerM: 8, colorWattsPerM: [4, 4] },
    }),
  );
  const [lamp] = houseLamps(p, itemOf, 'Svítidlo');
  expect(lamp).toMatchObject({ id, lumens: 2000, beamDeg: 120 });
  expect(Math.hypot(lamp!.b[0] - lamp!.a[0], lamp!.b[1] - lamp!.a[1])).toBeCloseTo(2500, 0);
  const scene = houseScene(p, { lights: true }, { asset: () => null, itemOf, cables: [] }, i18n.t);
  const all = (n: ModelNode): ModelNode[] => [n, ...(n.children ?? []).flatMap(all)];
  const points = scene.data.nodes!.flatMap(all).filter((n) => n.light);
  expect(points.length).toBeGreaterThanOrEqual(9);
  // svítivost kužele 120° je tok děleno jeho prostorovým úhlem
  const solid = 2 * Math.PI * (1 - Math.cos(Math.PI / 3));
  const candela = points.reduce((sum, n) => sum + n.light!.intensity, 0);
  expect(candela * solid).toBeCloseTo(2000, 0);
});
