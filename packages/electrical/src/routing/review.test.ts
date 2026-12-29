import { describe, it, expect } from 'vitest';
import { type Id, type Project, DEFAULT_AUTO_ROUTE } from '@ed/core';
import type { RoutedCable } from './route';
import { reviewRoute } from './review';

describe('geometrie kabelu a projektové meze', () => {
  const floorId = 'f' as Id;
  const p = {
    floors: { f: { elevationMm: 0 } },
    autoRoute: { ...DEFAULT_AUTO_ROUTE, bendRadiiMm: { UTP: 60 } },
  } as unknown as Project;
  const cable = {
    kind: 'data',
    status: 'route',
    cableType: 'UTP',
    findings: [],
    points: [
      [0, 0, 0],
      [90000, 0, 0],
      [90000, 0, 100],
      [90100, 0, 100],
    ].map(([x, y, zMm]) => ({ x, y, zMm, floorId })),
    lengthMm: 90200,
  } as unknown as RoutedCable;
  it('oba oblouky musí sdílet stejný svislý úsek', () => {
    const r = reviewRoute(p, cable);
    expect(r.horizontalMm).toBe(90100);
    expect(r.verticalMm).toBe(100);
    expect(r.checks.find((c) => c.rule === 'PLAN.BEND')).toMatchObject({
      segment: 1,
      status: 'FAIL',
    });
    expect(r.checks.find((c) => c.rule === 'PLAN.LINK')?.status).toBe('FAIL');
    expect(r.checks.find((c) => c.rule === 'PLAN.CHANNEL')?.status).toBe('UNKNOWN');
  });
  it('neoznačí chybějící údaje jako splnění a respektuje nastavení', () => {
    const r = reviewRoute(
      { ...p, autoRoute: { ...DEFAULT_AUTO_ROUTE, patchLengthM: 11, linkLimitM: 91 } },
      cable,
    );
    expect(r.checks.map((c) => c.status)).toEqual(['REVIEW_REQUIRED', 'UNKNOWN', 'PASS', 'FAIL']);
    expect(
      reviewRoute(p, { ...cable, lengthMm: null, points: [] }).checks.every(
        (c) => c.status === 'UNKNOWN',
      ),
    ).toBe(true);
  });
});
