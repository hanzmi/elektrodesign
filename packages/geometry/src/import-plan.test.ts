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
import {
  type ImportPlanPayload,
  acceptReview,
  addWalls,
  importPlan,
  saveImportProfile,
  updateOpening,
} from './commands';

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
  rooms: [
    {
      seed: { x: 2500, y: 2000 },
      number: '101',
      name: 'Zádveří',
      type: 'hall',
      clearHeightMm: 2750,
      areaTableM2: 12.6,
      confidence: 0.9,
      reason: 'číslo 101 v půdorysu',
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

  it('návrh z importu čeká na kontrolu; místnosti se založí ve stejném kroku', () => {
    const { p, floorId, user } = setup();
    const h = new History(p);
    h.execute(importPlan(payload(floorId)), user);
    const s = h.state;
    for (const e of [...Object.values(s.walls), ...Object.values(s.openings)]) {
      expect(e.review).toBe('pending');
    }
    const rooms = Object.values(s.rooms);
    expect(rooms).toHaveLength(1);
    expect(rooms[0]).toMatchObject({
      origin: 'auto',
      floorId,
      boundary: { kind: 'auto', seed: { x: 2500, y: 2000 } },
      number: '101',
      name: 'Zádveří',
      type: 'hall',
      clearHeightMm: 2750,
      areaTableM2: 12.6,
      confidence: 0.9,
      reason: 'číslo 101 v půdorysu',
      review: 'pending',
    });
    h.undo();
    expect(h.state).toEqual(p);
  });

  it('ručně kreslená stěna kontrolu nepotřebuje', () => {
    const { p, floorId, user } = setup();
    const s = execute(
      p,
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
    expect(Object.values(s.walls)[0]!.review).toBeNull();
  });

  it('přijetí návrhu: jeden krok, nezamyká a původ zůstane auto', () => {
    const { p, floorId, user } = setup();
    const h = new History(execute(p, importPlan(payload(floorId)), user).state);
    const before = h.state;
    const [w0] = Object.keys(before.walls) as Id[];
    const [o0] = Object.keys(before.openings) as Id[];
    h.execute(acceptReview({ ids: [w0!, o0!] }), user);
    expect(h.state.walls[w0!]).toMatchObject({ review: 'accepted', origin: 'auto', locked: false });
    expect(h.state.openings[o0!]!.review).toBe('accepted');
    const others = Object.values(h.state.walls).filter((w) => w.id !== w0);
    expect(others.every((w) => w.review === 'pending')).toBe(true);
    h.undo();
    expect(h.state).toEqual(before);
    // přijmout vše (bez ids) přijme všechny čekající na podlaží
    h.execute(acceptReview({ floorId }), user);
    const all = [
      ...Object.values(h.state.walls),
      ...Object.values(h.state.openings),
      ...Object.values(h.state.rooms),
    ];
    expect(all.every((e) => e.review === 'accepted')).toBe(true);
  });

  it('ruční úprava návrhu ho zároveň přijme a přepne na manual', () => {
    const { p, floorId, user } = setup();
    const s0 = execute(p, importPlan(payload(floorId)), user).state;
    const [o0] = Object.keys(s0.openings) as Id[];
    const s = execute(s0, updateOpening({ id: o0!, widthMm: 800 }), user).state;
    expect(s.openings[o0!]).toMatchObject({ origin: 'manual', review: 'accepted', widthMm: 800 });
  });
});
