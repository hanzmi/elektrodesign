import { expect, test } from 'vitest';
import { channelDrive, kelvinTint, mixForKelvin } from './light-color';
import { lightModel } from './light-room';

const luminance = ([r, g, b]: number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
test('barva světla nemění osvětlenost a teplá je červenější než studená', () => {
  for (const k of [1800, 2700, 4000, 6500]) expect(luminance(kelvinTint(k))).toBeCloseTo(1, 9);
  for (const v of kelvinTint(4000)) expect(v).toBeCloseTo(1, 9);
  const [warm, cool] = [kelvinTint(2700), kelvinTint(6500)];
  expect(warm[0]).toBeGreaterThan(1);
  expect(warm[2]).toBeLessThan(0.7);
  expect(cool[2]).toBeGreaterThan(1.2);
});
test('krajní stavy CCT, mez kanálu a společná mez výkonu', () => {
  const w = [8, 6] as const;
  expect(channelDrive({}, w, [1, 0])).toEqual({ levels: [1, 0], watts: 8, limited: false });
  expect(channelDrive({}, w, [0, 1])).toEqual({ levels: [0, 1], watts: 6, limited: false });
  expect(channelDrive({}, w, [0.5, 0.5]).watts).toBe(7);
  // oba naplno 14 W/m, zdroj dovolí 7: barva zůstane, tok klesne na polovinu
  const both = channelDrive({ limitW: 7 }, w, [1, 1]);
  expect(both).toEqual({ levels: [0.5, 0.5], watts: 7, limited: true });
  // samotný kanál se pod společnou mez vejde
  expect(channelDrive({ limitW: 8 }, w, [1, 0]).limited).toBe(false);
  expect(channelDrive({ channelLimitW: [4, 6] }, w, [1, 1])).toEqual({
    ...{ levels: [0.5, 1], watts: 10, limited: true },
  });
  expect(mixForKelvin(2700, 2700, 6500)).toEqual([100, 0]);
  expect(mixForKelvin(9000, 2700, 6500)).toEqual([0, 100]);
});
test('100 cd kolmo ze dvou metrů dá 25 lx a zavěšená skříňka nestíní pod sebou jako plná', () => {
  const poly = [
    { x: 0, y: 0 },
    { x: 4000, y: 0 },
    { x: 4000, y: 4000 },
    { x: 0, y: 4000 },
  ];
  const room = {
    ...{ poly, heightMm: 2800, boxes: [], windows: [] },
    reflectance: { ceiling: 0, walls: 0, floor: 0, furniture: 0 },
  };
  const a = { x: 2000, y: 2000 };
  // křivka v cd na 1000 lm: 100 cd při 1000 lm
  const curve = { cAngles: [0], gammaAngles: [0, 90], candelas: [[100, 100]] };
  const s = { a, b: a, z: 2000, flux: 1000, beam: 120, curve };
  const floor = (x: number) => ({ x, y: 2000, z: 0, n: [0, 0, 1] as const });
  const model = lightModel(room);
  expect(model.direct(s, [floor(2000)])[0]).toBeCloseTo(25, 9);
  expect(model.total([s], [floor(2000)])[0]![0]).toBeCloseTo(25, 9);
  const shelf = { x: 2500, y: 1500, w: 300, d: 1000, h: 1500, base: 1400 };
  const hung = lightModel({ ...room, boxes: [shelf] });
  const solid = lightModel({ ...room, boxes: [{ ...shelf, base: 0 }] });
  expect(hung.direct(s, [floor(3700)])[0]).toBe(0);
  expect(hung.direct(s, [floor(2520)])[0]).toBeGreaterThan(0);
  expect(solid.direct(s, [floor(2900)])[0]).toBe(0);
  expect(hung.direct(s, [floor(2450)])[0]).toBeGreaterThan(0);
});
