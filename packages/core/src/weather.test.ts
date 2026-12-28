import { expect, it } from 'vitest';
import { dayWeather, distanceKm, monthWeather, nearestStations, weatherStations } from './weather';

const table = (header: string, values: unknown[][]) => ({ data: { data: { header, values } } });
const H = 'STATION,ELEMENT,DT,VAL,FLAG,QUALITY';
const at = (el: string, dt: string, val: number | string, quality = 0) => [
  's',
  el,
  dt,
  val,
  '',
  quality,
];

it('pracovní dobu počítá v místním čase a vadné hodnoty vynechá', () => {
  const winter = table(H, [
    at('T', '2026-12-28T04:50:00Z', -20), // 5:50 místního času
    at('T', '2026-12-28T05:00:00Z', -2.04),
    at('T', '2026-12-28T12:10:00Z', 6),
    at('T', '2026-12-28T12:20:00Z', 90, 2),
    at('T', '2026-12-28T17:00:00Z', 30), // 18:00
    at('SRA10M', '2026-12-28T05:00:00Z', 0.4),
    at('SRA10M', '2026-12-28T12:10:00Z', 0.8),
    at('SSV10M', '2026-12-28T05:00:00Z', '', 4),
    at('SSV10M', '2026-12-28T12:10:00Z', 540),
    at('Fmax', '2026-12-28T12:10:00Z', 6.3),
  ]);
  expect(dayWeather(winter, '2026-12-28')).toEqual({
    hours: { from: 6, to: 14 },
    minC: -2,
    maxC: 6,
    rainMm: 1.2,
    sunH: 0.2,
    gustMs: 6.3,
  });
  const summer = table(H, [at('T', '2026-07-01T04:00:00Z', 15)]);
  expect(dayWeather(summer, '2026-07-01')?.minC).toBe(15);
  expect(dayWeather(summer, '2026-07-02')).toBeNull();
});

it('neúplné srážky netvrdí, stanice bez srážkoměru dá null', () => {
  const t = (n: number) => at('T', `2026-12-28T1${n}:00:00Z`, 1);
  const gap = table(H, [t(0), t(1), t(2), at('SRA10M', '2026-12-28T10:00:00Z', 0)]);
  expect(dayWeather(gap, '2026-12-28')).toMatchObject({ rainMm: null, sunH: null, gustMs: null });
});

it('starší den z denních hodnot a nečitelný soubor', () => {
  const daily = table('STATION,ELEMENT,VTYPE,DT,VAL,FLAG,QUALITY', [
    ['s', 'TMA', '20:00', '2026-11-01T20:00:00Z', 7.3, '', 0],
    ['s', 'TMI', '20:00', '2026-11-01T20:00:00Z', 1.9, '', 0],
    ['s', 'SRA', '06:00', '2026-11-01T06:00:00Z', 0, 'T', 0],
  ]);
  expect(monthWeather(daily, '2026-11-01')).toMatchObject({
    hours: null,
    minC: 1.9,
    maxC: 7.3,
    rainMm: 0,
    gustMs: null,
  });
  expect(monthWeather(daily, '2026-11-02')).toBeNull();
  expect(() => dayWeather({}, '2026-11-01')).toThrow('formát');
});

it('nabídne jen stanice s teplotou a změří vzdálenost', () => {
  const list = weatherStations(
    table('WSI,GH_ID,FULL_NAME,GEOGR1,GEOGR2,ELEVATION,BEGIN_DATE', [
      ['b', '', 'Praha', 14.42, 50.09, 200, ''],
      ['a', '', 'Brno', 16.61, 49.2, 200, ''],
      ['c', '', 'Jen déšť', 16, 49, 200, ''],
    ]),
    table('OBS_TYPE,WSI,EG_EL_ABBREVIATION', [
      ['10M', 'a', 'T'],
      ['10M', 'b', 'T'],
      ['10M', 'c', 'SRA10M'],
    ]),
  );
  expect(list.map((s) => s.name)).toEqual(['Brno', 'Praha']);
  expect(distanceKm(list[0]!, list[1]!)).toBeCloseTo(186, -1);
  expect(nearestStations(list, { lat: 50, lon: 14.5 })[0]?.name).toBe('Praha');
});
