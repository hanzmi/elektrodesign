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
  removeFloor,
} from '@ed/core';
import { describe, expect, it } from 'vitest';
import {
  acceptReview,
  addOpening,
  addWalls,
  joinWalls,
  moveWall,
  moveWallNode,
  removeOpening,
  removeWall,
  splitWall,
  updateOpening,
} from './commands';
import {
  createAssembly,
  joinFrame,
  moveAssembly,
  moveDevice,
  placeDevice,
  proposeBlinds,
  removeDevice,
  setDeviceFlags,
  splitAssembly,
  updateAssembly,
} from './device-commands';
import { findFrameJoin, resolveDevice, snapToOpening, snapToWallFace } from './devices';

function setup() {
  const ids = createSeededIdGenerator(21);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p = createProject({ name: 'T' }, ids);
  p = execute(p, addFloor({ name: '1.NP', clearHeightMm: 2750 }), user).state;
  const floorId = p.floorOrder[0]!;
  const run = (cmd: Parameters<typeof execute>[1], ctx = user) => (p = execute(p, cmd, ctx).state);
  // místnost 4 × 3 m, stěny 200 mm; horní stěna (0,0)→(4000,0), vnitřní líc vpravo (y = 100)
  run(
    addWalls({
      floorId,
      points: [
        { x: 0, y: 0 },
        { x: 4000, y: 0 },
        { x: 4000, y: 3000 },
        { x: 0, y: 3000 },
      ],
      closed: true,
      thicknessMm: 200,
      type: 'exterior',
    }),
  );
  const top = () =>
    Object.values(p.walls).find((w) => {
      const a = p.wallNodes[w.startNode]!;
      const b = p.wallNodes[w.endNode]!;
      return a.y === 0 && b.y === 0;
    })!;
  return {
    get p(): Project {
      return p;
    },
    floorId,
    user,
    auto,
    run,
    top,
  };
}

const pose = (p: Project, id: Id) => {
  const r = resolveDevice(p, p.devices[id]!)!;
  return {
    x: Math.round(r.pose.x),
    y: Math.round(r.pose.y),
    rot: Math.round(r.pose.rotationDeg),
    h: r.heightMm,
  };
};

const lastId = (p: Project, coll: 'devices' | 'assemblies' | 'openings') =>
  Object.keys(p[coll]).at(-1) as Id;

function socketOnTop(
  s: ReturnType<typeof setup>,
  offsetMm: number,
  side: 'left' | 'right' = 'right',
) {
  s.run(
    placeDevice({
      floorId: s.floorId,
      catalogCode: 'GEN-ZAS-1',
      placement: { kind: 'wall', wallId: s.top().id, offsetMm, side },
      mounting: 'wall',
      heightMm: 300,
    }),
  );
  return lastId(s.p, 'devices');
}

describe('C3: přichycení ke stěně', () => {
  it('bod v místnosti u horní stěny → vnitřní líc, kolmo do místnosti', () => {
    const s = setup();
    const snap = snapToWallFace(s.p, s.floorId, { x: 1000, y: 250 }, 300)!;
    expect(snap).toMatchObject({ wallId: s.top().id, side: 'right', distanceMm: 150 });
    expect(snap.offsetMm).toBeCloseTo(1000);
    expect(snap.pose).toMatchObject({ x: 1000, y: 100 });
    expect(snap.pose.rotationDeg).toBeCloseTo(90);
    // venku nad stěnou → vnější líc, hledí ven
    const out = snapToWallFace(s.p, s.floorId, { x: 1000, y: -150 }, 300)!;
    expect(out).toMatchObject({ wallId: s.top().id, side: 'left' });
    expect(out.pose.y).toBe(-100);
    expect(out.pose.rotationDeg).toBeCloseTo(-90);
    // daleko od stěn
    expect(snapToWallFace(s.p, s.floorId, { x: 2000, y: 1500 }, 300)).toBeNull();
  });

  it('vložený prvek leží na líci a nese výšku; mimo délku stěny se odmítne', () => {
    const s = setup();
    const id = socketOnTop(s, 1000);
    expect(pose(s.p, id)).toEqual({ x: 1000, y: 100, rot: 90, h: 300 });
    expect(s.p.devices[id]).toMatchObject({
      origin: 'manual',
      review: null,
      catalogCode: 'GEN-ZAS-1',
    });
    expect(() => socketOnTop(s, 4500)).toThrow(CommandError);
  });

  it('C4: stropní prvek volně', () => {
    const s = setup();
    s.run(
      placeDevice({
        floorId: s.floorId,
        catalogCode: 'GEN-SV-STROP',
        placement: { kind: 'free', x: 2000, y: 1500, rotationDeg: 0 },
        mounting: 'ceiling',
        heightMm: null,
      }),
    );
    expect(pose(s.p, lastId(s.p, 'devices'))).toEqual({ x: 2000, y: 1500, rot: 0, h: null });
  });
});

describe('prvek se pohybuje se stěnou', () => {
  it('posun stěny kolmo posune prvek s lícem; prodloužení stěny ho nechá na místě', () => {
    const s = setup();
    const id = socketOnTop(s, 1000);
    const wallId = s.top().id;
    s.run(moveWall({ id: wallId, offsetMm: -500 }));
    expect(pose(s.p, id)).toMatchObject({ x: 1000, y: -400 });
    const start = s.p.walls[wallId]!.startNode;
    s.run(moveWallNode({ id: start, x: -1000, y: -500 }));
    // start se posunul o 1 m doleva: offset od startu se zachová → prvek se posune s ním
    expect(pose(s.p, id).y).toBe(-400);
  });

  it('rozdělení a spojení stěny zachová polohu prvku', () => {
    const s = setup();
    const wallId = s.top().id;
    const a = socketOnTop(s, 1000);
    const b = socketOnTop(s, 3000);
    s.run(splitWall({ id: wallId, t: 0.5 }));
    expect(pose(s.p, a)).toMatchObject({ x: 1000, y: 100, rot: 90 });
    expect(pose(s.p, b)).toMatchObject({ x: 3000, y: 100, rot: 90 });
    expect((s.p.devices[b]!.placement as { wallId: Id }).wallId).not.toBe(wallId);
    const node = Object.values(s.p.wallNodes).find((n) => n.x === 2000 && n.y === 0)!;
    s.run(joinWalls({ nodeId: node.id }));
    expect(pose(s.p, a)).toMatchObject({ x: 1000, y: 100, rot: 90 });
    expect(pose(s.p, b)).toMatchObject({ x: 3000, y: 100, rot: 90 });
  });

  it('smazání stěny nechá prvek volně na stejném místě', () => {
    const s = setup();
    const id = socketOnTop(s, 1000);
    s.run(removeWall({ id: s.top().id }));
    expect(s.p.devices[id]!.placement).toMatchObject({ kind: 'free', x: 1000, y: 100 });
    expect(pose(s.p, id)).toMatchObject({ x: 1000, y: 100, rot: 90 });
  });

  it('smazání podlaží smaže jeho prvky i rámečky', () => {
    const s = setup();
    const a = socketOnTop(s, 1000);
    const b = socketOnTop(s, 1100);
    s.run(createAssembly({ deviceIds: [a, b], orientation: 'horizontal', pitchMm: 71 }));
    s.run(removeFloor({ id: s.floorId }));
    expect(s.p.devices).toEqual({});
    expect(s.p.assemblies).toEqual({});
  });
});

describe('C6: vazba na okno', () => {
  function withWindow() {
    const s = setup();
    s.run(addOpening({ wallId: s.top().id, kind: 'window', offsetMm: 2000, widthMm: 1200 }));
    const openingId = lastId(s.p, 'openings');
    return { s, openingId };
  }

  it('kurzor u okna dá vazbu s posunem od středu; mimo okno nic', () => {
    const { s, openingId } = withWindow();
    const snap = snapToOpening(s.p, s.floorId, { x: 2400, y: 200 }, 300)!;
    expect(snap).toMatchObject({ openingId, side: 'right' });
    expect(snap.alongMm).toBeCloseTo(400);
    expect(snapToOpening(s.p, s.floorId, { x: 800, y: 200 }, 300)).toBeNull();
  });

  it('posun a přesun okna prvek posune; smazání okna ho nechá na stěně', () => {
    const { s, openingId } = withWindow();
    s.run(
      placeDevice({
        floorId: s.floorId,
        catalogCode: 'GEN-OKNO-KONTAKT',
        placement: { kind: 'opening', openingId, alongMm: 500, side: 'right' },
        mounting: 'wall',
        heightMm: 2000,
      }),
    );
    const id = lastId(s.p, 'devices');
    expect(pose(s.p, id)).toMatchObject({ x: 2500, y: 100 });
    s.run(updateOpening({ id: openingId, offsetMm: 1500 }));
    expect(pose(s.p, id)).toMatchObject({ x: 2000, y: 100 });
    s.run(removeOpening({ id: openingId }));
    expect(s.p.devices[id]!.placement).toMatchObject({
      kind: 'wall',
      offsetMm: 2000,
      side: 'right',
    });
    expect(pose(s.p, id)).toMatchObject({ x: 2000, y: 100 });
  });

  it('navázání existujícího prvku na okno je posun (jedno zpět)', () => {
    const { s, openingId } = withWindow();
    const id = socketOnTop(s, 500);
    const h = new History(s.p);
    const after = h.execute(
      moveDevice({ id, placement: { kind: 'opening', openingId, alongMm: 0, side: 'right' } }),
      s.user,
    );
    expect(resolveDevice(after, after.devices[id]!)!.pose.x).toBeCloseTo(2000);
    expect(h.undo()!.devices[id]!.placement).toMatchObject({ kind: 'wall', offsetMm: 500 });
  });
});

describe('C5: rámečky', () => {
  it('prvky na stěně se seřadí zleva doprava, rozteč 71 mm kolem středu', () => {
    const s = setup();
    const a = socketOnTop(s, 1100);
    const b = socketOnTop(s, 1000);
    s.run(createAssembly({ deviceIds: [a, b], orientation: 'horizontal', pitchMm: 71 }));
    const asm = s.p.assemblies[lastId(s.p, 'assemblies')]!;
    // pravý líc horní stěny: z místnosti zleva doprava = rostoucí x
    expect(asm.members).toEqual([b, a]);
    expect(asm.placement).toMatchObject({ kind: 'wall', offsetMm: 1050 });
    expect(pose(s.p, b)).toMatchObject({ x: 1015, y: 100, h: 300 });
    expect(pose(s.p, a)).toMatchObject({ x: 1086, y: 100, h: 300 });
  });

  it('rámeček se posouvá jako celek', () => {
    const s = setup();
    const a = socketOnTop(s, 1000);
    const b = socketOnTop(s, 1100);
    s.run(createAssembly({ deviceIds: [a, b], orientation: 'horizontal', pitchMm: 71 }));
    const asmId = lastId(s.p, 'assemblies');
    s.run(
      moveAssembly({
        id: asmId,
        placement: { kind: 'wall', wallId: s.top().id, offsetMm: 2000, side: 'right' },
      }),
    );
    expect(pose(s.p, a).x).toBe(1965);
  });

  it('svislý rámeček: stejné místo, výšky shora dolů', () => {
    const s = setup();
    const a = socketOnTop(s, 1000);
    const b = socketOnTop(s, 1000);
    s.run(createAssembly({ deviceIds: [a, b], orientation: 'vertical', pitchMm: 71 }));
    const asmId = lastId(s.p, 'assemblies');
    s.run(updateAssembly({ id: asmId, heightMm: 1200 }));
    expect(pose(s.p, a)).toMatchObject({ x: 1000, h: 1235.5 });
    expect(pose(s.p, b)).toMatchObject({ x: 1000, h: 1164.5 });
  });

  it('rozložení a smazání člena nechá prvky na místě; víc než 5 nebo různé stěny se odmítne', () => {
    const s = setup();
    const ids = [1000, 1100, 1200].map((o) => socketOnTop(s, o));
    s.run(createAssembly({ deviceIds: ids, orientation: 'horizontal', pitchMm: 71 }));
    const asmId = lastId(s.p, 'assemblies');
    const before = ids.map((id) => pose(s.p, id));
    s.run(removeDevice({ id: ids[1]! }));
    expect(before.map((b) => b.x)).toEqual([1029, 1100, 1171]);
    // dva zbylí členové: první zůstane na místě, další se přisune
    expect(s.p.assemblies[asmId]!.members).toEqual([ids[0], ids[2]]);
    expect(pose(s.p, ids[0]!).x).toBe(1029);
    expect(pose(s.p, ids[2]!).x).toBe(1100);
    s.run(splitAssembly({ id: asmId }));
    expect(s.p.assemblies).toEqual({});
    expect(pose(s.p, ids[0]!)).toMatchObject({ x: 1029, y: 100 });
    expect(pose(s.p, ids[2]!)).toMatchObject({ x: 1100, y: 100 });

    const many = [1, 2, 3, 4, 5, 6].map((k) => socketOnTop(s, 500 + k * 10));
    expect(() =>
      s.run(createAssembly({ deviceIds: many, orientation: 'horizontal', pitchMm: 71 })),
    ).toThrow('nevejde');
    const outside = socketOnTop(s, 3000, 'left');
    expect(() =>
      s.run(
        createAssembly({ deviceIds: [many[0]!, outside], orientation: 'horizontal', pitchMm: 71 }),
      ),
    ).toThrow('líci');
  });

  it('rámeček se dvěma členy se po smazání jednoho rozpustí', () => {
    const s = setup();
    const a = socketOnTop(s, 1000);
    const b = socketOnTop(s, 1100);
    s.run(createAssembly({ deviceIds: [a, b], orientation: 'horizontal', pitchMm: 71 }));
    s.run(removeDevice({ id: a }));
    expect(s.p.assemblies).toEqual({});
    expect(s.p.devices[b]!.placement).toMatchObject({ kind: 'wall', offsetMm: 1085.5 });
  });
});

describe('slučování do rámečku přetažením', () => {
  const asmOf = (p: Project, id: Id) => {
    const pl = p.devices[id]!.placement;
    return pl.kind === 'assembly' ? p.assemblies[pl.assemblyId]! : null;
  };

  it('prvek vpravo od samostatné zásuvky: vznikne 2× rámeček, zásuvka zůstane na místě', () => {
    const s = setup();
    const a = socketOnTop(s, 1000);
    const b = socketOnTop(s, 2000);
    s.run(joinFrame({ deviceId: b, targetId: a, index: 1, pitchMm: 71 }));
    const asm = asmOf(s.p, a)!;
    expect(asm).toMatchObject({ members: [a, b], orientation: 'horizontal', heightMm: 300 });
    expect(asmOf(s.p, b)).toBe(asm);
    expect(pose(s.p, a)).toMatchObject({ x: 1000, y: 100, h: 300 });
    expect(pose(s.p, b)).toMatchObject({ x: 1071, y: 100, h: 300 });
    expect(s.p.devices[b]).toMatchObject({ origin: 'manual' });
  });

  it('vlevo od zásuvky (index 0) se nový prvek přidá před ni', () => {
    const s = setup();
    const a = socketOnTop(s, 1000);
    const b = socketOnTop(s, 2000);
    s.run(joinFrame({ deviceId: b, targetId: a, index: 0, pitchMm: 71 }));
    expect(asmOf(s.p, a)!.members).toEqual([b, a]);
    expect(pose(s.p, a).x).toBe(1000);
    expect(pose(s.p, b).x).toBe(929);
  });

  it('do existujícího rámečku doprostřed; stávající první člen zůstane na místě', () => {
    const s = setup();
    const a = socketOnTop(s, 1000);
    const b = socketOnTop(s, 2000);
    const c = socketOnTop(s, 3000);
    s.run(joinFrame({ deviceId: b, targetId: a, index: 1, pitchMm: 71 }));
    const asmId = asmOf(s.p, a)!.id;
    // cílem může být rámeček i jeho člen
    s.run(joinFrame({ deviceId: c, targetId: b, index: 1, pitchMm: 71 }));
    expect(s.p.assemblies[asmId]!.members).toEqual([a, c, b]);
    expect([a, c, b].map((id) => pose(s.p, id).x)).toEqual([1000, 1071, 1142]);
  });

  it('přeřazení uvnitř rámečku nemění jeho polohu', () => {
    const s = setup();
    const ids = [1000, 2000, 3000].map((o) => socketOnTop(s, o));
    s.run(joinFrame({ deviceId: ids[1]!, targetId: ids[0]!, index: 1, pitchMm: 71 }));
    s.run(joinFrame({ deviceId: ids[2]!, targetId: ids[0]!, index: 2, pitchMm: 71 }));
    const asmId = asmOf(s.p, ids[0]!)!.id;
    const xs = ids.map((id) => pose(s.p, id).x);
    // poslední člen na začátek (index v pořadí bez něj)
    s.run(joinFrame({ deviceId: ids[2]!, targetId: asmId, index: 0, pitchMm: 71 }));
    expect(s.p.assemblies[asmId]!.members).toEqual([ids[2], ids[0], ids[1]]);
    expect([ids[2], ids[0], ids[1]].map((id) => pose(s.p, id!).x)).toEqual(xs);
  });

  it('prvek z jiného rámečku: starý se zkrátí nebo rozpustí, jeho prvky zůstanou na místě', () => {
    const s = setup();
    const a = socketOnTop(s, 1000);
    const b = socketOnTop(s, 1500);
    const c = socketOnTop(s, 3000);
    s.run(joinFrame({ deviceId: b, targetId: a, index: 1, pitchMm: 71 }));
    const xa = pose(s.p, a).x;
    s.run(joinFrame({ deviceId: b, targetId: c, index: 1, pitchMm: 71 }));
    expect(Object.keys(s.p.assemblies)).toHaveLength(1);
    expect(s.p.devices[a]!.placement).toMatchObject({ kind: 'wall' });
    expect(pose(s.p, a).x).toBe(xa);
    expect(asmOf(s.p, c)!.members).toEqual([c, b]);
    expect(pose(s.p, c).x).toBe(3000);
  });

  it('vytažení člena ven (posun) ho z rámečku vyjme, ostatní zůstanou', () => {
    const s = setup();
    const ids = [1000, 2000, 3000].map((o) => socketOnTop(s, o));
    s.run(joinFrame({ deviceId: ids[1]!, targetId: ids[0]!, index: 1, pitchMm: 71 }));
    s.run(joinFrame({ deviceId: ids[2]!, targetId: ids[0]!, index: 2, pitchMm: 71 }));
    const asmId = asmOf(s.p, ids[0]!)!.id;
    const wall = { kind: 'wall' as const, wallId: s.top().id, side: 'right' as const };
    s.run(moveDevice({ id: ids[0]!, placement: { ...wall, offsetMm: 2500 } }));
    expect(s.p.assemblies[asmId]!.members).toEqual([ids[1], ids[2]]);
    expect(pose(s.p, ids[0]!)).toMatchObject({ x: 2500, h: 300 });
    expect(pose(s.p, ids[1]!).x).toBe(1071);
    expect(pose(s.p, ids[2]!).x).toBe(1142);
    // poslední dvojice: rámeček se rozpustí, zbylý prvek zůstane
    s.run(moveDevice({ id: ids[2]!, placement: { ...wall, offsetMm: 3500 } }));
    expect(s.p.assemblies).toEqual({});
    expect(pose(s.p, ids[1]!)).toMatchObject({ x: 1071, h: 300 });
    expect(pose(s.p, ids[2]!).x).toBe(3500);
  });

  it('svislý rámeček: přidaný prvek nepohne výškami stávajících', () => {
    const s = setup();
    const a = socketOnTop(s, 1000);
    const b = socketOnTop(s, 2000);
    const c = socketOnTop(s, 3000);
    s.run(joinFrame({ deviceId: b, targetId: a, index: 1, pitchMm: 71, orientation: 'vertical' }));
    expect(pose(s.p, a)).toMatchObject({ x: 1000, h: 300 });
    expect(pose(s.p, b)).toMatchObject({ x: 1000, h: 229 });
    s.run(joinFrame({ deviceId: c, targetId: a, index: 0, pitchMm: 71 }));
    expect(asmOf(s.p, a)!.orientation).toBe('vertical');
    expect([c, a, b].map((id) => pose(s.p, id).h)).toEqual([371, 300, 229]);
  });

  it('plný rámeček, prvek mimo stěnu, jiné podlaží nebo sám na sebe se odmítne', () => {
    const s = setup();
    const ids = [1000, 1500, 2000].map((o) => socketOnTop(s, o));
    s.run(joinFrame({ deviceId: ids[1]!, targetId: ids[0]!, index: 1, pitchMm: 71 }));
    expect(() =>
      s.run(
        joinFrame({ deviceId: ids[2]!, targetId: ids[0]!, index: 2, pitchMm: 71, maxSlots: 2 }),
      ),
    ).toThrow('nevejde');
    expect(() =>
      s.run(joinFrame({ deviceId: ids[2]!, targetId: ids[2]!, index: 0, pitchMm: 71 })),
    ).toThrow(CommandError);
    s.run(
      placeDevice({
        floorId: s.floorId,
        catalogCode: 'SV-1',
        placement: { kind: 'free', x: 2000, y: 1500, rotationDeg: 0 },
        mounting: 'ceiling',
        heightMm: null,
      }),
    );
    const lamp = lastId(s.p, 'devices');
    expect(() =>
      s.run(joinFrame({ deviceId: ids[2]!, targetId: lamp, index: 1, pitchMm: 71 })),
    ).toThrow('stěn');
    expect(s.p.devices[ids[2]!]!.placement.kind).toBe('wall');
  });

  it('jedno zpět vrátí sloučení', () => {
    const s = setup();
    const a = socketOnTop(s, 1000);
    const b = socketOnTop(s, 2000);
    const h = new History(s.p);
    h.execute(joinFrame({ deviceId: b, targetId: a, index: 1, pitchMm: 71 }), s.user);
    const back = h.undo()!;
    expect(back.assemblies).toEqual({});
    expect(back.devices[b]!.placement).toMatchObject({ kind: 'wall', offsetMm: 2000 });
  });

  it('findFrameJoin: nejbližší místo v dosahu, strana podle osy, bez taženého prvku', () => {
    const axis = { x: 1, y: 0 };
    const slots = [
      { deviceId: 'a' as Id, assemblyId: 'F' as Id, index: 0, center: { x: 0, y: 0 }, axis },
      { deviceId: 'b' as Id, assemblyId: 'F' as Id, index: 1, center: { x: 240, y: 0 }, axis },
      { deviceId: 'c' as Id, assemblyId: null, index: 0, center: { x: 2000, y: 0 }, axis },
    ];
    expect(findFrameJoin(slots, { x: 260, y: 30 }, 200)).toEqual({ targetId: 'F', index: 2 });
    expect(findFrameJoin(slots, { x: 200, y: 0 }, 200)).toEqual({ targetId: 'F', index: 1 });
    expect(findFrameJoin(slots, { x: 1950, y: 0 }, 200)).toEqual({ targetId: 'c', index: 0 });
    expect(findFrameJoin(slots, { x: 1000, y: 0 }, 200)).toBeNull();
    // tažený člen se nepočítá a indexy za ním se posunou
    expect(findFrameJoin(slots, { x: 260, y: 0 }, 200, 'a' as Id)).toEqual({
      targetId: 'F',
      index: 1,
    });
    expect(findFrameJoin(slots, { x: 10, y: 0 }, 250, 'a' as Id)).toEqual({
      targetId: 'F',
      index: 0,
    });
  });
});

describe('C7: návrh žaluzií z kódů r.xx', () => {
  function withBlinds() {
    const s = setup();
    s.run(
      addOpening({
        wallId: s.top().id,
        kind: 'window',
        offsetMm: 1000,
        widthMm: 1000,
        sillMm: 900,
        heightMm: 1500,
        blindCode: 'r.02',
      }),
    );
    const w1 = lastId(s.p, 'openings');
    s.run(addOpening({ wallId: s.top().id, kind: 'window', offsetMm: 3000, widthMm: 800 }));
    return { s, w1 };
  }

  it('okno s kódem dostane motor na vnitřním líci nad oknem, ke kontrole', () => {
    const { s, w1 } = withBlinds();
    s.run(proposeBlinds({ floorId: s.floorId, catalogCode: 'GEN-ZAL-MOTOR' }), s.auto);
    const devs = Object.values(s.p.devices);
    expect(devs).toHaveLength(1);
    expect(devs[0]).toMatchObject({
      origin: 'auto',
      review: 'pending',
      label: 'r.02',
      heightMm: 2400,
      placement: { kind: 'opening', openingId: w1, alongMm: 0, side: 'right' },
    });
    expect(JSON.parse(devs[0]!.reason!)).toEqual({ entity: 'blind', blindCode: 'r.02' });
    s.run(
      proposeBlinds({
        floorId: s.floorId,
        catalogCode: 'JINY',
        reasons: { 'r.02': 'Žaluzie r.02 u okna' },
      }),
      s.auto,
    );
    expect(Object.values(s.p.devices).at(-1)!.reason).toBe('Žaluzie r.02 u okna');
    s.run(removeDevice({ id: Object.keys(s.p.devices).at(-1) as Id }));
    expect(pose(s.p, devs[0]!.id)).toMatchObject({ x: 1000, y: 100 });
    // opakovaný návrh nic nezdvojí
    s.run(proposeBlinds({ floorId: s.floorId, catalogCode: 'GEN-ZAL-MOTOR' }), s.auto);
    expect(Object.values(s.p.devices)).toHaveLength(1);
    s.run(acceptReview({ floorId: s.floorId }));
    expect(Object.values(s.p.devices)[0]!.review).toBe('accepted');
  });

  it('C10: ruční nebo zamčený prvek automatika nepřepíše', () => {
    const { s, w1 } = withBlinds();
    s.run(
      placeDevice({
        floorId: s.floorId,
        catalogCode: 'GEN-ZAL-MOTOR',
        placement: { kind: 'opening', openingId: w1, alongMm: 200, side: 'right' },
        mounting: 'wall',
        heightMm: 2500,
      }),
    );
    const manual = lastId(s.p, 'devices');
    const before = s.p.devices[manual];
    s.run(proposeBlinds({ floorId: s.floorId, catalogCode: 'GEN-ZAL-MOTOR' }), s.auto);
    expect(Object.keys(s.p.devices)).toEqual([manual]);
    expect(s.p.devices[manual]).toBe(before);
    expect(() =>
      s.run(
        moveDevice({ id: manual, placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 } }),
        s.auto,
      ),
    ).toThrow(AutomationGuardError);
    // zamčený prvek z automatiky
    s.run(proposeBlinds({ floorId: s.floorId, catalogCode: 'JINY-MOTOR' }), s.auto);
    const auto = lastId(s.p, 'devices');
    s.run(setDeviceFlags({ id: auto, locked: true }));
    expect(() => s.run(removeDevice({ id: auto }), s.auto)).toThrow(AutomationGuardError);
  });
});

describe('C9: zpět a vpřed', () => {
  it('vložení prvku i rámeček jsou po jednom kroku', () => {
    const s = setup();
    const h = new History(s.p);
    const p1 = h.execute(
      placeDevice({
        floorId: s.floorId,
        catalogCode: 'GEN-ZAS-1',
        placement: { kind: 'wall', wallId: s.top().id, offsetMm: 1000, side: 'right' },
        mounting: 'wall',
        heightMm: 300,
      }),
      s.user,
    );
    const a = Object.keys(p1.devices)[0] as Id;
    const p2 = h.execute(
      placeDevice({
        floorId: s.floorId,
        catalogCode: 'GEN-ZAS-1',
        placement: { kind: 'wall', wallId: s.top().id, offsetMm: 1100, side: 'right' },
        mounting: 'wall',
        heightMm: 300,
      }),
      s.user,
    );
    const b = Object.keys(p2.devices).find((k) => k !== a) as Id;
    h.execute(
      createAssembly({ deviceIds: [a, b], orientation: 'horizontal', pitchMm: 71 }),
      s.user,
    );
    const undone = h.undo()!;
    expect(undone.assemblies).toEqual({});
    expect(undone.devices[a]!.placement.kind).toBe('wall');
    expect(Object.keys(h.undo()!.devices)).toEqual([a]);
  });
});
