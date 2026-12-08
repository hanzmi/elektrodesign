import type { Id } from '@ed/core';
import { describe, expect, it } from 'vitest';
import { fitOpeningCenter, placeOpeningOnWalls } from './opening';
import type { WallAxis } from './plan';

const wall = (id: string, a: [number, number], b: [number, number], t = 200): WallAxis => ({
  id: id as Id,
  startNode: `${id}-a` as Id,
  endNode: `${id}-b` as Id,
  a: { x: a[0], y: a[1] },
  b: { x: b[0], y: b[1] },
  thicknessMm: t,
});

// obdélník 5000 × 3000: spodní, pravá, horní, levá stěna
const walls = [
  wall('bottom', [0, 0], [5000, 0]),
  wall('right', [5000, 0], [5000, 3000]),
  wall('top', [5000, 3000], [0, 3000]),
  wall('left', [0, 3000], [0, 0]),
];

describe('umístění otvoru na nejbližší stěnu', () => {
  it('vybere stěnu pod kurzorem a střed zaokrouhlí na 10 mm', () => {
    expect(placeOpeningOnWalls(walls, { x: 5040, y: 1503 }, 900, 150)).toEqual({
      wallId: 'right',
      offsetMm: 1500,
    });
  });

  it('offset se měří od počátečního uzlu stěny (horní stěna vede zprava doleva)', () => {
    expect(placeOpeningOnWalls(walls, { x: 1000, y: 3000 }, 900, 150)).toEqual({
      wallId: 'top',
      offsetMm: 4000,
    });
  });

  it('otvor zůstane celý na stěně', () => {
    expect(placeOpeningOnWalls(walls, { x: 5030, y: 30 }, 900, 150)).toEqual({
      wallId: 'right',
      offsetMm: 450,
    });
    expect(placeOpeningOnWalls(walls, { x: 4900, y: -20 }, 900, 150)).toEqual({
      wallId: 'bottom',
      offsetMm: 4550,
    });
  });

  it('mimo dosah stěn nevrátí nic', () => {
    expect(placeOpeningOnWalls(walls, { x: 2500, y: 1500 }, 900, 150)).toBeNull();
  });

  it('přeskočí stěnu kratší než otvor', () => {
    const short = [wall('short', [0, 0], [600, 0]), wall('long', [0, 400], [3000, 400])];
    expect(placeOpeningOnWalls(short, { x: 300, y: 150 }, 900, 300)).toEqual({
      wallId: 'long',
      offsetMm: 450,
    });
  });

  it('tolerance se počítá od líce stěny, ne od osy', () => {
    const thick = [wall('w', [0, 0], [5000, 0], 500)];
    expect(placeOpeningOnWalls(thick, { x: 2500, y: 340 }, 900, 100)).toEqual({
      wallId: 'w',
      offsetMm: 2500,
    });
    expect(placeOpeningOnWalls(thick, { x: 2500, y: 360 }, 900, 100)).toBeNull();
  });
});

describe('otvory se nepřekrývají', () => {
  const occupied = [
    { startMm: 1000, endMm: 1900 },
    { startMm: 3000, endMm: 4200 },
  ];

  it('volné místo: střed zůstane, kde je', () => {
    expect(fitOpeningCenter(2450, 800, 5000, occupied)).toBe(2450);
  });

  it('přes souseda se střed posune do nejbližší mezery, kam se otvor vejde', () => {
    // 2900 by zasahovalo do 3000–4200 → nejblíž je 2600 (kraje 2200–3000, dotyk je v pořádku)
    expect(fitOpeningCenter(2900, 800, 5000, occupied)).toBe(2600);
    // 4000 je uprostřed souseda → bližší je mezera 4200–5000 (dist 600) než 1900–3000 (dist 1400)
    expect(fitOpeningCenter(4000, 800, 5000, occupied)).toBe(4600);
  });

  it('když se otvor nikam nevejde, vrátí null', () => {
    expect(fitOpeningCenter(2450, 1200, 5000, occupied)).toBeNull();
  });

  it('na stěnu, kde už pro otvor není místo, ho neumístí', () => {
    const occ = (id: Id) => (id === 'right' ? [{ startMm: 0, endMm: 2000 }] : []);
    expect(placeOpeningOnWalls(walls, { x: 5040, y: 1000 }, 900, 150, occ)).toEqual({
      wallId: 'right',
      offsetMm: 2450,
    });
    const full = (id: Id) => (id === 'right' ? [{ startMm: 0, endMm: 2800 }] : []);
    expect(placeOpeningOnWalls(walls, { x: 5040, y: 1500 }, 900, 150, full)).toBeNull();
  });
});
