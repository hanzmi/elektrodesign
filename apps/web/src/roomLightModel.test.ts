import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { type Command, type Id, createProject, createSeededIdGenerator, execute } from '@ed/core';
import {
  type PhotometryData,
  LIGHT_DEFAULTS,
  lightGaps,
  removePhotometry,
  savePhotometry,
} from '@ed/electrical';
import {
  addRoom,
  placeDevice,
  removeDevice,
  resolveFloorRooms,
  saveEquipment,
  updateDevice,
  updateRoom,
} from '@ed/geometry';
import { addFloor } from '@ed/core';
import { loadEdc, saveEdc } from '@ed/io';
import { expect, it } from 'vitest';
import {
  captureScene,
  lightQuality,
  lightingResult,
  roomLighting,
  roomReflections,
  sceneSettings,
  yearlyKwh,
} from './roomLighting';

const byCode = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const itemOf = (code: string) => byCode.get(code) ?? null;
const curve: PhotometryData = {
  name: 'Vzorek',
  manufacturer: '',
  format: 'ies',
  fileName: 'a.ies',
  lumens: 1500,
  watts: 15,
  cAngles: [0],
  gammaAngles: [0, 30, 31, 180],
  candelas: [[1184, 1184, 0, 0]],
  luminous: null,
};

function setup() {
  const ids = createSeededIdGenerator(7);
  const s = { p: createProject({ name: 'Světlo' }, ids) };
  const run = (c: Command) => (s.p = execute(s.p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: '1.NP' }));
  const floorId = s.p.floorOrder[0]!;
  const polygon = [
    { x: 0, y: 0 },
    { x: 4000, y: 0 },
    { x: 4000, y: 3000 },
    { x: 0, y: 3000 },
  ];
  run(
    addRoom({
      floorId,
      number: '1',
      name: 'Pokoj',
      type: 'room',
      boundary: { kind: 'manual', polygon },
    }),
  );
  const roomId = Object.keys(s.p.rooms)[0] as Id;
  const lamp = ids.next();
  run(
    placeDevice({
      id: lamp,
      floorId,
      catalogCode: 'GEN-SV-STROP',
      placement: { kind: 'free', x: 2000, y: 1500, rotationDeg: 0 },
      mounting: 'ceiling',
      heightMm: null,
    }),
  );
  run(updateDevice({ id: lamp, light: { watts: 10, lumens: 1000, beamDeg: 120 } }));
  const poly = () => resolveFloorRooms(s.p, floorId).rooms[0]!.polygon!;
  const scene = () => roomLighting(s.p, roomId, poly(), 800, itemOf);
  const average = (reflections: boolean) => {
    const x = scene();
    return lightingResult(x, {}, {}, reflections ? roomReflections(x, poly()) : undefined).avg;
  };
  return { s, run, ids, floorId, roomId, lamp, poly, scene, average };
}

it('odrazy zvednou průměr a řídí je odrazivost místnosti', () => {
  const { run, roomId, average } = setup();
  const direct = average(false);
  const normal = average(true);
  expect(normal).toBeGreaterThan(direct * 1.1);
  run(updateRoom({ id: roomId, lighting: { ceilingPct: 0, wallsPct: 0, floorPct: 0 } }));
  expect(average(true)).toBeCloseTo(direct, 6);
  expect(() => run(updateRoom({ id: roomId, lighting: { wallsPct: 120 } }))).toThrow('0 až 100');
});

it('nepřímé světlo a kryt', () => {
  const { s, run, lamp, average } = setup();
  const light = s.p.devices[lamp]!.light!;
  const open = average(false);
  run(updateDevice({ id: lamp, light: { ...light, diffuserPct: 50 } }));
  expect(average(false)).toBeCloseTo(open / 2, 6);
  run(updateDevice({ id: lamp, heightMm: 2300, light: { ...light, up: true } }));
  expect(average(false)).toBe(0);
  expect(average(true)).toBeGreaterThan(10);
  expect(() => run(updateDevice({ id: lamp, light: { ...light, diffuserPct: 0 } }))).toThrow();
});

it('vybavení stíní až se zadanou výškou', () => {
  const { s, run, floorId, roomId, scene, poly, lamp } = setup();
  const box = { floorId, kind: 'cabinet' as const, x: 2600, y: 1000, widthMm: 300, heightMm: 1000 };
  run(saveEquipment(box));
  const behind = { x: 3100, y: 1500 };
  const lit = scene().lights[0]!.lux(behind);
  expect(lit).toBeGreaterThan(10);
  const gaps = () => lightGaps(s.p, roomId, poly(), [s.p.devices[lamp]!], scene().room3d);
  expect(gaps().map((g) => g.code)).toEqual(['furnitureHeight', 'noWindow']);
  const id = Object.keys(s.p.equipment)[0] as Id;
  run(saveEquipment({ ...box, id, elevationMm: 2200 }));
  expect(scene().lights[0]!.lux(behind)).toBe(0);
  expect(gaps().map((g) => g.code)).toEqual(['noWindow']);
  expect(() => run(saveEquipment({ ...box, id, elevationMm: -1 }))).toThrow();
});

it('křivka svítivosti: přiřazení, výpočet, .edc a mazání', () => {
  const { s, run, ids, lamp, scene } = setup();
  const id = ids.next();
  run(savePhotometry({ id, data: curve, deviceIds: [lamp] }));
  expect(s.p.devices[lamp]!.light).toMatchObject({ photometryId: id, lumens: 1500, watts: 15 });
  const light = scene().lights[0]!;
  const h = (light.z - 800) / 1000;
  expect(light.lux({ x: 2000, y: 1500 })).toBeCloseTo((1184 * 1.5) / h ** 2, 6);
  // mimo kužel 30° nesvítí
  expect(light.lux({ x: 3900, y: 1500 })).toBe(0);
  expect(loadEdc(saveEdc(s.p)).project).toEqual(s.p);
  expect(() => run(removePhotometry({ id }))).toThrow('používá svítidlo');
  const rest = { ...s.p.devices[lamp]!.light! };
  delete rest.photometryId;
  run(updateDevice({ id: lamp, light: rest }));
  run(removePhotometry({ id }));
  expect(s.p.photometries).toEqual({});
  expect(() => run(savePhotometry({ data: { ...curve, candelas: [[1, 2]] } }))).toThrow('nesedí');
  expect(() => run(updateDevice({ id: lamp, light: { ...rest, photometryId: id } }))).toThrow(
    'neexistuje',
  );
  expect(Object.values(LIGHT_DEFAULTS).every((v) => v > 0 && v <= 100)).toBe(true);
});

it('scéna: uložení, vyhodnocení, spotřeba, .edc a smazané světlo', () => {
  const { s, run, ids, roomId, lamp, scene } = setup();
  const id = ids.next();
  const lightScenes = [
    { id, name: 'Večer', hoursPerYear: 500, levels: captureScene(scene(), { [lamp]: 40 }, {}) },
  ];
  run(updateRoom({ id: roomId, lightScenes }));
  const x = scene();
  const { levels } = sceneSettings(x, s.p.rooms[roomId]!.lightScenes![0]!);
  const r = lightingResult(x, levels, {});
  expect(r.watts).toBeCloseTo(4);
  expect(r.avg).toBeCloseTo(lightingResult(x, {}, {}).avg * 0.4, 6);
  expect(
    yearlyKwh([
      { watts: r.watts, hours: 500 },
      { watts: 9, hours: null },
    ]),
  ).toEqual({
    kwh: 2,
    unknown: 1,
  });
  expect(loadEdc(saveEdc(s.p)).project).toEqual(s.p);
  const bad = (change: object) => () =>
    run(updateRoom({ id: roomId, lightScenes: [{ ...lightScenes[0]!, ...change }] }));
  expect(bad({ hoursPerYear: 9000 })).toThrow('8784');
  expect(bad({ levels: { [lamp]: { levelPct: 130 } } })).toThrow('0 až 100');
  expect(bad({ levels: { [roomId]: { levelPct: 10 } } })).toThrow('neexistuje');
  run(removeDevice({ id: lamp }));
  expect(s.p.rooms[roomId]!.lightScenes![0]!.levels).toEqual({});
});

it('U₀ bez okraje je vyšší a UGR čeká na svítící plochu', () => {
  const { s, run, lamp, scene, poly } = setup();
  const quality = (borderMm: number) => {
    const x = scene();
    const r = lightingResult(x, {}, {}, roomReflections(x, poly()));
    return lightQuality(s.p, x, poly(), r, { borderMm, eyeMm: 1200 });
  };
  expect(quality(500).u0!).toBeGreaterThan(quality(0).u0!);
  expect(quality(0).glare).toEqual({ max: null, at: null, missing: 1 });
  const luminous = { lengthMm: 600, widthMm: 600 };
  const wide = { ...curve, gammaAngles: [0, 90], candelas: [[318, 100]], luminous };
  run(savePhotometry({ data: wide, deviceIds: [lamp] }));
  expect(quality(0).glare.missing).toBe(0);
  expect(quality(0).glare.max).toBeGreaterThan(0);
});
