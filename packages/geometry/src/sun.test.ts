import { createProject, createSeededIdGenerator, execute, setSitePlace } from '@ed/core';
import { describe, expect, it } from 'vitest';
import {
  absoluteTime,
  projectSun,
  shadowLengthMm,
  sunDirection,
  sunPosition,
  utcOffsetMin,
} from './sun';

const CZ = 'Europe/Prague';
describe('poloha Slunce', () => {
  // Nezávislá reference: NREL SPA v knihovně pvlib 0.16.2 (spa_python, 1013,25 hPa, 10 °C).
  it.each([
    ['2027-06-21', '12:00', 50, 14.5, 60.6741, 149.0532],
    ['2026-12-21', '10:00', 50, 14.5, 11.9662, 152.0422],
    ['2027-03-28', '18:00', 49.2, 16.6, 11.951, 260.8056],
  ])('%s %s souhlasí s referencí na 0,03°', (date, time, lat, lon, elevation, azimuth) => {
    const { utcMs, note } = absoluteTime({ date, time }, CZ)!;
    const s = sunPosition(utcMs, lat, lon);
    expect(note).toBeNull();
    expect(Math.abs(s.elevationDeg - elevation)).toBeLessThan(0.03);
    expect(Math.abs(s.azimuthDeg - azimuth)).toBeLessThan(0.03);
  });

  it('při výšce 45° má tyč 2 m stín 2 m a v noci stín není', () => {
    expect(shadowLengthMm(2000, 45)).toBeCloseTo(2000, 6);
    expect(shadowLengthMm(2000, -1)).toBeNull();
    const [x, up, z] = sunDirection({ azimuthDeg: 180, elevationDeg: 45 }, 0);
    // jižní slunce nad výkresem se severem nahoře míří dolů po výkresu
    expect([x, up, z].map((v) => Math.round(v * 1000) / 1000)).toEqual([0, 0.707, 0.707]);
  });

  it('otočení severu otočí směr o stejný úhel', () => {
    const at = (top: number) => {
      const [x, , z] = sunDirection({ azimuthDeg: 200, elevationDeg: 30 }, top);
      return (Math.atan2(x, -z) * 180) / Math.PI;
    };
    expect((at(0) - at(35) + 360) % 360).toBeCloseTo(35, 6);
  });

  it('letní čas: hodina, která chybí, a hodina, která je dvakrát', () => {
    expect(absoluteTime({ date: '2027-03-28', time: '02:30' }, CZ)!.note).toBe('gap');
    const twice = absoluteTime({ date: '2026-10-25', time: '02:30' }, CZ)!;
    expect(twice.note).toBe('twice');
    expect(new Date(twice.utcMs).toISOString()).toBe('2026-10-25T00:30:00.000Z');
    expect(utcOffsetMin(Date.parse('2027-01-01T12:00Z'), CZ)).toBe(60);
    expect(utcOffsetMin(Date.parse('2027-07-01T12:00Z'), CZ)).toBe(120);
  });

  it('bez polohy jde o označenou ukázku a v noci přímé světlo není', () => {
    const ids = createSeededIdGenerator(1);
    let p = createProject({ name: 'x' }, ids);
    const noon = Date.parse('2027-06-21T10:00Z');
    expect(projectSun(p, noon).setup.sample).toEqual(['place', 'timeZone', 'north']);
    expect(projectSun(p, Date.parse('2027-06-21T23:00Z')).up).toBe(false);
    p = execute(
      p,
      setSitePlace({ latitude: 49.2, longitude: 16.6, timeZone: CZ, topAzimuthDeg: 90 }),
      { ids, actor: 'user' },
    ).state;
    expect(projectSun(p, noon).setup).toMatchObject({ latitude: 49.2, sample: [] });
    expect(() => execute(p, setSitePlace({ timeZone: 'Praha' }), { ids, actor: 'user' })).toThrow(
      'Časové pásmo',
    );
  });
});
