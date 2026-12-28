import {
  type CommandContext,
  type Id,
  type Project,
  AutomationGuardError,
  CommandError,
  History,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { describe, expect, it } from 'vitest';
import {
  addOpening,
  addRoom,
  addWalls,
  detectFloorRooms,
  joinWalls,
  moveWall,
  moveWallNode,
  removeOpening,
  removeRoom,
  removeWall,
  setFloorPlacement,
  setPlanEntityFlags,
  setUnderlay,
  splitWall,
  updateOpening,
  updateRoom,
  updateUnderlay,
  updateWall,
} from './commands';
import { floorWalls } from './plan';
import { occupiedOnWall } from './opening';
import { resolveFloorRooms, roomCandidates } from './resolve';
import { interiorPoint } from './interior';

function setup() {
  const ids = createSeededIdGenerator(11);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p = createProject({ name: 'T' }, ids);
  p = execute(p, addFloor({ name: '1.NP', clearHeightMm: 2750 }), user).state;
  const floorId = p.floorOrder[0]!;
  const run = (cmd: Parameters<typeof execute>[1], ctx = user) => (p = execute(p, cmd, ctx).state);
  return {
    get p(): Project {
      return p;
    },
    floorId,
    user,
    auto,
    run,
  };
}

const rect = (floorId: Id, w = 4000, h = 3000, t = 200) =>
  addWalls({
    floorId,
    points: [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ],
    closed: true,
    thicknessMm: t,
    type: 'exterior',
  });

describe('stěny', () => {
  it('uzavřená lomená čára vytvoří 4 stěny a 4 sdílené uzly', () => {
    const s = setup();
    s.run(rect(s.floorId));
    expect(Object.keys(s.p.walls)).toHaveLength(4);
    expect(Object.keys(s.p.wallNodes)).toHaveLength(4);
    const w = Object.values(s.p.walls)[0]!;
    expect(w).toMatchObject({
      origin: 'manual',
      heightMm: 2750,
      type: 'exterior',
      thicknessMm: 200,
    });
  });

  it('posun uzlu pohne oběma napojenými stěnami', () => {
    const s = setup();
    s.run(rect(s.floorId));
    const corner = Object.values(s.p.wallNodes).find((n) => n.x === 4000 && n.y === 0)!;
    s.run(moveWallNode({ id: corner.id, x: 5000, y: 0 }));
    const axes = floorWalls(s.p, s.floorId).filter(
      (w) => w.startNode === corner.id || w.endNode === corner.id,
    );
    expect(axes).toHaveLength(2);
    axes.forEach((w) => expect([w.a.x, w.b.x]).toContain(5000));
  });

  it('posun rohu na jiný roh uzly sloučí (stěny se spojí, žádný dvojitý uzel)', () => {
    const s = setup();
    // otevřená lomená čára ⊓ a samostatná svislá stěna vpravo vedle
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 0, y: 3000 },
          { x: 0, y: 0 },
          { x: 4000, y: 0 },
        ],
        closed: false,
        thicknessMm: 200,
      }),
    );
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 4100, y: 100 },
          { x: 4100, y: 3000 },
        ],
        closed: false,
        thicknessMm: 200,
      }),
    );
    const end = Object.values(s.p.wallNodes).find((n) => n.x === 4000 && n.y === 0)!;
    const top = Object.values(s.p.wallNodes).find((n) => n.x === 4100 && n.y === 100)!;
    s.run(moveWallNode({ id: end.id, x: 4100, y: 100 }));
    expect(s.p.wallNodes[end.id]).toBeUndefined();
    expect(Object.keys(s.p.wallNodes)).toHaveLength(4);
    expect(
      Object.values(s.p.walls).filter((w) => w.startNode === top.id || w.endNode === top.id),
    ).toHaveLength(2);
  });

  it('náhled tažení (join: false) uzly neslučuje; posun stěny ke konci jiné stěny je napojí', () => {
    const s = setup();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 0, y: 0 },
          { x: 4000, y: 0 },
        ],
        closed: false,
        thicknessMm: 200,
      }),
    );
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 4000, y: 100 },
          { x: 4000, y: 3000 },
        ],
        closed: false,
        thicknessMm: 200,
      }),
    );
    const end = Object.values(s.p.wallNodes).find((n) => n.x === 4000 && n.y === 0)!;
    const preview = execute(
      s.p,
      moveWallNode({ id: end.id, x: 4000, y: 100, join: false }),
      s.user,
    );
    expect(Object.keys(preview.state.wallNodes)).toHaveLength(4);
    // vodorovnou stěnu posunout o 100 mm dolů: její konec dojede na začátek svislé
    const top = Object.values(s.p.walls).find(
      (w) => w.startNode === end.id || w.endNode === end.id,
    )!;
    const a = s.p.wallNodes[top.startNode]!;
    const b = s.p.wallNodes[top.endNode]!;
    // kladný posun = doleva od směru a→b; směr a→b je +x, doleva je −y v souřadnicích editoru
    const sign = b.x > a.x ? -1 : 1;
    s.run(moveWall({ id: top.id, offsetMm: sign * -100 }));
    expect(Object.keys(s.p.wallNodes)).toHaveLength(3);
  });

  it('posun rohu na stěnu ji rozdělí (T-styk); roh na sousední roh vlastní stěny ji zruší', () => {
    const s = setup();
    s.run(rect(s.floorId));
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 2000, y: 1000 },
          { x: 2000, y: 2000 },
        ],
        closed: false,
        thicknessMm: 100,
      }),
    );
    const free = Object.values(s.p.wallNodes).find((n) => n.x === 2000 && n.y === 2000)!;
    s.run(moveWallNode({ id: free.id, x: 2000, y: 3000 }));
    expect(Object.keys(s.p.walls)).toHaveLength(6); // dolní stěna rozdělena
    expect(s.p.wallNodes[free.id]).toBeUndefined();
    // roh obdélníku na sousední roh: stěna mezi nimi zmizí (nulová délka), uzel se sloučí
    const c = Object.values(s.p.wallNodes).find((n) => n.x === 4000 && n.y === 0)!;
    s.run(moveWallNode({ id: c.id, x: 0, y: 0 }));
    expect(s.p.wallNodes[c.id]).toBeUndefined();
    expect(Object.values(s.p.walls).some((w) => w.startNode === w.endNode)).toBe(false);
  });

  it('bod na stěně vytvoří T-styk a rozdělí stěnu; otvor zůstane na správné části', () => {
    const s = setup();
    s.run(rect(s.floorId, 6000, 3000));
    const bottom = Object.values(s.p.walls).find(
      (w) => s.p.wallNodes[w.startNode]!.y === 0 && s.p.wallNodes[w.endNode]!.y === 0,
    )!;
    s.run(addOpening({ wallId: bottom.id, kind: 'window', offsetMm: 4500, widthMm: 1000 }));
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { wallId: bottom.id, t: 1 / 3 },
          { x: 2000, y: 3000 },
        ],
        thicknessMm: 125,
      }),
    );
    expect(Object.keys(s.p.walls)).toHaveLength(6);
    const opening = Object.values(s.p.openings)[0]!;
    expect(opening.wallId).not.toBe(bottom.id);
    expect(opening.offsetMm).toBeCloseTo(2500);
    const { detected } = resolveFloorRooms(s.p, s.floorId);
    expect(detected).toHaveLength(2);
  });

  it('průvodce nenabídne tutéž místnost podruhé', () => {
    const s = setup();
    s.run(rect(s.floorId));
    const candidates = roomCandidates(s.p, s.floorId);
    expect(candidates).toHaveLength(1);
    s.run(addRoom({ floorId: s.floorId, boundary: { kind: 'auto', seed: candidates[0]!.seed } }));
    expect(roomCandidates(s.p, s.floorId)).toEqual([]);
  });

  it('stejně velké nalezené místnosti jdou shora a zleva bez ohledu na pořadí stěn', () => {
    const s = setup();
    s.run(rect(s.floorId, 6000, 6000));
    for (const points of [
      [
        { x: 3000, y: 0 },
        { x: 3000, y: 6000 },
      ],
      [
        { x: 0, y: 3000 },
        { x: 6000, y: 3000 },
      ],
    ])
      s.run(addWalls({ floorId: s.floorId, points, thicknessMm: 125 }));
    const reverse = <T>(x: Record<string, T>) => Object.fromEntries(Object.entries(x).reverse());
    const other = { ...s.p, walls: reverse(s.p.walls), wallNodes: reverse(s.p.wallNodes) };
    for (const p of [s.p, other])
      expect(
        roomCandidates(p as typeof s.p, s.floorId).map(
          ({ seed }) =>
            (seed.y > 3000 ? 'dole ' : 'nahoře ') + (seed.x > 3000 ? 'vpravo' : 'vlevo'),
        ),
      ).toEqual(['nahoře vlevo', 'nahoře vpravo', 'dole vlevo', 'dole vpravo']);
  });

  it('existující uzel, krajní parametry a chyby lomené čáry', () => {
    const s = setup();
    s.run(rect(s.floorId));
    const w = Object.values(s.p.walls)[0]!;
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [{ nodeId: w.startNode }, { wallId: w.id, t: 1 }],
        thicknessMm: 100,
      }),
    );
    expect(Object.keys(s.p.walls)).toHaveLength(4); // duplicitní stěna mezi stejnými uzly se nepřidá
  });

  it('validace vstupů', () => {
    const s = setup();
    expect(() =>
      s.run(addWalls({ floorId: s.floorId, points: [{ x: 0, y: 0 }], thicknessMm: 100 })),
    ).toThrow(CommandError);
    expect(() =>
      s.run(
        addWalls({
          floorId: s.floorId,
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
          ],
          thicknessMm: 0,
        }),
      ),
    ).toThrow(/kladná/);
    expect(() =>
      s.run(
        addWalls({
          floorId: 'X' as Id,
          points: [
            { x: 0, y: 0 },
            { x: 1000, y: 0 },
          ],
          thicknessMm: 100,
        }),
      ),
    ).toThrow(/neexistuje/);
    expect(() =>
      s.run(
        addWalls({
          floorId: s.floorId,
          points: [
            { x: 0, y: 0 },
            { x: 1000, y: 0 },
          ],
          thicknessMm: 440,
          layers: [{ material: 'a', thicknessMm: 300 }],
        }),
      ),
    ).toThrow(/vrstev/);
    expect(() =>
      s.run(
        addWalls({
          floorId: s.floorId,
          points: [{ nodeId: 'X' as Id }, { x: 1, y: 1 }],
          thicknessMm: 100,
        }),
      ),
    ).toThrow();
  });

  it('úprava stěny přepne auto stěnu na manual', () => {
    const s = setup();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 0, y: 0 },
          { x: 5000, y: 0 },
        ],
        thicknessMm: 440,
        type: 'exterior',
      }),
      s.auto,
    );
    const w = Object.values(s.p.walls)[0]!;
    expect(w.origin).toBe('auto');
    s.run(
      updateWall({
        id: w.id,
        layers: [
          { material: 'zdivo', thicknessMm: 300 },
          { material: 'zateplení', thicknessMm: 140 },
        ],
        heightMm: 3000,
        type: 'loadBearing',
      }),
    );
    expect(s.p.walls[w.id]).toMatchObject({
      origin: 'manual',
      heightMm: 3000,
      type: 'loadBearing',
    });
    expect(() => s.run(updateWall({ id: w.id, thicknessMm: 0 }))).toThrow(CommandError);
    expect(() => s.run(updateWall({ id: w.id, thicknessMm: 300 }))).toThrow(/vrstev/);
    expect(() => s.run(updateWall({ id: 'X' as Id }))).toThrow(/neexistuje/);
  });

  it('odebrání stěny smaže její otvory a osiřelé uzly', () => {
    const s = setup();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 0, y: 0 },
          { x: 5000, y: 0 },
          { x: 5000, y: 3000 },
        ],
        thicknessMm: 200,
      }),
    );
    const first = Object.values(s.p.walls).find((w) => s.p.wallNodes[w.startNode]!.x === 0)!;
    s.run(addOpening({ wallId: first.id, kind: 'door', offsetMm: 1000 }));
    s.run(removeWall({ id: first.id }));
    expect(Object.keys(s.p.openings)).toHaveLength(0);
    expect(Object.keys(s.p.wallNodes)).toHaveLength(2);
  });

  it('rozdělení a spojení stěny vrátí jednu stěnu s otvory na stejném místě', () => {
    const s = setup();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 0, y: 0 },
          { x: 6000, y: 0 },
        ],
        thicknessMm: 200,
      }),
    );
    const w = Object.values(s.p.walls)[0]!;
    s.run(addOpening({ wallId: w.id, kind: 'window', offsetMm: 1000, widthMm: 800 }));
    s.run(addOpening({ wallId: w.id, kind: 'window', offsetMm: 5000, widthMm: 800 }));
    s.run(splitWall({ id: w.id, t: 0.5 }));
    expect(Object.keys(s.p.walls)).toHaveLength(2);
    const mid = Object.values(s.p.wallNodes).find((n) => n.x === 3000)!;
    s.run(joinWalls({ nodeId: mid.id }));
    expect(Object.keys(s.p.walls)).toHaveLength(1);
    expect(
      Object.values(s.p.openings)
        .map((o) => o.offsetMm)
        .sort((a, b) => a - b),
    ).toEqual([1000, 5000]);
    expect(() => s.run(splitWall({ id: w.id, t: 1 }))).toThrow(/uvnitř/);
  });

  it('spojení stěn v opačném směru přepočte otvory', () => {
    const s = setup();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 3000, y: 0 },
          { x: 0, y: 0 },
        ],
        thicknessMm: 200,
      }),
    );
    const a = Object.values(s.p.walls)[0]!;
    s.run(addOpening({ wallId: a.id, kind: 'window', offsetMm: 500, widthMm: 400 })); // x = 2500
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [{ x: 6000, y: 0 }, { nodeId: a.startNode }],
        thicknessMm: 200,
      }),
    );
    const b = Object.values(s.p.walls).find((w) => w.id !== a.id)!;
    s.run(addOpening({ wallId: b.id, kind: 'window', offsetMm: 1000, widthMm: 400 })); // x = 5000
    s.run(joinWalls({ nodeId: a.startNode }));
    const [wall] = Object.values(s.p.walls);
    const start = s.p.wallNodes[wall!.startNode]!;
    const xs = Object.values(s.p.openings).map((o) =>
      Math.abs(start.x - o.offsetMm * Math.sign(3000 - start.x || 1)),
    );
    expect(xs.sort((p, q) => p - q)).toEqual([2500, 5000]);
  });

  it('spojení odmítne nevhodné stěny', () => {
    const s = setup();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 0, y: 0 },
          { x: 3000, y: 0 },
          { x: 3000, y: 3000 },
        ],
        thicknessMm: 200,
      }),
    );
    const corner = Object.values(s.p.wallNodes).find((n) => n.x === 3000 && n.y === 0)!;
    expect(() => s.run(joinWalls({ nodeId: corner.id }))).toThrow(/přímce/);
    const end = Object.values(s.p.wallNodes).find((n) => n.x === 0)!;
    expect(() => s.run(joinWalls({ nodeId: end.id }))).toThrow(/dvě stěny/);
    const w = Object.values(s.p.walls)[0]!;
    s.run(updateWall({ id: w.id, thicknessMm: 100 }));
    expect(() => s.run(joinWalls({ nodeId: corner.id }))).toThrow(/tloušťku/);
  });
});

describe('otvory', () => {
  it('výchozí rozměry, úprava, odebrání a kontrola délky', () => {
    const s = setup();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 0, y: 0 },
          { x: 3000, y: 0 },
        ],
        thicknessMm: 200,
      }),
    );
    const w = Object.values(s.p.walls)[0]!;
    s.run(addOpening({ wallId: w.id, kind: 'door', offsetMm: 1000, code: 'd.02' }), s.auto);
    const o = Object.values(s.p.openings)[0]!;
    expect(o).toMatchObject({
      widthMm: 900,
      heightMm: 2020,
      sillMm: 0,
      swing: { hinge: 'start', side: 'left' },
      origin: 'auto',
    });
    s.run(updateOpening({ id: o.id, offsetMm: 1500, blindCode: 'r.02' }));
    expect(s.p.openings[o.id]).toMatchObject({
      offsetMm: 1500,
      blindCode: 'r.02',
      origin: 'manual',
    });
    expect(() => s.run(updateOpening({ id: o.id, offsetMm: 2900 }))).toThrow(/přesahuje/);
    expect(() => s.run(addOpening({ wallId: w.id, kind: 'window', offsetMm: 100 }))).toThrow(
      /přesahuje/,
    );
    expect(() =>
      s.run(addOpening({ wallId: w.id, kind: 'window', offsetMm: 1000, widthMm: 0 })),
    ).toThrow(/kladná/);
    s.run(addOpening({ wallId: w.id, kind: 'gate', offsetMm: 2500, widthMm: 1000 }));
    s.run(removeOpening({ id: o.id }));
    expect(Object.keys(s.p.openings)).toHaveLength(1);
    expect(() => s.run(removeOpening({ id: o.id }))).toThrow(/neexistuje/);
    expect(() => s.run(updateOpening({ id: o.id }))).toThrow(/neexistuje/);
  });

  it('otvory se nesmí překrývat; dotyk krajů je dovolený', () => {
    const s = setup();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 0, y: 0 },
          { x: 5000, y: 0 },
        ],
        thicknessMm: 200,
      }),
    );
    const w = Object.values(s.p.walls)[0]!;
    s.run(addOpening({ wallId: w.id, kind: 'door', offsetMm: 1000 })); // 550–1450
    const first = Object.values(s.p.openings)[0]!;
    expect(() => s.run(addOpening({ wallId: w.id, kind: 'door', offsetMm: 1800 }))).toThrow(
      /překrývá/,
    );
    s.run(addOpening({ wallId: w.id, kind: 'door', offsetMm: 1900 })); // 1450–2350, dotyk
    const second = Object.values(s.p.openings).find((o) => o.id !== first.id)!;
    expect(() => s.run(updateOpening({ id: first.id, widthMm: 1000 }))).toThrow(/překrývá/);
    expect(() => s.run(updateOpening({ id: second.id, offsetMm: 1500 }))).toThrow(/překrývá/);
    expect(s.p.openings[second.id]!.offsetMm).toBe(1900);
  });

  it('přesun otvoru na jinou stěnu stejného podlaží', () => {
    const s = setup();
    s.run(rect(s.floorId, 5000, 3000));
    const walls = Object.values(s.p.walls);
    const [w1, w2] = walls;
    s.run(addOpening({ wallId: w1!.id, kind: 'window', offsetMm: 1000 }));
    const o = Object.values(s.p.openings)[0]!;
    s.run(updateOpening({ id: o.id, wallId: w2!.id, offsetMm: 1500 }));
    expect(s.p.openings[o.id]).toMatchObject({ wallId: w2!.id, offsetMm: 1500, origin: 'manual' });

    // na stěnu jiného podlaží ani mimo její délku ho přesunout nejde
    s.run(addFloor({ name: '2.NP', clearHeightMm: 2600 }));
    const f2 = s.p.floorOrder[1]!;
    s.run(
      addWalls({
        floorId: f2,
        points: [
          { x: 0, y: 0 },
          { x: 5000, y: 0 },
        ],
        thicknessMm: 200,
      }),
    );
    const other = Object.values(s.p.walls).find((w) => w.floorId === f2)!;
    expect(() => s.run(updateOpening({ id: o.id, wallId: other.id }))).toThrow(/podlaží/);
    expect(() => s.run(updateOpening({ id: o.id, wallId: w1!.id, offsetMm: 4900 }))).toThrow(
      /přesahuje/,
    );
    expect(() => s.run(updateOpening({ id: o.id, wallId: 'neni' as Id }))).toThrow(/neexistuje/);
  });

  it('nové druhy: francouzské dveře, HST a PSK mají výchozí rozměry; změna druhu upraví křídlo', () => {
    const s = setup();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 0, y: 0 },
          { x: 8000, y: 0 },
        ],
        thicknessMm: 300,
      }),
    );
    const w = Object.values(s.p.walls)[0]!;
    s.run(addOpening({ wallId: w.id, kind: 'frenchDoor', offsetMm: 1000 }));
    s.run(addOpening({ wallId: w.id, kind: 'liftSlide', offsetMm: 4000 }));
    s.run(addOpening({ wallId: w.id, kind: 'tiltSlide', offsetMm: 7000 }));
    const [fd, hst, psk] = Object.values(s.p.openings);
    expect(fd).toMatchObject({ widthMm: 1600, swing: { hinge: 'start', side: 'left' } });
    // u HST a PSK určuje swing.side stranu stěny, kde je posuvná rovina
    expect(hst).toMatchObject({ widthMm: 3000, swing: { side: 'left' } });
    expect(psk).toMatchObject({ widthMm: 1800, swing: { side: 'left' } });

    // okno stranu křídla nemá; dveře dostanou výchozí, otočená zůstane zachovaná
    s.run(updateOpening({ id: fd!.id, kind: 'window', widthMm: 1200 }));
    expect(s.p.openings[fd!.id]!.swing).toBeNull();
    s.run(updateOpening({ id: hst!.id, swing: { hinge: 'start', side: 'right' } }));
    s.run(updateOpening({ id: hst!.id, kind: 'door', widthMm: 900 }));
    expect(s.p.openings[hst!.id]!.swing).toEqual({ hinge: 'start', side: 'right' });
    s.run(
      updateOpening({ id: hst!.id, kind: 'frenchDoor', swing: { hinge: 'end', side: 'right' } }),
    );
    expect(s.p.openings[hst!.id]!.swing).toEqual({ hinge: 'end', side: 'right' });
  });

  it('HST a PSK: dělení na dílce, úprava, kontrola a reset při změně druhu', () => {
    const s = setup();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 0, y: 0 },
          { x: 8000, y: 0 },
        ],
        thicknessMm: 300,
      }),
    );
    const w = Object.values(s.p.walls)[0]!;
    s.run(addOpening({ wallId: w.id, kind: 'liftSlide', offsetMm: 3000, widthMm: 4400 }));
    s.run(addOpening({ wallId: w.id, kind: 'window', offsetMm: 6500 }));
    const [hst, win] = Object.values(s.p.openings);
    expect(hst!.panels).toEqual([
      { share: 0.5, slide: 'end' },
      { share: 0.5, slide: null },
    ]);
    expect(win!.panels).toBeNull();

    const third = [
      { share: 1 / 3, slide: 'start' as const },
      { share: 2 / 3, slide: null },
    ];
    s.run(updateOpening({ id: hst!.id, panels: third }));
    expect(s.p.openings[hst!.id]!.panels).toEqual(third);
    expect(() =>
      s.run(updateOpening({ id: hst!.id, panels: [{ share: 0.5, slide: null }] })),
    ).toThrow(/celou šířku/);
    expect(() => s.run(updateOpening({ id: win!.id, panels: third }))).toThrow(/jen HST a PSK/);

    // PSK si dělení ponechá, okno ho ztratí, nové HST dostane výchozí
    s.run(updateOpening({ id: hst!.id, kind: 'tiltSlide' }));
    expect(s.p.openings[hst!.id]!.panels).toEqual(third);
    s.run(updateOpening({ id: hst!.id, kind: 'window', widthMm: 1200 }));
    expect(s.p.openings[hst!.id]!.panels).toBeNull();
    s.run(updateOpening({ id: win!.id, kind: 'liftSlide' }));
    expect(s.p.openings[win!.id]!.panels).toHaveLength(2);
    expect(s.p.openings[win!.id]).toMatchObject({
      sillMm: 0,
      heightMm: 2400,
      offsetMm: 6500,
      widthMm: 1200,
    });
    s.run(updateOpening({ id: win!.id, sillMm: 25, heightMm: 2450 }));
    expect(s.p.openings[win!.id]).toMatchObject({ sillMm: 25, heightMm: 2450 });
  });

  it('dveře do pouzdra: pouzdro zabírá stěnu vedle otvoru a nesmí přesahovat ani se překrývat', () => {
    const s = setup();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 0, y: 0 },
          { x: 4000, y: 0 },
        ],
        thicknessMm: 150,
      }),
    );
    const w = Object.values(s.p.walls)[0]!;
    // pouzdro je na straně `hinge` (výchozí start): otvor 1600–2400, pouzdro 800–1600
    s.run(addOpening({ wallId: w.id, kind: 'pocketDoor', offsetMm: 2000 }));
    const pd = Object.values(s.p.openings)[0]!;
    expect(pd).toMatchObject({ widthMm: 800, swing: { hinge: 'start', side: 'left' } });
    expect(occupiedOnWall(s.p, w.id)).toEqual([{ startMm: 800, endMm: 2400 }]);

    // do pouzdra nejde vložit jiný otvor; za ním ano
    expect(() =>
      s.run(addOpening({ wallId: w.id, kind: 'window', offsetMm: 1000, widthMm: 400 })),
    ).toThrow(/překrývá/);
    s.run(addOpening({ wallId: w.id, kind: 'window', offsetMm: 600, widthMm: 400 })); // 400–800

    // pouzdro nesmí vyjet za konec stěny
    expect(() => s.run(updateOpening({ id: pd.id, offsetMm: 3700 }))).toThrow(/přesahuje/);
    // otočení pouzdra na druhou stranu: 2400–3200
    s.run(updateOpening({ id: pd.id, swing: { hinge: 'end', side: 'left' } }));
    expect(occupiedOnWall(s.p, w.id, Object.values(s.p.openings)[1]!.id)).toEqual([
      { startMm: 1600, endMm: 3200 },
    ]);
    expect(() => s.run(updateOpening({ id: pd.id, offsetMm: 3300 }))).toThrow(/přesahuje/);

    // změna druhu na otočné dveře pouzdro zruší a stranu ponechá
    s.run(updateOpening({ id: pd.id, kind: 'door' }));
    expect(occupiedOnWall(s.p, w.id)[1]).toEqual({ startMm: 1600, endMm: 2400 });
  });
});

describe('místnosti', () => {
  it('automatická detekce založí místnosti a plochu spočítá ze stěn', () => {
    const s = setup();
    s.run(rect(s.floorId, 6000, 3000, 300));
    const bottom = Object.values(s.p.walls).find(
      (w) => s.p.wallNodes[w.startNode]!.y === 0 && s.p.wallNodes[w.endNode]!.y === 0,
    )!;
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { wallId: bottom.id, t: 1 / 3 },
          { x: 2000, y: 3000 },
        ],
        thicknessMm: 125,
      }),
    );
    s.run(detectFloorRooms({ floorId: s.floorId }), s.auto);
    const { rooms } = resolveFloorRooms(s.p, s.floorId);
    expect(rooms).toHaveLength(2);
    expect(rooms.map((r) => r.areaM2!).sort((a, b) => a - b)).toEqual([
      expect.closeTo((1787.5 * 2700) / 1e6, 6),
      expect.closeTo((3787.5 * 2700) / 1e6, 6),
    ]);
    // opakované spuštění nic nemění
    const before = JSON.stringify(s.p.rooms);
    s.run(detectFloorRooms({ floorId: s.floorId }), s.auto);
    expect(JSON.stringify(s.p.rooms)).toBe(before);
  });

  it('opakovaná detekce nepřepíše ruční ani zamčené místnosti a smaže zaniklé automatické', () => {
    const s = setup();
    s.run(rect(s.floorId, 6000, 3000, 300));
    const bottom = Object.values(s.p.walls).find(
      (w) => s.p.wallNodes[w.startNode]!.y === 0 && s.p.wallNodes[w.endNode]!.y === 0,
    )!;
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { wallId: bottom.id, t: 1 / 3 },
          { x: 2000, y: 3000 },
        ],
        thicknessMm: 125,
      }),
    );
    s.run(detectFloorRooms({ floorId: s.floorId }), s.auto);
    const [r1, r2] = Object.values(s.p.rooms);
    s.run(updateRoom({ id: r1!.id, name: 'Zádveří', number: '101', type: 'hall' }));
    s.run(setPlanEntityFlags({ collection: 'rooms', id: r2!.id, locked: true }));
    const snapshot = JSON.stringify([s.p.rooms[r1!.id], s.p.rooms[r2!.id]]);
    // příčku smažeme → obě oblasti zaniknou, vznikne jedna velká
    const partition = Object.values(s.p.walls).find((w) => w.thicknessMm === 125)!;
    s.run(removeWall({ id: partition.id }));
    s.run(detectFloorRooms({ floorId: s.floorId }), s.auto);
    expect(JSON.stringify([s.p.rooms[r1!.id], s.p.rooms[r2!.id]])).toBe(snapshot);
    // automatika nesmí ručně upravenou místnost změnit
    expect(() => s.run(updateRoom({ id: r1!.id, name: 'x' }), s.auto)).toThrow(
      AutomationGuardError,
    );
  });

  it('ruční místnost jako polygon, úprava a odebrání', () => {
    const s = setup();
    const polygon = [
      { x: 0, y: 0 },
      { x: 2000, y: 0 },
      { x: 2000, y: 1000 },
    ];
    s.run(
      addRoom({
        floorId: s.floorId,
        boundary: { kind: 'manual', polygon },
        name: 'Terasa',
        type: 'outdoor',
      }),
    );
    const r = Object.values(s.p.rooms)[0]!;
    expect(resolveFloorRooms(s.p, s.floorId).rooms[0]!.areaM2).toBe(1);
    s.run(updateRoom({ id: r.id, areaTableM2: 1.02 }));
    expect(s.p.rooms[r.id]!.areaTableM2).toBe(1.02);
    s.run(detectFloorRooms({ floorId: s.floorId }), s.auto);
    expect(Object.keys(s.p.rooms)).toHaveLength(1);
    s.run(removeRoom({ id: r.id }));
    expect(() => s.run(removeRoom({ id: r.id }))).toThrow(/neexistuje/);
    expect(() => s.run(updateRoom({ id: r.id }))).toThrow(/neexistuje/);
    expect(() =>
      s.run(
        addRoom({ floorId: s.floorId, boundary: { kind: 'manual', polygon: polygon.slice(0, 2) } }),
      ),
    ).toThrow(/tři body/);
  });

  it('automatická místnost bez oblasti nemá polygon', () => {
    const s = setup();
    s.run(addRoom({ floorId: s.floorId, boundary: { kind: 'auto', seed: { x: 1, y: 1 } } }));
    expect(resolveFloorRooms(s.p, s.floorId).rooms[0]).toMatchObject({
      polygon: null,
      areaM2: null,
    });
  });

  it('interiorPoint najde bod uvnitř tvaru L', () => {
    const L = [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 500 },
      { x: 500, y: 500 },
      { x: 500, y: 4000 },
      { x: 0, y: 4000 },
    ];
    const p = interiorPoint(L)!;
    expect(p.x < 500 || p.y < 500).toBe(true);
    expect(interiorPoint(L.slice(0, 2))).toBeNull();
  });
});

describe('podklad, umístění a zámky', () => {
  it('nastavení a úprava podkladu, umístění podlaží', () => {
    const s = setup();
    expect(() => s.run(updateUnderlay({ floorId: s.floorId, opacity: 0.3 }))).toThrow(
      /nemá podklad/,
    );
    s.run(
      setUnderlay({
        floorId: s.floorId,
        underlay: {
          assetId: 'a.png',
          kind: 'image',
          page: 1,
          crop: null,
          mmPerUnit: null,
          rotationDeg: 0,
          offsetMm: { x: 0, y: 0 },
          opacity: 0.5,
          locked: false,
          visible: true,
        },
      }),
    );
    s.run(updateUnderlay({ floorId: s.floorId, mmPerUnit: 12.5, locked: true }));
    expect(s.p.floors[s.floorId]!.underlay).toMatchObject({ mmPerUnit: 12.5, locked: true });
    s.run(setFloorPlacement({ floorId: s.floorId, offsetMm: { x: 10, y: 20 }, rotationDeg: 90 }));
    expect(s.p.floors[s.floorId]!.placement.rotationDeg).toBe(90);
    s.run(setUnderlay({ floorId: s.floorId, underlay: null }));
    expect(s.p.floors[s.floorId]!.underlay).toBeNull();
    expect(() => s.run(setUnderlay({ floorId: 'X' as Id, underlay: null }))).toThrow(/neexistuje/);
  });

  it('zámek mění jen uživatel', () => {
    const s = setup();
    s.run(rect(s.floorId));
    const w = Object.values(s.p.walls)[0]!;
    expect(() =>
      s.run(setPlanEntityFlags({ collection: 'walls', id: w.id, locked: true }), s.auto),
    ).toThrow(/jen uživatel/);
    expect(() => s.run(setPlanEntityFlags({ collection: 'walls', id: 'X' as Id }))).toThrow(
      /neexistuje/,
    );
    s.run(setPlanEntityFlags({ collection: 'walls', id: w.id, locked: true, origin: 'auto' }));
    expect(s.p.walls[w.id]).toMatchObject({ locked: true, origin: 'auto' });
    expect(() => s.run(updateWall({ id: w.id, heightMm: 1 }), s.auto)).toThrow(
      AutomationGuardError,
    );
  });

  it('smazání podlaží smaže jeho půdorys; undo ho vrátí', async () => {
    const { removeFloor } = await import('@ed/core');
    const s = setup();
    s.run(rect(s.floorId));
    const w = Object.values(s.p.walls)[0]!;
    s.run(addOpening({ wallId: w.id, kind: 'window', offsetMm: 1000 }));
    s.run(detectFloorRooms({ floorId: s.floorId }), s.auto);
    const h = new History(s.p);
    h.execute(removeFloor({ id: s.floorId }), s.user);
    expect(
      [h.state.walls, h.state.wallNodes, h.state.openings, h.state.rooms].map(
        (c) => Object.keys(c).length,
      ),
    ).toEqual([0, 0, 0, 0]);
    h.undo();
    expect(h.state).toEqual(s.p);
  });
});

describe('automatické spojení stěn (roh, T-styk, křížení)', () => {
  const line = (floorId: Id, a: [number, number], b: [number, number], autoJoin?: number) =>
    addWalls({
      floorId,
      points: [
        { x: a[0], y: a[1] },
        { x: b[0], y: b[1] },
      ],
      closed: false,
      thicknessMm: 200,
      ...(autoJoin ? { autoJoin: { tolMm: autoJoin } } : {}),
    });
  const node = (p: Project, x: number, y: number) =>
    Object.values(p.wallNodes).find((n) => Math.abs(n.x - x) < 0.5 && Math.abs(n.y - y) < 0.5);
  const degree = (p: Project, id: Id) =>
    Object.values(p.walls).filter((w) => w.startNode === id || w.endNode === id).length;

  it('roh (L): konce vedle sebe i přes sebe → průsečík os a jeden uzel', () => {
    const s = setup();
    s.run(line(s.floorId, [0, 0], [3900, 0]));
    s.run(line(s.floorId, [4000, 100], [4000, 3000]));
    const end = node(s.p, 3900, 0)!;
    s.run(moveWallNode({ id: end.id, x: 3950, y: 0, joinTolMm: 200 }));
    const corner = node(s.p, 4000, 0)!;
    expect(corner).toBeDefined();
    expect(degree(s.p, corner.id)).toBe(2);
    expect(Object.keys(s.p.wallNodes)).toHaveLength(3);
    // přes sebe: konec přejede o 120 mm
    const t = setup();
    t.run(line(t.floorId, [0, 0], [4120, 0]));
    t.run(line(t.floorId, [4000, -80], [4000, 3000]));
    const e2 = node(t.p, 4120, 0)!;
    t.run(moveWallNode({ id: e2.id, x: 4110, y: 0, joinTolMm: 200 }));
    expect(degree(t.p, node(t.p, 4000, 0)!.id)).toBe(2);
    expect(Object.keys(t.p.wallNodes)).toHaveLength(3);
  });

  it('T-styk: konec nedojede i přejede bok stěny → zarovná se na osu a stěna se rozdělí', () => {
    for (const endY of [-150, 130]) {
      const s = setup();
      s.run(line(s.floorId, [0, 0], [4000, 0]));
      s.run(line(s.floorId, [2000, 2000], [2000, endY + 10]));
      const e = node(s.p, 2000, endY + 10)!;
      s.run(moveWallNode({ id: e.id, x: 2000, y: endY, joinTolMm: 200 }));
      expect(Object.keys(s.p.walls)).toHaveLength(3);
      expect(degree(s.p, node(s.p, 2000, 0)!.id)).toBe(3);
    }
  });

  it('křížení (X): stěna přetažená přes jinou se v průsečíku rozdělí a propojí', () => {
    const s = setup();
    s.run(line(s.floorId, [0, 0], [4000, 0]));
    s.run(line(s.floorId, [2000, 1000], [2000, 900]));
    const e = node(s.p, 2000, 900)!;
    s.run(moveWallNode({ id: e.id, x: 2000, y: -1000, joinTolMm: 200 }));
    expect(Object.keys(s.p.walls)).toHaveLength(4);
    expect(degree(s.p, node(s.p, 2000, 0)!.id)).toBe(4);
  });

  it('rovnoběžné stěny ani zamčená stěna se nespojí; výchozí tolerance = jen přesná shoda', () => {
    const s = setup();
    s.run(line(s.floorId, [0, 0], [3000, 0]));
    s.run(line(s.floorId, [0, 150], [2900, 150]));
    const e = node(s.p, 2900, 150)!;
    s.run(moveWallNode({ id: e.id, x: 3000, y: 150, joinTolMm: 200 }));
    expect(Object.keys(s.p.wallNodes)).toHaveLength(4);
    const t = setup();
    t.run(line(t.floorId, [0, 0], [4000, 0]));
    const locked = Object.values(t.p.walls)[0]!;
    t.run(setPlanEntityFlags({ collection: 'walls', id: locked.id, locked: true }));
    t.run(line(t.floorId, [2000, 2000], [2000, 100]));
    const e2 = node(t.p, 2000, 100)!;
    t.run(moveWallNode({ id: e2.id, x: 2000, y: 60, joinTolMm: 200 }));
    expect(Object.keys(t.p.walls)).toHaveLength(2);
    const u = setup();
    u.run(line(u.floorId, [0, 0], [3900, 0]));
    u.run(line(u.floorId, [4000, 100], [4000, 3000]));
    u.run(moveWallNode({ id: node(u.p, 3900, 0)!.id, x: 3950, y: 0 }));
    expect(Object.keys(u.p.wallNodes)).toHaveLength(4);
  });

  it('kreslení: konec nové stěny u rohu jiné stěny dopočítá roh (autoJoin)', () => {
    const s = setup();
    s.run(line(s.floorId, [4000, 100], [4000, 3000]));
    s.run(line(s.floorId, [0, 0], [3920, 0], 200));
    expect(degree(s.p, node(s.p, 4000, 0)!.id)).toBe(2);
    expect(Object.keys(s.p.wallNodes)).toHaveLength(3);
  });
});
