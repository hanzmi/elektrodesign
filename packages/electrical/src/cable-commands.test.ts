import {
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { addRoutePath, placeDevice, removeRouteEdge } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import {
  cableOf,
  setCableBends,
  setCableFree,
  setCableLocked,
  setCableReserves,
  setCableRoutes,
  setCableType,
  setRoutingWeight,
} from './cable-commands';

function setup() {
  const ids = createSeededIdGenerator(505);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p: Project = createProject({ name: 'K' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const id = ids.next();
  p = execute(
    p,
    placeDevice({
      id,
      floorId: p.floorOrder[0]!,
      catalogCode: 'GEN-ZAS-1',
      placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: 300,
    }),
    user,
  ).state;
  return { p, id, user, auto };
}

const frozen = { points: [], edgeIds: [], lengthMm: 1234 };

describe('zalomení vodiče (M4b)', () => {
  it('body zalomení udělají vodič volným; prázdné body nechají přímou volnou čáru', () => {
    const s = setup();
    const ref = { deviceId: s.id, kind: 'power' as const };
    let p = execute(s.p, setCableBends({ ...ref, bends: [{ x: 100, y: 200 }] }), s.user).state;
    expect(cableOf(p, s.id, 'power')).toMatchObject({ free: true, bends: [{ x: 100, y: 200 }] });
    p = execute(p, setCableBends({ ...ref, bends: [] }), s.user).state;
    expect(cableOf(p, s.id, 'power')).toMatchObject({ free: true, bends: [] });
    // vedení po trasách zahodí zalomení a entita bez rozhodnutí zmizí
    p = execute(p, setCableBends({ ...ref, bends: [{ x: 1, y: 2 }] }), s.user).state;
    p = execute(p, setCableFree({ ...ref, free: false }), s.user).state;
    expect(cableOf(p, s.id, 'power')).toBeUndefined();
  });

  it('neplatné body, zamčený vodič a automatika se odmítnou', () => {
    const s = setup();
    const ref = { deviceId: s.id, kind: 'power' as const };
    expect(() =>
      execute(s.p, setCableBends({ ...ref, bends: [{ x: Number.NaN, y: 0 }] }), s.user),
    ).toThrow(/Neplatný bod/);
    expect(() => execute(s.p, setCableBends({ ...ref, bends: [] }), s.auto)).toThrow(
      /jen uživatel/,
    );
    const locked = execute(s.p, setCableLocked({ ...ref, locked: true, frozen }), s.user).state;
    expect(() => execute(locked, setCableBends({ ...ref, bends: [] }), s.user)).toThrow(/zamčený/);
  });
});

describe('příkazy kabelů (M4 Q19)', () => {
  it('entita kabelu vznikne jen s rozhodnutím uživatele a zmizí, když žádné nezbude', () => {
    const s = setup();
    let p = execute(
      s.p,
      setCableType({ deviceId: s.id, kind: 'power', cableType: 'CYKY-J 3×4' }),
      s.user,
    ).state;
    expect(cableOf(p, s.id, 'power')).toMatchObject({ cableType: 'CYKY-J 3×4', origin: 'manual' });
    p = execute(p, setCableType({ deviceId: s.id, kind: 'power', cableType: null }), s.user).state;
    expect(Object.keys(p.cables)).toHaveLength(0);
  });

  it('zamknutí potřebuje uloženou cestu, zamčený kabel nejde vést volně; odemknutí ji zahodí', () => {
    const s = setup();
    expect(() =>
      execute(s.p, setCableLocked({ deviceId: s.id, kind: 'power', locked: true }), s.user),
    ).toThrow();
    let p = execute(
      s.p,
      setCableLocked({ deviceId: s.id, kind: 'power', locked: true, frozen }),
      s.user,
    ).state;
    expect(cableOf(p, s.id, 'power')).toMatchObject({ locked: true, frozen });
    expect(() =>
      execute(p, setCableFree({ deviceId: s.id, kind: 'power', free: true }), s.user),
    ).toThrow();
    p = execute(p, setCableLocked({ deviceId: s.id, kind: 'power', locked: false }), s.user).state;
    expect(Object.keys(p.cables)).toHaveLength(0);
  });

  it('automatika zámek, rezervy ani váhy nemění', () => {
    const s = setup();
    expect(() =>
      execute(s.p, setCableLocked({ deviceId: s.id, kind: 'power', locked: true, frozen }), s.auto),
    ).toThrow();
    expect(() => execute(s.p, setCableReserves({ boxMm: 300 }), s.auto)).toThrow();
    expect(() =>
      execute(s.p, setRoutingWeight({ key: 'wallCrossingMm', value: 1 }), s.auto),
    ).toThrow();
  });

  it('rezervy a váhy zadá uživatel; null váhu vrátí na výchozí', () => {
    const s = setup();
    let p = execute(s.p, setCableReserves({ boxMm: 300, panelMm: 1000 }), s.user).state;
    expect(p.cableReserves).toEqual({ boxMm: 300, panelMm: 1000 });
    expect(() => execute(p, setCableReserves({ boxMm: -1 }), s.user)).toThrow();
    p = execute(p, setRoutingWeight({ key: 'wallCrossingMm', value: 500 }), s.user).state;
    expect(p.routingWeights).toEqual({ wallCrossingMm: 500 });
    p = execute(p, setRoutingWeight({ key: 'wallCrossingMm', value: null }), s.user).state;
    expect(p.routingWeights).toEqual({});
  });

  it('zvolené trasy kabelu: existující, bez opakování za sebou; smazaná trasa z volby zmizí', () => {
    const s = setup();
    let p = s.p;
    const line = (y: number) =>
      (p = execute(
        p,
        addRoutePath({
          floorId: p.floorOrder[0]!,
          laying: 'floorConduit',
          zMm: 0,
          points: [
            { x: 0, y },
            { x: 1000, y },
          ],
        }),
        s.user,
      ).state);
    line(1000);
    line(2000);
    const [t1, t2] = Object.values(p.routes).sort((a, b) => a.label.localeCompare(b.label));
    const ref = { deviceId: s.id, kind: 'power' as const };
    expect(() =>
      execute(p, setCableRoutes({ ...ref, viaRoutes: ['nope' as Id] }), s.user),
    ).toThrow();
    p = execute(p, setCableFree({ ...ref, free: true }), s.user).state;
    p = execute(p, setCableRoutes({ ...ref, viaRoutes: [t1!.id, t1!.id, t2!.id] }), s.user).state;
    expect(cableOf(p, s.id, 'power')).toMatchObject({ viaRoutes: [t1!.id, t2!.id], free: false });
    const e2 = Object.values(p.routeEdges).find((e) => e.routeId === t2!.id)!;
    p = execute(p, removeRouteEdge({ id: e2.id }), s.user).state;
    expect(cableOf(p, s.id, 'power')!.viaRoutes).toEqual([t1!.id]);
    p = execute(p, setCableRoutes({ ...ref, viaRoutes: [] }), s.user).state;
    expect(Object.keys(p.cables)).toHaveLength(0);
  });
});
