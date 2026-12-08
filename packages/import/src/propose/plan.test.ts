import type { Id } from '@ed/core';
import { describe, expect, it } from 'vitest';
import { buildImportPlan, type ImportReason } from './plan';
import type { ImportProposal } from './import';

const proposal: ImportProposal = {
  walls: {
    nodes: [
      { x: 10000, y: 20000 },
      { x: 16000, y: 20000 },
      { x: 16000, y: 23000 },
    ],
    walls: [
      {
        start: 0,
        end: 1,
        thicknessMm: 440,
        measuredThicknessMm: 438.6,
        snapped: true,
        confidence: 0.9,
      },
      {
        start: 1,
        end: 2,
        thicknessMm: 170,
        measuredThicknessMm: 170,
        snapped: false,
        confidence: 0.6,
      },
    ],
    gaps: [],
    rejected: [],
    unclosedCorners: [],
  },
  openings: [
    {
      wall: 0,
      kind: 'door',
      offsetMm: 1000,
      widthMm: 900,
      swing: { hinge: 'end', side: 'left' },
      code: 'd.01',
      blindCode: null,
      confidence: 0.9,
    },
    {
      wall: 0,
      kind: 'window',
      offsetMm: 3000,
      widthMm: 1500,
      swing: null,
      code: 'o.02',
      blindCode: 'r.02',
      confidence: 0.9,
    },
    // přesahuje konec stěny → vynechá se a nahlásí
    {
      wall: 1,
      kind: 'window',
      offsetMm: 2800,
      widthMm: 1000,
      swing: null,
      code: null,
      blindCode: null,
      confidence: 0.3,
    },
  ],
  rooms: [
    {
      seed: { x: 12000, y: 21000 },
      number: '101',
      name: 'Zádveří',
      type: 'hall',
      clearHeightMm: 2750,
      areaM2: 12.58,
      areaTableM2: 12.6,
      confidence: 0.9,
    },
    {
      seed: { x: 15000, y: 22000 },
      number: '',
      name: '',
      type: 'room',
      clearHeightMm: null,
      areaM2: 3.2,
      areaTableM2: null,
      confidence: 0.3,
    },
  ],
  warnings: [],
};

const reason = (r: ImportReason) => JSON.stringify(r);

describe('návrh importu → příkaz plan.import', () => {
  it('posune souřadnice k počátku výřezu, určí druh stěny a doplní důvod', () => {
    const { payload, skipped } = buildImportPlan(proposal, {
      floorId: 'F' as Id,
      originMm: { x: 10000, y: 20000 },
      reason,
    });
    expect(payload.nodes).toEqual([
      { x: 0, y: 0 },
      { x: 6000, y: 0 },
      { x: 6000, y: 3000 },
    ]);
    expect(payload.walls[0]).toMatchObject({ thicknessMm: 440, type: 'exterior', confidence: 0.9 });
    expect(payload.walls[1]).toMatchObject({ thicknessMm: 170, type: 'partition' });
    expect(JSON.parse(payload.walls[0]!.reason!)).toEqual({
      entity: 'wall',
      thicknessMm: 440,
      measuredMm: 438.6,
      snapped: true,
    });
    expect(payload.openings).toHaveLength(2);
    expect(payload.openings[0]).toMatchObject({
      wall: 0,
      kind: 'door',
      offsetMm: 1000,
      widthMm: 900,
      swing: { hinge: 'end', side: 'left' },
      code: 'd.01',
    });
    expect(JSON.parse(payload.openings[1]!.reason!)).toEqual({
      entity: 'opening',
      kind: 'window',
      code: 'o.02',
      arc: false,
    });
    expect(skipped).toEqual([proposal.openings[2]]);
  });

  it('místnosti: semínko posunuté k počátku, údaje z tabulky a důvod', () => {
    const { payload } = buildImportPlan(proposal, {
      floorId: 'F' as Id,
      originMm: { x: 10000, y: 20000 },
      reason,
    });
    expect(payload.rooms).toEqual([
      {
        seed: { x: 2000, y: 1000 },
        number: '101',
        name: 'Zádveří',
        type: 'hall',
        clearHeightMm: 2750,
        areaTableM2: 12.6,
        confidence: 0.9,
        reason: reason({ entity: 'room', number: '101', areaM2: 12.58, tableM2: 12.6 }),
      },
      {
        seed: { x: 5000, y: 2000 },
        number: '',
        name: '',
        type: 'room',
        areaTableM2: null,
        confidence: 0.3,
        reason: reason({ entity: 'room', number: null, areaM2: 3.2, tableM2: null }),
      },
    ]);
  });

  it('druh stěny podle tloušťky: ≥ 300 obvodová, ≥ 250 nosná, jinak příčka', () => {
    const t = (thicknessMm: number) =>
      buildImportPlan(
        {
          ...proposal,
          openings: [],
          walls: { ...proposal.walls, walls: [{ ...proposal.walls.walls[0]!, thicknessMm }] },
        },
        { floorId: 'F' as Id, originMm: { x: 0, y: 0 }, reason },
      ).payload.walls[0]!.type;
    expect([t(440), t(300), t(250), t(200), t(125)]).toEqual([
      'exterior',
      'exterior',
      'loadBearing',
      'partition',
      'partition',
    ]);
  });
});
