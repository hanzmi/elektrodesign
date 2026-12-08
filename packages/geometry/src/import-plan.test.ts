import {
  type CommandContext,
  type Id,
  CommandError,
  History,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { describe, expect, it } from 'vitest';
import { type ImportPlanPayload, addWalls, importPlan, saveImportProfile } from './commands';

function setup() {
  const ids = createSeededIdGenerator(5);
  const user: CommandContext = { ids, actor: 'user' };
  let p = createProject({ name: 'T' }, ids);
  p = execute(p, addFloor({ name: '1.NP', clearHeightMm: 2750 }), user).state;
  return { p, floorId: p.floorOrder[0]!, user };
}

const payload = (floorId: Id): ImportPlanPayload => ({
  floorId,
  nodes: [
    { x: 0, y: 0 },
    { x: 5000, y: 0 },
    { x: 5000, y: 4000 },
  ],
  walls: [
    {
      start: 0,
      end: 1,
      thicknessMm: 440,
      type: 'exterior',
      confidence: 0.9,
      reason: 'obrys, 440 mm',
    },
    { start: 1, end: 2, thicknessMm: 125, type: 'partition', confidence: 0.6, reason: null },
  ],
  openings: [
    {
      wall: 0,
      kind: 'door',
      offsetMm: 1500,
      widthMm: 900,
      swing: { hinge: 'start', side: 'right' },
      code: 'd.02',
      confidence: 0.9,
      reason: 'kód d.02, oblouk',
    },
    {
      wall: 1,
      kind: 'window',
      offsetMm: 2000,
      widthMm: 1200,
      code: 'o.03',
      blindCode: 'r.03',
      confidence: 0.9,
      reason: null,
    },
  ],
});

describe('import půdorysu příkazem', () => {
  it('vloží uzly, stěny a otvory s origin=auto jako jeden krok zpět', () => {
    const { p, floorId, user } = setup();
    const h = new History(p);
    h.execute(importPlan(payload(floorId)), user);
    const s = h.state;
    expect(Object.values(s.wallNodes)).toHaveLength(3);
    const walls = Object.values(s.walls);
    expect(walls).toHaveLength(2);
    expect(walls.every((w) => w.origin === 'auto' && w.floorId === floorId)).toBe(true);
    expect(walls[0]).toMatchObject({
      thicknessMm: 440,
      type: 'exterior',
      heightMm: 2750,
      confidence: 0.9,
      reason: 'obrys, 440 mm',
    });
    const openings = Object.values(s.openings);
    expect(openings).toHaveLength(2);
    expect(openings[0]).toMatchObject({
      origin: 'auto',
      wallId: walls[0]!.id,
      kind: 'door',
      code: 'd.02',
      swing: { hinge: 'start', side: 'right' },
    });
    expect(openings[1]).toMatchObject({
      wallId: walls[1]!.id,
      blindCode: 'r.03',
      heightMm: expect.any(Number),
    });
    h.undo();
    expect(h.state).toEqual(p);
  });

  it('do podlaží s půdorysem import nejde', () => {
    const s = setup();
    const { floorId, user } = s;
    const p = execute(
      s.p,
      addWalls({
        floorId,
        points: [
          { x: 0, y: 0 },
          { x: 1000, y: 0 },
        ],
        thicknessMm: 100,
      }),
      user,
    ).state;
    expect(() => execute(p, importPlan(payload(floorId)), user)).toThrow(/prázdného podlaží/);
  });

  it('neplatný návrh selže celý a nic nezmění', () => {
    const { p, floorId, user } = setup();
    const bad = payload(floorId);
    bad.openings[1]!.offsetMm = 3900; // okno 1200 přesahuje stěnu 4000
    expect(() => execute(p, importPlan(bad), user)).toThrow(CommandError);
    const bad2 = payload(floorId);
    bad2.walls[1]!.end = 7;
    expect(() => execute(p, importPlan(bad2), user)).toThrow(/neplatný uzel/);
  });

  it('kopie importního profilu v projektu: uloží a nahradí podle id', () => {
    const { p, user } = setup();
    const profile = { id: 'a', name: 'A', styleRules: [], wallThicknessesMm: [125] };
    let s = execute(p, saveImportProfile({ profile }), user).state;
    s = execute(s, saveImportProfile({ profile: { ...profile, name: 'B' } }), user).state;
    expect(s.importProfiles).toEqual([{ ...profile, name: 'B' }]);
  });
});
